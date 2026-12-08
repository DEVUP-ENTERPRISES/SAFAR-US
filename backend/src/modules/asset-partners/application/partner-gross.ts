import { WheelbaseReservationModel } from '../../insurance/infrastructure/wheelbase-reservation.model';

export const PARTNER_GROSS_FIELDS = 'priceBreakdown.subtotal.amount priceBreakdown.hostEarnings.amount paymentProvider wheelbaseReservationId';

export interface GrossTrip {
  priceBreakdown?: { subtotal?: { amount: number }; hostEarnings?: { amount: number } };
  paymentProvider?: string;
  wheelbaseReservationId?: string;
}

/** A trip's gross under the partner terms; Wheelbase's subtotal carries the guest's protection plan and Wheelbase's fee, so its trips count what the car itself earned. */
export async function partnerGross<T extends GrossTrip>(trips: T[]): Promise<(t: T) => number> {
  const ids = trips.filter((t) => t.paymentProvider === 'wheelbase' && t.wheelbaseReservationId).map((t) => t.wheelbaseReservationId!);
  const earned = new Map(
    ids.length
      ? (await WheelbaseReservationModel.find({ _id: { $in: ids } }).select('amountCents').lean<{ _id: string; amountCents?: number }[]>()).map((r) => [r._id, r.amountCents])
      : [],
  );
  return (t) =>
    t.paymentProvider === 'wheelbase'
      ? (earned.get(t.wheelbaseReservationId ?? '') ?? t.priceBreakdown?.hostEarnings?.amount ?? 0)
      : (t.priceBreakdown?.subtotal?.amount ?? 0);
}
