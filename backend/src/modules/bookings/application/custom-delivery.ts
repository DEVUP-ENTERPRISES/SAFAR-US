import { mapsProvider } from '../../maps/infrastructure/maps.provider';
import { kv } from '../../../infrastructure/cache/kv-store';
import { ValidationError } from '../../../core/errors/app-error';
import { logger } from '../../../infrastructure/logging/logger';

export interface DeliveryPoint { lat: number; lng: number }

export interface CustomDeliveryCheck {
  drop: DeliveryPoint | null;
  collect: DeliveryPoint | null;
  /** An address the map service could not place; staff confirm it by hand. */
  unchecked: boolean;
}

export function milesBetween(a: DeliveryPoint, b: DeliveryPoint): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

async function locate(address: string, lat?: number, lng?: number): Promise<DeliveryPoint | null> {
  if (typeof lat === 'number' && typeof lng === 'number') return { lat, lng };
  const key = `geo:${address.trim().toLowerCase()}`;
  try {
    const hit = await kv().get(key);
    const results = hit ? JSON.parse(hit) : await mapsProvider.geocode(address);
    if (!hit) await kv().set(key, JSON.stringify(results), 86_400);
    const first = results?.[0];
    return first ? { lat: first.lat, lng: first.lng } : null;
  } catch (err) {
    logger.warn({ err }, 'custom delivery address lookup failed');
    return null;
  }
}

/** Both legs of a custom delivery (drop-off before, pick-up after) must sit within the car's radius. */
export async function checkCustomDelivery(
  car: { coordinates?: [number, number] } | undefined,
  radiusMiles: number,
  d: { address: string; lat?: number; lng?: number; returnAddress?: string; returnLat?: number; returnLng?: number },
): Promise<CustomDeliveryCheck> {
  const [drop, collect] = await Promise.all([
    locate(d.address, d.lat, d.lng),
    d.returnAddress ? locate(d.returnAddress, d.returnLat, d.returnLng) : Promise.resolve(null),
  ]);
  const origin = car?.coordinates ? { lat: car.coordinates[1], lng: car.coordinates[0] } : null;
  let unchecked = !origin || !drop || (!!d.returnAddress && !collect);
  if (origin) {
    for (const [label, p] of [['delivery', drop], ['pick-up', collect]] as const) {
      if (!p) continue;
      const miles = milesBetween(origin, p);
      if (miles > radiusMiles) {
        throw new ValidationError(`That ${label} address is about ${Math.round(miles)} miles away. Custom delivery reaches addresses within ${radiusMiles} miles of the car.`);
      }
    }
  } else unchecked = true;
  return { drop, collect: d.returnAddress ? collect : drop, unchecked };
}
