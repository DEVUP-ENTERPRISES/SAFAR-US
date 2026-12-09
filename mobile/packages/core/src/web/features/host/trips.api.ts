// Generated from frontend/src/features/host/trips.api.ts by mobile/tools/sync-web.js. Edit the web file, then run `npm run sync:api`.
import { api } from '../../lib/api/client';

export type WheelbaseClaimStatus = 'reported' | 'filed' | 'with_guest_insurer' | 'appraised' | 'repaired' | 'closed';
export interface WheelbaseClaim { status: WheelbaseClaimStatus; description: string; deadline?: string; wheelbaseClaimNumber?: string }
export interface WheelbaseDoc { type: string; label: string; url: string }
export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export interface WheelbasePriceRule {
  id: string; kind: 'price' | 'min_stay'; from: string | null; to: string | null; days: string[];
  mode: 'set' | 'amount' | 'percent' | null; amountCents: number | null; percent: number | null; minNights: number | null; active: boolean; label: string;
}
export interface WheelbasePriceRuleInput {
  kind: 'price' | 'min_stay'; from?: string; to?: string; days?: Weekday[]; mode?: 'set' | 'percent'; amountCents?: number; percent?: number; minNights?: number; label?: string;
}
export interface WheelbaseEarnings {
  currency: string;
  earnedCents: number;
  completedTrips: number;
  aheadCents: number;
  aheadTrips: number;
  paidOutCents: number;
  refundedCents: number;
  monthly: { month: string; cents: number }[];
  trips: { reservationId: string; car: string; start: string; end: string; status: 'completed' | 'on_trip' | 'upcoming'; earnedCents: number; paidOutCents: number }[];
}
export interface WheelbaseDriver { name: string; isRenter: boolean; cleared: boolean; label: string }

export interface HostTrip {
  bookingId: string;
  code: string;
  tripId?: string;
  status: string;
  period: { start: string; end: string };
  earnings: number;
  currency: string;
  receipt: {
    issuedAt: string;
    days: number;
    base: number;
    cleaningFee: number;
    delivery: number;
    protection: number;
    protectionPlan?: string;
    discount: number;
    subtotal: number;
    commission: number;
    tax: number;
    hostEarnings: number;
    total: number;
  };
  extensions: { _id: string; days: number; prevEnd: string; newEnd: string; hostEarnings: number; createdAt: string }[];
  pickupAddress?: string;
  isDelivery: boolean;
  delivery?: { mode: string; address: string; flightNumber?: string; terminal?: string; arrivesAt?: string };
  vehicle: { _id: string; make: string; model: string; year: number; plate?: string; photoUrl?: string };
  guest: {
    _id: string;
    name: string;
    avatarUrl?: string;
    joinedAt: string;
    tripCount: number;
    /** Absent when talking to a backend that predates identity details. */
    verification?: {
      verified: boolean;
      verifiedName?: string;
      age?: number;
      licenceExpiry?: string;
      verifiedAt?: string;
      licenceValidThroughTrip: boolean | null;
    };
  };
  mileage: { includedKm: number; overageFeePerKm: number; drivenKm?: number };
  /** Extra drivers who passed the ID check; absent from an older backend. */
  drivers?: string[];
  /** Present when the trip was booked through Wheelbase, which took the payment and deposit and checks the licence. */
  wheelbase?: { reservationId: string; licenceCleared: boolean | null; claim: WheelbaseClaim | null; extensionRequest: { end: string } | null };
  licenseConfirmed: boolean;
  pickupVerified: boolean;
  returnAwaitingConfirmation?: boolean;
  photoCount: number;
  /** Absent on a backend that predates the ordered handover. */
  timeline?: TimelineStep[];
  handover?: HostHandover;
}

export interface TimelineStep {
  key: string;
  label: string;
  state: 'done' | 'current' | 'todo' | 'locked';
  detail?: string;
}

export interface HostHandover {
  inspection: { taken: number; required: number; missing?: string[]; open: boolean; opensAt: string | null };
  guestVerified: boolean;
  licenceValidThroughTrip: boolean | null;
  licenceConfirmed: boolean;
  pickupVerified: boolean;
  codeLocked: boolean;
  requirements: { hostInspectionRequired: boolean; pickupCodeRequired: boolean; hostOnlyStart: boolean };
}

export const hostTripsApi = {
  booked: () => api.get<HostTrip[]>('/trips/host/booked'),
  history: () => api.get<HostTrip[]>('/trips/host/history'),
  one: (bookingId: string) => api.get<HostTrip>(`/trips/host/booking/${bookingId}`),

  confirmLicense: (tripId: string) => api.post(`/trips/${tripId}/confirm-license`),
  /** Creates the trip - there is no trip to hand over to before this runs. */
  start: (bookingId: string, body: { odometerStart: number; fuelStart?: number; notes?: string; licenceConfirmed?: boolean }) =>
    api.post<{ _id: string }>('/trips/start', { bookingId, ...body }),
  complete: (tripId: string, body: { odometerEnd?: number; fuelEnd?: number; notes?: string }) =>
    api.post(`/trips/${tripId}/complete`, body),
  confirmReturn: (tripId: string, body: { odometerEnd?: number; fuelEnd?: number }) =>
    api.post(`/trips/${tripId}/confirm-return`, body),
  reportDamage: (tripId: string, description: string, photos: string[]) =>
    api.post(`/trips/${tripId}/damage`, { description, photos }),
};

export const hostWheelbaseApi = {
  earnings: () => api.get<WheelbaseEarnings>('/wheelbase/host/earnings'),
  documents: (reservationId: string) => api.get<WheelbaseDoc[]>(`/wheelbase/host/bookings/${reservationId}/documents`),
  drivers: (reservationId: string) => api.get<WheelbaseDriver[]>(`/wheelbase/host/bookings/${reservationId}/drivers`),
  reportClaim: (reservationId: string, description: string) => api.post<WheelbaseClaim>(`/wheelbase/host/bookings/${reservationId}/claim`, { description }),
  updateClaim: (reservationId: string, body: { status?: WheelbaseClaimStatus; wheelbaseClaimNumber?: string; note?: string }) =>
    api.patch<WheelbaseClaim>(`/wheelbase/host/bookings/${reservationId}/claim`, body),
  decideExtension: (reservationId: string, action: 'done' | 'decline', note?: string) =>
    api.post(`/wheelbase/host/bookings/${reservationId}/extension/${action}`, note ? { note } : {}),
  priceRules: (vehicleId: string) => api.get<WheelbasePriceRule[]>(`/wheelbase/host/cars/${vehicleId}/price-rules`),
  addPriceRule: (vehicleId: string, body: WheelbasePriceRuleInput) => api.post<WheelbasePriceRule[]>(`/wheelbase/host/cars/${vehicleId}/price-rules`, body),
  removePriceRule: (vehicleId: string, ruleId: string) => api.delete<WheelbasePriceRule[]>(`/wheelbase/host/cars/${vehicleId}/price-rules/${encodeURIComponent(ruleId)}`),
};
