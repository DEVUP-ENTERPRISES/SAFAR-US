import type { VehicleDoc } from '../infrastructure/vehicle.model';

// Two decimals is roughly a kilometre: enough for a search map, not enough to find a car.
const APPROX_COORD_FACTOR = 100;

const approx = (n: number) => Math.round(n * APPROX_COORD_FACTOR) / APPROX_COORD_FACTOR;

export const MARKET_PRICE_MAX_RATIO = 1.5;
export const MARKET_PRICE_FRESH_DAYS = 90;

/** The area price guests may be shown: only while it is above the car's price, within the cap and recently checked. */
export function marketDaily(v: Partial<Pick<VehicleDoc, 'marketPrice' | 'pricing'>>, now = Date.now()): number | undefined {
  const m = v.marketPrice;
  const own = v.pricing?.dailyPrice;
  if (!m?.dailyPrice || !own || !m.checkedAt) return undefined;
  if (now - new Date(m.checkedAt).getTime() > MARKET_PRICE_FRESH_DAYS * 86_400_000) return undefined;
  return m.dailyPrice > own && m.dailyPrice <= Math.round(own * MARKET_PRICE_MAX_RATIO) ? m.dailyPrice : undefined;
}

/** The one serializer for every vehicle a non-owner can see: no codes, plate, VIN, spot photo or street address. */
export function toPublicVehicle<T extends Partial<VehicleDoc>>(v: T): T {
  const { location, ...rest } = v as Partial<VehicleDoc>;
  const out: Partial<VehicleDoc> = { ...rest };
  delete out.vin;
  delete out.registrationNumber;
  delete out.tollTagId;
  delete out.photoMatch;
  // Guests get only the area price that may be shown, never the owner's note on where it came from.
  const market = marketDaily(v);
  delete out.marketPrice;
  if (market) (out as Record<string, unknown>).marketDaily = market;
  // Guests see only whether the car is insured, under which plan, and the minimum driver age.
  const wb = out.wheelbase;
  delete out.wheelbase;
  if (wb) {
    (out as Record<string, unknown>).insurance = {
      approved: wb.insuranceState === 'approved',
      planLabel: wb.planLabel,
      minRenterAge: wb.minRenterAge,
    };
  }
  delete out.pickup;
  if (location) {
    const [lng, lat] = location.coordinates ?? [];
    out.location = {
      type: 'Point',
      coordinates: [approx(lng), approx(lat)],
      // "Irving, TX": the state from the car, or read off its street address ("…, Irving, TX 75062").
      address: [location.city, location.state ?? location.address?.match(/,\s*([A-Z]{2})\s*\d{5}/)?.[1]].filter(Boolean).join(', '),
      city: location.city,
      state: location.state,
    };
  }
  return out as T;
}
