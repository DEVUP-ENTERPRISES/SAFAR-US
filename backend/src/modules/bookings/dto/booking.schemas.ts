import { CANCEL_REASONS, EXCEPTION_REASONS } from '../domain/trip-change-rules';
import { z } from 'zod';

const isoDate = z.string().datetime().or(z.coerce.date());

const deliverySchema = z
  .object({
    mode: z.enum(['airport', 'home', 'hotel', 'business']),
    /** Which configured location the guest picked; priced server-side from it. */
    locationId: z.string().min(1).optional(),
    address: z.string().min(3).max(300),
    /** Custom delivery: where we collect the car after the trip, when not the delivery address. */
    returnAddress: z.string().min(3).max(300).optional(),
    returnLat: z.number().optional(),
    returnLng: z.number().optional(),
    lat: z.number().optional(),
    lng: z.number().optional(),
    /**
     * Airport pickups only. A terminal alone is not enough: the host needs to
     * know WHICH flight, so a delay moves the handover instead of becoming a
     * no-show — the single most common way an airport pickup goes wrong.
     */
    flightNumber: z.string().trim().min(3).max(10).optional(),
    terminal: z.string().trim().max(20).optional(),
    /** Scheduled arrival, so the host can meet the actual landing time. */
    arrivesAt: isoDate.optional(),
  })
  .refine(
    (d) => d.mode !== 'airport' || !!d.flightNumber,
    { message: 'A flight number is required for airport delivery', path: ['flightNumber'] },
  );

export const quoteSchema = z.object({
  vehicleId: z.string().min(1),
  start: isoDate,
  end: isoDate,
  couponCode: z.string().optional(),
  addOnCodes: z.array(z.string()).optional(),
  protectionPlan: z.string().optional(),
  delivery: deliverySchema.optional(),
});

/** The signed quote returned by POST /bookings/quote. */
export const priceLockSchema = z.object({
  vehicleId: z.string(),
  guestId: z.string(),
  start: z.string(),
  end: z.string(),
  total: z.number().int(),
  currency: z.string(),
  expiresAt: z.number(),
  signature: z.string(),
});

export const createBookingSchema = quoteSchema.extend({
  useWallet: z.boolean().optional(),
  /** Guest confirms their own car insurance covers the trip; required on CatoDrive checkout. */
  ownInsuranceConfirmed: z.boolean().optional(),
  /** The guest's own insurance card for this trip; if staff can't accept it, CatoDrive Insurance is charged as they agreed. */
  ownInsurance: z.object({ documentId: z.string().trim().min(1).max(64), expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).optional(),
  /** 'other' = pay on the page with any method Stripe offers instead of the saved card. */
  payWith: z.enum(['saved_card', 'other']).optional(),
  /** Optional so existing clients keep working; when present it is enforced. */
  priceLock: priceLockSchema.optional(),
  /**
   * The Terms & Conditions version the guest ticked to accept. Required: a
   * booking is a contract, so we record exactly which terms were agreed. The
   * service rejects it if it is not the current published version.
   */
  acceptedTermsVersion: z.string().trim().min(1, 'You must accept the Terms & Conditions to book.'),
});

export const cancelSchema = z.object({
  reason: z.string().max(300).default('Canceled by user'),
  reasonCode: z.enum(CANCEL_REASONS).optional(),
  choice: z.enum(['refund', 'credit']).optional(),
});

export const shiftPickupSchema = z.object({ start: isoDate });
export const moveDatesSchema = z.object({ start: isoDate, end: isoDate });
export const switchCarSchema = z.object({ vehicleId: z.string().trim().min(1).max(64) });
export const exceptionSchema = z.object({
  reasonCode: z.enum(EXCEPTION_REASONS),
  note: z.string().trim().max(1000).optional(),
  proofKeys: z.array(z.string().min(3).max(512)).max(5).default([]),
});

export const extendSchema = z.object({
  newEnd: isoDate,
});

export type CreateBookingDto = z.infer<typeof createBookingSchema>;
