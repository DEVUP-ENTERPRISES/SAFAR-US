import { VehicleModel, type VehicleDoc, type WheelbaseLink } from '../../vehicles/infrastructure/vehicle.model';
import { KycModel } from '../../kyc/infrastructure/kyc.model';
import { UserModel } from '../../users/infrastructure/user.model';
import { ageInYears } from '../../users/domain/profile-completion';
import { platformConfigService } from '../../platform-config/application/platform-config.service';
import { ConflictError, NotFoundError, ValidationError } from '../../../core/errors/app-error';
import { emit } from '../../../shared/events/event-bus';
import { EVENTS } from '../../../core/events/event-names';
import { logger } from '../../../infrastructure/logging/logger';
import { fetchDealerListings, type WheelbaseListing } from '../infrastructure/wheelbase.client';
import { WheelbaseSyncStateModel, type WheelbaseSyncStateDoc } from '../infrastructure/wheelbase-sync-state.model';
import { HostModel } from '../../hosts/infrastructure/host.model';
import { BookingModel } from '../../bookings/infrastructure/booking.model';
import type { BookingStatus } from '../../bookings/domain/booking-status';
import { wheelbaseReservationService } from './wheelbase-reservation.service';
import { importListing, importedContent, wheelbasePrice } from './wheelbase-listing-import';
import { WheelbaseImportModel } from '../infrastructure/wheelbase-import.model';
import { availabilityService, dayKeys } from '../../availability/application/availability.service';
import { wheelbaseApi, wheelbaseApiConfigured, type WbFleetVehicle } from '../infrastructure/wheelbase-api.client';
import { wheelbaseBookingService } from './wheelbase-booking.service';
import { wheelbaseClaimService } from './wheelbase-claim.service';

const HOUR = 3_600_000;
const CLAIM_MS = 10 * 60_000;
const MAX_SKIPPED = 50;
const CALENDAR_CONCURRENCY = 4;
/** Availability rows owned by the Wheelbase calendar copy, kept apart from the rows each booking holds. */
export const CALENDAR_REF = 'wheelbase:calendar';
/** Our own state for a listing gone from the account past the grace window; Wheelbase never sends it. */
export const MISSING_STATE = 'missing';
const UPCOMING: BookingStatus[] = ['pending_verification', 'pending_payment', 'pending_approval', 'confirmed', 'paid'];

export type InsuranceStatus = 'approved' | 'not_approved' | 'not_linked' | 'missing' | 'unlisted';

/** One label for every screen: admin, the host panel and the car checklist read the same rule. */
export function insuranceStatusOf(wb?: WheelbaseLink | null): InsuranceStatus {
  if (!wb?.rentalId) return 'not_linked';
  if (wb.insuranceState === MISSING_STATE || wb.found === false) return 'missing';
  if (wb.live === false) return 'unlisted';
  return wb.insuranceState === 'approved' ? 'approved' : 'not_approved';
}

/** The booking rule, shared by checkout, pickup, search and the car page. */
export function isInsuredForBooking(wb: WheelbaseLink | null | undefined, requireApproved: boolean): boolean {
  if (wb?.live === false) return false;
  // A car with no Wheelbase listing books on CatoDrive checkout, where the guest drives on their own insurance.
  if (!onWheelbase(wb)) return true;
  return !requireApproved || wb?.insuranceState === 'approved';
}

/** Whether a car is linked to a Wheelbase listing; linked cars book through Wheelbase checkout, the rest through ours. */
export function onWheelbase(wb: { rentalId?: number | null } | null | undefined): boolean {
  return wb?.rentalId != null;
}

const norm = (s?: string) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Same year and make, and one model name starts with the other ("Traverse" / "Traverse FWD Premier"). */
export function sameCar(v: Pick<VehicleDoc, 'year' | 'make' | 'model'>, l: Pick<WheelbaseListing, 'year' | 'make' | 'model'>): boolean {
  if (!l.year || l.year !== v.year || norm(l.make) !== norm(v.make)) return false;
  const a = norm(v.model);
  const b = norm(l.model);
  return !!a && !!b && (a.startsWith(b) || b.startsWith(a));
}

export function linkFrom(l: WheelbaseListing, linkedBy: WheelbaseLink['linkedBy']): WheelbaseLink {
  return {
    rentalId: l.id,
    name: l.name,
    linkedBy,
    insuranceState: l.insuranceState,
    coverage: l.coverage,
    eligible: l.eligible,
    planLabel: l.planLabel,
    minRenterAge: l.minRenterAge,
    found: true,
    live: l.live,
    syncedAt: new Date(),
  };
}

export interface WheelbaseSyncResult {
  listings: number;
  updated: number;
  autoLinked: number;
  unmatched: number;
  missing: number;
  /** Missing past the grace window, so no longer bookable. */
  lapsed: number;
  /** Listings turned into CatoDrive cars on this run. */
  imported: number;
  /** Listings that could not become cars yet, and why. */
  skipped: { rentalId: number; name: string; reason: string }[];
  /** Cars whose booked dates were copied from Wheelbase, and those Wheelbase would not answer for. */
  calendars: number;
  calendarErrors: number;
  /** Bookings read from the Wheelbase Partner API, when it is set up; null when it could not be read. */
  bookings?: number | null;
}

export type WheelbaseSyncOutcome = WheelbaseSyncResult | { skipped: 'no_dealer' } | { error: 'unreachable' };

const saveState = (set: Partial<WheelbaseSyncStateDoc>, unset: (keyof WheelbaseSyncStateDoc)[] = []) =>
  WheelbaseSyncStateModel.updateOne(
    { _id: 'wheelbase' },
    { $set: set, ...(unset.length ? { $unset: Object.fromEntries(unset.map((k) => [k, 1])) } : {}) },
    { upsert: true },
  );

export const wheelbaseInsuranceService = {
  async dealerId(): Promise<string> {
    return (await platformConfigService.get()).insurance.wheelbaseDealerId.trim();
  },

  /** Reads the dealer's Wheelbase listings and refreshes every linked car. Links an unlinked car only when auto-linking is on and exactly one listing matches. A Wheelbase outage leaves every car's last known state. */
  async sync(now = new Date()): Promise<WheelbaseSyncOutcome> {
    const { insurance: cfg } = await platformConfigService.get();
    const dealer = cfg.wheelbaseDealerId.trim();
    if (!dealer) {
      await saveState({ lastRunAt: now, lastError: 'not_set_up' });
      return { skipped: 'no_dealer' };
    }
    const apiOn = wheelbaseApiConfigured();
    const [searched, fleetRead] = await Promise.all([
      fetchDealerListings(dealer).catch((err: Error) => {
        logger.warn({ err: err.message }, 'wheelbase listings fetch failed');
        return null;
      }),
      apiOn
        ? wheelbaseApi.vehiclesReport().then((rows) => rows.filter((v) => v.status !== 'archived')).catch((err: Error) => {
            logger.warn({ err: err.message }, 'wheelbase fleet read failed');
            return null;
          })
        : Promise.resolve(null),
    ]);
    const cars = await VehicleModel.find({ deletedAt: null }).lean<VehicleDoc[]>();
    // The official fleet report is trusted only when its ids are the listing ids our cars carry, so a format change can never hide the fleet.
    const linkedIds = cars.map((c) => c.wheelbase?.rentalId).filter((id): id is number => typeof id === 'number');
    const fleet = fleetRead?.length && (!linkedIds.length || linkedIds.some((id) => fleetRead.some((v) => v.id === id))) ? fleetRead : null;
    if (fleetRead?.length && !fleet) logger.warn({ rows: fleetRead.length }, 'wheelbase fleet report matched no linked car; ignored');
    if (!searched && !fleet) {
      await this.recordOutage(now, cfg.staleAlertHours);
      if (apiOn) await this.syncTrips(now, { bookings: null } as WheelbaseSyncResult);
      return { error: 'unreachable' };
    }
    const listings = searched ?? [];
    const byId = new Map(listings.map((l) => [l.id, l]));
    const fleetById = new Map((fleet ?? []).map((v) => [v.id, v]));
    const graceMs = cfg.missingGraceHours * HOUR;

    const out: WheelbaseSyncResult = { listings: searched ? listings.length : fleetById.size, updated: 0, autoLinked: 0, unmatched: 0, missing: 0, lapsed: 0, imported: 0, skipped: [], calendars: 0, calendarErrors: 0 };

    for (const car of cars) {
      const current = car.wheelbase;
      if (current?.rentalId) {
        const l = byId.get(current.rentalId);
        const f = fleetById.get(current.rentalId);
        if (!l && f) {
          // In the fleet but not in search (search leaves out unlisted cars, or it is down): keep the last insurance reading, refresh the rest.
          await VehicleModel.updateOne(
            { _id: car._id },
            { $set: { 'wheelbase.found': true, 'wheelbase.live': f.status === 'published', 'wheelbase.syncedAt': now }, $unset: { 'wheelbase.missingSince': 1 } },
          );
          out.updated += 1;
          continue;
        }
        if (!l) {
          // Gone from the account: keep the last reading for the grace window, then stop the car being booked.
          const since = current.missingSince ? new Date(current.missingSince) : now;
          const $set: Record<string, unknown> = { 'wheelbase.found': false, 'wheelbase.missingSince': since, 'wheelbase.syncedAt': now };
          if (now.getTime() - since.getTime() >= graceMs && current.insuranceState !== MISSING_STATE) {
            $set['wheelbase.insuranceState'] = MISSING_STATE;
            if (current.insuranceState === 'approved') {
              emit(EVENTS.INSURANCE_STATUS_CHANGED, car._id, { vehicleId: car._id, from: current.insuranceState, to: MISSING_STATE, name: current.name });
            }
            out.lapsed += 1;
          }
          await VehicleModel.updateOne({ _id: car._id }, { $set });
          out.missing += 1;
          continue;
        }
        const next = { ...linkFrom(l, current.linkedBy), ...(f ? { live: f.status === 'published' } : {}) };
        if (current.insuranceState === 'approved' && next.insuranceState !== 'approved') {
          emit(EVENTS.INSURANCE_STATUS_CHANGED, car._id, { vehicleId: car._id, from: current.insuranceState, to: next.insuranceState ?? 'unknown', name: l.name });
        }
        await VehicleModel.updateOne({ _id: car._id }, { $set: { wheelbase: next, ...(current.linkedBy === 'import' ? importedContent(car, l) : wheelbasePrice(car, l)) } });
        out.updated += 1;
        continue;
      }
      if (!cfg.autoLink) {
        out.unmatched += 1;
        continue;
      }
      // A Wheelbase listing covers every identical car in its group, so several cars may share one.
      const candidates = listings.filter((l) => sameCar(car, l));
      if (candidates.length === 1) {
        await VehicleModel.updateOne({ _id: car._id }, { $set: { wheelbase: linkFrom(candidates[0], 'auto') } });
        out.autoLinked += 1;
      } else {
        out.unmatched += 1;
      }
    }
    if (cfg.importListings && searched) await this.importNew(listings, now, out);
    if (apiOn) {
      await this.syncCalendars(now, cfg.calendarDays, out);
      if (fleetRead) await this.saveFleet(now, fleetRead).catch((err: Error) => logger.warn({ err: err.message }, 'wheelbase fleet save failed'));
      await this.syncTrips(now, out);
    }
    await saveState({ lastRunAt: now, lastOkAt: now, lastResult: out, ...(searched ? {} : { lastError: 'search_unreachable' }) }, searched ? ['lastError', 'staleAlertedAt'] : ['staleAlertedAt']);
    logger.info({ ...out, skipped: out.skipped.length, search: !!searched, fleet: !!fleet }, 'wheelbase sync');
    return out;
  },

  /** Bookings, approvals, money, deposits and claim reminders; runs even when the car listings can't be read. */
  async syncTrips(now: Date, out: WheelbaseSyncResult): Promise<void> {
    try {
      out.bookings = (await wheelbaseBookingService.syncBookings(now))?.bookings ?? null;
      await wheelbaseBookingService.instantApprove(now).catch((err: Error) => logger.warn({ err: err.message }, 'wheelbase instant approve failed'));
      // Deposits come from a separate report, so a failure there never holds back the bookings read.
      await wheelbaseBookingService.fillMoneyRecords().catch((err: Error) => logger.warn({ err: err.message }, 'wheelbase money records fill failed'));
      await wheelbaseBookingService.syncDeposits(now).catch((err: Error) => logger.warn({ err: err.message }, 'wheelbase deposits read failed'));
      await wheelbaseClaimService.remindDue(now).catch((err: Error) => logger.warn({ err: err.message }, 'wheelbase claim reminders failed'));
      await wheelbaseBookingService.syncBookingDetails(now).catch((err: Error) => logger.warn({ err: err.message }, 'wheelbase booking report read failed'));
    } catch (err) {
      out.bookings = null;
      logger.warn({ err: (err as Error).message }, 'wheelbase bookings read failed');
    }
  },

  /** Runs the sync when the admin-set interval has passed since the last run; the job asks every few minutes. */
  async syncIfDue(now = new Date()): Promise<WheelbaseSyncOutcome | { skipped: 'not_due' }> {
    const [{ insurance }, state] = await Promise.all([platformConfigService.get(), WheelbaseSyncStateModel.findById('wheelbase').select('lastRunAt').lean<WheelbaseSyncStateDoc>()]);
    const last = state?.lastRunAt ? new Date(state.lastRunAt).getTime() : 0;
    if (now.getTime() - last < insurance.syncMinutes * 60_000) return { skipped: 'not_due' };
    return this.sync(now);
  },

  /** Every listing no car is linked to becomes a car, once; a deleted car's listing is never brought back. */
  async importNew(listings: WheelbaseListing[], now: Date, out: WheelbaseSyncResult): Promise<void> {
    const linked = new Set<number>(await VehicleModel.distinct('wheelbase.rentalId', { deletedAt: null }));
    const done = new Set<number>(await WheelbaseImportModel.distinct('_id', { vehicleId: { $exists: true } }));
    await WheelbaseImportModel.deleteMany({ vehicleId: { $exists: false }, claimedAt: { $lt: new Date(now.getTime() - CLAIM_MS) } });
    for (const l of listings) {
      if (linked.has(l.id) || done.has(l.id)) continue;
      try {
        await WheelbaseImportModel.create({ _id: l.id, claimedAt: now });
      } catch {
        continue;
      }
      try {
        const r = await importListing(l, linkFrom(l, 'import'));
        if ('vehicleId' in r) {
          await WheelbaseImportModel.updateOne({ _id: l.id }, { $set: { vehicleId: r.vehicleId } });
          await wheelbaseReservationService.attachToVehicle(l.id, r.vehicleId);
          out.imported += 1;
          continue;
        }
        if (out.skipped.length < MAX_SKIPPED) out.skipped.push({ rentalId: l.id, name: l.name, reason: r.skip });
      } catch (err) {
        logger.warn({ rentalId: l.id, err: (err as Error).message }, 'wheelbase listing import failed');
        if (out.skipped.length < MAX_SKIPPED) out.skipped.push({ rentalId: l.id, name: l.name, reason: 'Could not be added; it will be tried again' });
      }
      await WheelbaseImportModel.deleteOne({ _id: l.id, vehicleId: { $exists: false } });
    }
  },

  /** Copies each linked car's taken dates from Wheelbase, so search and the host calendar match what Wheelbase will sell. */
  async syncCalendars(now: Date, days: number, out: WheelbaseSyncResult): Promise<void> {
    const cars = await VehicleModel.find({ deletedAt: null, 'wheelbase.rentalId': { $exists: true } }).select('_id wheelbase.rentalId').lean<{ _id: string; wheelbase: { rentalId: number } }[]>();
    const from = now.toISOString().slice(0, 10);
    const to = new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
    let next = 0;
    const worker = async () => {
      while (next < cars.length) {
        const car = cars[next++];
        try {
          await this.refreshCarCalendar(car._id, car.wheelbase.rentalId, from, to);
          out.calendars += 1;
        } catch (err) {
          out.calendarErrors += 1;
          logger.warn({ vehicleId: car._id, err: (err as Error).message }, 'wheelbase calendar read failed');
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CALENDAR_CONCURRENCY, cars.length) }, worker));
  },

  /** Reads the whole fleet, unpublished cars included, so admin sees which Wheelbase cars aren't for sale and why. */
  async saveFleet(now: Date, fleet: WbFleetVehicle[]): Promise<void> {
    const unpublished = fleet.filter((v) => v.status !== 'published');
    await saveState({
      fleet: {
        at: now,
        total: fleet.length,
        published: fleet.length - unpublished.length,
        unpublished: unpublished.slice(0, MAX_SKIPPED).map((v) => ({ id: v.id, name: v.name, location: v.location?.name, days: v.days_unpublished })),
      },
    });
  },

  /** Copies one car's taken days from Wheelbase; the Partner API reads the booking source of truth, turnaround days included. */
  async refreshCarCalendar(vehicleId: string, rentalId: number, from: string, to: string): Promise<void> {
    const ranges = (await wheelbaseApi.availability(rentalId, from, to)).unavailable.map((u) => ({ from: u.start_date.slice(0, 10), to: u.end_date.slice(0, 10) }));
    const keys = new Set<string>();
    for (const r of ranges) for (const k of dayKeys(new Date(`${r.from}T00:00:00Z`), new Date(`${r.to}T00:00:00Z`))) if (k >= from) keys.add(k);
    await availabilityService.syncExternalDays(vehicleId, [...keys], CALENDAR_REF);
  },

  /** Records a failed read and alerts staff once, when the last good read is older than they allow. */
  async recordOutage(now: Date, staleAlertHours: number): Promise<void> {
    const state = await WheelbaseSyncStateModel.findById('wheelbase').lean<WheelbaseSyncStateDoc>();
    const lastOk = state?.lastOkAt ? new Date(state.lastOkAt).getTime() : 0;
    const alert = now.getTime() - lastOk >= staleAlertHours * HOUR && !state?.staleAlertedAt;
    await saveState({ lastRunAt: now, lastError: 'unreachable', ...(alert ? { staleAlertedAt: now } : {}) });
    if (alert) emit(EVENTS.INSURANCE_SYNC_STALE, 'wheelbase', { lastOkAt: state?.lastOkAt ?? null, hours: staleAlertHours });
  },

  /** Every car with its host, link and status, plus the dealer's listings to link to, for the admin page. */
  async overview(filter: { hostId?: string } = {}) {
    const { insurance: cfg } = await platformConfigService.get();
    const dealer = cfg.wheelbaseDealerId.trim();
    const [cars, sync] = await Promise.all([
      VehicleModel.find({ deletedAt: null, ...(filter.hostId ? { hostId: filter.hostId } : {}) })
        .select('make model year registrationNumber status wheelbase photos hostId')
        .sort({ make: 1, model: 1 })
        .limit(2000)
        .lean<VehicleDoc[]>(),
      WheelbaseSyncStateModel.findById('wheelbase').lean<WheelbaseSyncStateDoc>(),
    ]);
    const hostIds = [...new Set(cars.map((c) => c.hostId).filter((h): h is string => !!h))];
    const hosts = new Map((await HostModel.find({ _id: { $in: hostIds } }).select('displayName').lean<{ _id: string; displayName: string }[]>()).map((h) => [h._id, h]));
    let listings: WheelbaseListing[] = [];
    let error: string | undefined;
    if (dealer) {
      try {
        listings = await fetchDealerListings(dealer);
      } catch (err) {
        error = 'Wheelbase could not be reached just now. Showing the last known insurance for each car.';
        logger.warn({ err: (err as Error).message }, 'wheelbase listings fetch failed');
      }
    }
    return {
      dealerId: dealer,
      settings: {
        bookThroughWheelbase: cfg.bookThroughWheelbase !== false,
        requireApproved: cfg.requireApproved,
        enforceMinAge: cfg.enforceMinAge,
        autoLink: cfg.autoLink,
        importListings: cfg.importListings,
        instantBook: cfg.instantBook,
        syncMinutes: cfg.syncMinutes,
        calendarDays: cfg.calendarDays,
        missingGraceHours: cfg.missingGraceHours,
        staleAlertHours: cfg.staleAlertHours,
        driverCheckLeadHours: cfg.driverCheckLeadHours,
        driverCheckAlertHours: cfg.driverCheckAlertHours,
        featuredPlan: cfg.featuredPlan ?? '',
      },
      apiConfigured: wheelbaseApiConfigured(),
      sync: sync ? { lastRunAt: sync.lastRunAt, lastOkAt: sync.lastOkAt, lastError: sync.lastError, lastResult: sync.lastResult, fleet: sync.fleet ?? null } : null,
      error,
      listings: listings.map((l) => ({ id: l.id, name: l.name, year: l.year, make: l.make, model: l.model, insuranceState: l.insuranceState, planLabel: l.planLabel, minRenterAge: l.minRenterAge })),
      cars: cars.map((c) => {
        const host = c.hostId ? hosts.get(c.hostId) : undefined;
        return {
          _id: c._id,
          name: `${c.year} ${c.make} ${c.model}`,
          plate: c.registrationNumber,
          status: c.status,
          photoUrl: c.photos?.[0]?.url,
          host: host ? { id: host._id, name: host.displayName } : null,
          insurance: insuranceStatusOf(c.wheelbase),
          bookable: isInsuredForBooking(c.wheelbase, cfg.requireApproved),
          wheelbase: c.wheelbase ?? null,
          suggestions: c.wheelbase ? [] : listings.filter((l) => sameCar(c, l)).map((l) => l.id),
        };
      }),
    };
  },

  /** A host's own cars and their Wheelbase insurance, for the host panel. */
  async forHost(hostId: string) {
    const { insurance: cfg } = await platformConfigService.get();
    const [cars, sync] = await Promise.all([
      VehicleModel.find({ hostId, deletedAt: null })
        .select('make model year registrationNumber status wheelbase photos')
        .sort({ make: 1, model: 1 })
        .limit(500)
        .lean<VehicleDoc[]>(),
      WheelbaseSyncStateModel.findById('wheelbase').select('lastOkAt').lean<Pick<WheelbaseSyncStateDoc, 'lastOkAt'>>(),
    ]);
    return {
      requireApproved: cfg.requireApproved,
      checkedAt: sync?.lastOkAt ?? null,
      cars: cars.map((c) => ({
        id: c._id,
        name: `${c.year} ${c.make} ${c.model}`,
        plate: c.registrationNumber,
        status: c.status,
        photoUrl: c.photos?.[0]?.url,
        insurance: insuranceStatusOf(c.wheelbase),
        bookable: isInsuredForBooking(c.wheelbase, cfg.requireApproved),
        planLabel: c.wheelbase?.planLabel,
        minRenterAge: c.wheelbase?.minRenterAge,
      })),
    };
  },

  /** Trips not started yet on a car, so staff can move them before pickup. */
  async upcomingTrips(vehicleId: string, now = new Date()) {
    return BookingModel.find({ vehicleId, status: { $in: UPCOMING }, 'period.start': { $gt: now } })
      .select('code hostId period')
      .sort({ 'period.start': 1 })
      .limit(50)
      .lean<{ _id: string; code: string; hostId?: string; period: { start: Date } }[]>();
  },

  /** An admin ties a car to a Wheelbase listing (or clears it); the listing must be in the dealer's account. */
  async link(vehicleId: string, rentalId: number | null): Promise<void> {
    const car = await VehicleModel.findOne({ _id: vehicleId, deletedAt: null }).lean<VehicleDoc>();
    if (!car) throw new NotFoundError('Vehicle');
    if (rentalId === null) {
      await VehicleModel.updateOne({ _id: vehicleId }, { $unset: { wheelbase: 1 } });
      return;
    }
    const dealer = await this.dealerId();
    if (!dealer) throw new ValidationError('Set the Wheelbase dealer ID first.');
    const listing = (await fetchDealerListings(dealer)).find((l) => l.id === rentalId);
    if (!listing) throw new ValidationError('That listing is not in this Wheelbase account.');
    await VehicleModel.updateOne({ _id: vehicleId }, { $set: { wheelbase: linkFrom(listing, 'admin') } });
    await wheelbaseReservationService.attachToVehicle(rentalId, vehicleId);
  },

  /** Whether new trips book through Wheelbase checkout: switched on by admin, with a dealer and an API key set. */
  /** Whether this car's trips book through Wheelbase checkout: Wheelbase is switched on and the car is linked. */
  async carBooksOnWheelbase(wb: { rentalId?: number | null } | null | undefined): Promise<boolean> {
    return onWheelbase(wb) && (await this.booksThroughWheelbase());
  },

  async booksThroughWheelbase(): Promise<boolean> {
    if (!wheelbaseApiConfigured()) return false;
    const { insurance } = await platformConfigService.get();
    return insurance?.bookThroughWheelbase !== false && !!insurance?.wheelbaseDealerId?.trim();
  },

  /** Added to every guest-facing car query so guests only see cars the booking rule would accept. */
  async guestVisibleFilter(): Promise<Record<string, unknown>> {
    const { insurance } = await platformConfigService.get();
    // Unlinked cars book on CatoDrive checkout, so the Wheelbase approval rule only filters linked ones.
    const approved = { $and: [{ $or: [{ 'wheelbase.rentalId': { $in: [null] } }, { 'wheelbase.insuranceState': 'approved' }] }] };
    return { 'wheelbase.live': { $ne: false }, ...(insurance?.requireApproved ? approved : {}) };
  },

  /** The insurance rules at booking and at handover: the car must be approved (when required) and the driver old enough for its cover, by the verified ID's date of birth or else the profile's, at pickup. */
  async assertInsurable(vehicleId: string, guestId: string, pickupAt: Date): Promise<void> {
    const { insurance } = await platformConfigService.get();
    const car = await VehicleModel.findById(vehicleId).select('wheelbase').lean<Pick<VehicleDoc, 'wheelbase'>>();
    const wb = car?.wheelbase;

    if (!car || !isInsuredForBooking(wb, insurance.requireApproved)) {
      throw new ConflictError('This car isn’t available to book right now. Please choose another car.', 'INSURANCE_NOT_APPROVED');
    }
    const minAge = wb?.minRenterAge;
    if (insurance.enforceMinAge && minAge) {
      const [kyc, user] = await Promise.all([
        KycModel.findOne({ userId: guestId }).select('verifiedDob').lean<{ verifiedDob?: Date }>(),
        UserModel.findById(guestId).select('dateOfBirth').lean<{ dateOfBirth?: string }>(),
      ]);
      const age = ageInYears(kyc?.verifiedDob ?? user?.dateOfBirth, pickupAt);
      if (age !== null && age < minAge) {
        throw new ConflictError(`Drivers must be ${minAge} or older to be insured on this car. Please choose another car.`, 'RENTER_TOO_YOUNG');
      }
    }
  },

  /** What is recorded on a booking: the car's insurance as it stood when it was booked. */
  async snapshot(vehicleId: string): Promise<Record<string, unknown> | undefined> {
    const car = await VehicleModel.findById(vehicleId).select('wheelbase').lean<Pick<VehicleDoc, 'wheelbase'>>();
    const wb = car?.wheelbase;
    if (!wb) return undefined;
    return {
      provider: 'wheelbase',
      rentalId: wb.rentalId,
      insuranceState: wb.insuranceState,
      coverage: wb.coverage,
      planLabel: wb.planLabel,
      minRenterAge: wb.minRenterAge,
      checkedAt: wb.syncedAt,
    };
  },
};
