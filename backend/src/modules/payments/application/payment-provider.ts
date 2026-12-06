import { BookingModel } from '../../bookings/infrastructure/booking.model';

// Wheelbase collects, refunds and holds the deposit on its trips, so Stripe is never called for them.
export async function collectedByWheelbase(bookingId: string): Promise<boolean> {
  const b = await BookingModel.findById(bookingId).select('paymentProvider').lean<{ paymentProvider?: string }>();
  return b?.paymentProvider === 'wheelbase';
}
