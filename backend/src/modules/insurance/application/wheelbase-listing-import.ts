import { createVehicleSchema } from '../../vehicles/dto/vehicle.schemas';
import { vehicleService } from '../../vehicles/application/vehicle.service';
import { VehicleModel, type VehicleDoc, type WheelbaseLink } from '../../vehicles/infrastructure/vehicle.model';
import { UserModel } from '../../users/infrastructure/user.model';
import { config } from '../../../config';
import type { WheelbaseListing } from '../infrastructure/wheelbase.client';

type Fuel = 'petrol' | 'diesel' | 'hybrid' | 'ev';
const FUEL: Record<string, Fuel> = {
  gas: 'petrol', gasoline: 'petrol', petrol: 'petrol', unleaded: 'petrol', flex: 'petrol', flex_fuel: 'petrol',
  diesel: 'diesel', hybrid: 'hybrid', plug_in_hybrid: 'hybrid', phev: 'hybrid', electric: 'ev', ev: 'ev',
};
const key = (s?: string) => (s ?? '').toLowerCase().trim().replace(/[\s-]+/g, '_');

export const fuelOf = (s?: string): Fuel | undefined => FUEL[key(s)];
export const transmissionOf = (s?: string): 'manual' | 'automatic' | undefined =>
  /auto|cvt/.test(key(s)) ? 'automatic' : /manual|stick/.test(key(s)) ? 'manual' : undefined;

const photosOf = (l: WheelbaseListing) => l.details.photoUrls.filter((url) => /^https:\/\//i.test(url)).slice(0, 30).map((url, i) => ({ url, isCover: i === 0 }));
const titleOf = (l: WheelbaseListing) => (l.name.trim().length >= 3 ? l.name.trim() : [l.year, l.make, l.model].filter(Boolean).join(' ')).slice(0, 120);

export type ImportOutcome = { vehicleId: string } | { skip: string };

// Wheelbase often leaves seats blank; the smallest common count for the body never promises a guest more seats than the car has.
const SEATS_BY_BODY: Record<string, number> = { van: 7, minivan: 7, suv: 5, crossover: 5, sedan: 5, hatchback: 5, wagon: 5 };
export const seatsOf = (l: WheelbaseListing): number | undefined => (l.details.seats && l.details.seats >= 1 ? Math.round(l.details.seats) : SEATS_BY_BODY[key(l.details.bodyClass)]);


/** The CatoDrive house fleet account owns every car in the Wheelbase account; null when it is not set up. */
export async function houseFleetUserId(): Promise<string | null> {
  const email = config.houseFleet.email?.toLowerCase();
  if (!email) return null;
  const user = await UserModel.findOne({ email }).select('_id').lean<{ _id: string }>();
  return user?._id ?? null;
}

/** Turns one Wheelbase listing into a listed CatoDrive car under the house fleet account. */
export async function importListing(l: WheelbaseListing, link: WheelbaseLink): Promise<ImportOutcome> {
  const d = l.details;
  if (!l.live) return { skip: 'Hidden or not published in Wheelbase' };
  const lat = d.location?.lat;
  const lng = d.location?.lng;
  if (lat === undefined || lng === undefined) return { skip: 'No location on the Wheelbase listing' };

  const fleetUserId = await houseFleetUserId();
  if (!fleetUserId) return { skip: 'The CatoDrive fleet account is not set up' };

  const fuelType = fuelOf(d.fuelType);
  const transmission = transmissionOf(d.transmission);
  const seats = seatsOf(l);
  const missing = [
    !l.year && 'year', !l.make && 'make', !l.model && 'model', !fuelType && 'fuel type',
    !d.bodyClass && 'vehicle type', !d.pricePerDayCents && 'daily price', !photosOf(l).length && 'photos',
    !transmission && 'transmission', !seats && 'seat count',
  ].filter((m): m is string => !!m);
  if (missing.length) return { skip: `The Wheelbase listing has no ${missing.join(', ')}` };

  const parsed = createVehicleSchema.safeParse({
    make: l.make,
    model: l.model,
    year: l.year,
    bodyType: d.bodyClass,
    transmission,
    fuelType,
    seats,
    features: d.features,
    location: { lat, lng, address: [d.location?.city, d.location?.state].filter(Boolean).join(', '), city: d.location?.city ?? '' },
    listing: { title: titleOf(l), description: (d.description ?? '').slice(0, 2000) },
    pricing: { dailyPrice: Math.round(d.pricePerDayCents!), currency: 'USD' },
  });
  if (!parsed.success) return { skip: `The Wheelbase listing has an unusable ${parsed.error.issues[0]?.path.join('.') || 'field'}` };

  // Photos are Wheelbase's own https links, so they skip the own-upload check that guards host uploads.
  const car = await vehicleService.create(fleetUserId, parsed.data);
  // Wheelbase has already checked and insures the car; guests still only see it while that insurance is approved.
  await VehicleModel.updateOne(
    { _id: car._id },
    { $set: { status: 'listed', verificationStatus: 'verified', wheelbase: link, photos: photosOf(l), ...(d.location?.state ? { 'location.state': d.location.state.toUpperCase().slice(0, 2) } : {}) } },
  );
  return { vehicleId: car._id };
}

// Wheelbase charges the guest, so every linked car shows Wheelbase's daily price, whoever made the listing.
export function wheelbasePrice(car: Pick<VehicleDoc, 'pricing'>, l: WheelbaseListing): Record<string, number> {
  const cents = l.details.pricePerDayCents;
  return cents && Math.round(cents) !== car.pricing?.dailyPrice ? { 'pricing.dailyPrice': Math.round(cents) } : {};
}

/** Keeps an imported car's photos, price and words the same as its Wheelbase listing. */
export function importedContent(car: Pick<VehicleDoc, 'photos' | 'pricing' | 'listing' | 'seats' | 'transmission'>, l: WheelbaseListing): Record<string, unknown> {
  const d = l.details;
  const set: Record<string, unknown> = {};
  const transmission = transmissionOf(d.transmission);
  if (transmission && transmission !== car.transmission) set.transmission = transmission;
  if (d.seats && d.seats >= 1 && d.seats <= 60 && d.seats !== car.seats) set.seats = Math.round(d.seats);
  const photos = photosOf(l);
  if (photos.length && photos.map((p) => p.url).join() !== (car.photos ?? []).map((p) => p.url).join()) set.photos = photos;
  Object.assign(set, wheelbasePrice(car, l));
  const description = (d.description ?? '').slice(0, 2000);
  if (description && description !== car.listing?.description) set['listing.description'] = description;
  if (titleOf(l).length >= 3 && titleOf(l) !== car.listing?.title) set['listing.title'] = titleOf(l);
  return set;
}
