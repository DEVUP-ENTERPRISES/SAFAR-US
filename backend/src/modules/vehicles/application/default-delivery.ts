import type { createVehicleSchema } from '../dto/vehicle.schemas';

type Locations = NonNullable<ReturnType<typeof createVehicleSchema.parse>['listing']['deliveryLocations']>;

// Fixed coordinates: the geocoder cannot find airports by name, and these spots never move.
const DALLAS_SPOTS = [
  { kind: 'airport' as const, name: 'Dallas Love Field Airport (DAL)', address: '8008 Herb Kelleher Way, Dallas, TX 75235', lat: 32.8439, lng: -96.8497, fee: 7500, minTripDays: 2, accessMethod: 'lockbox' as const, parkingRate: 'hourly' as const },
  { kind: 'airport' as const, name: 'Dallas/Fort Worth International Airport (DFW)', address: '2400 Aviation Dr, DFW Airport, TX 75261', lat: 32.8998, lng: -97.0403, fee: 8000, minTripDays: 2, accessMethod: 'lockbox' as const },
  { kind: 'hotel' as const, name: 'Omni PGA Frisco Resort', address: '4341 PGA Parkway, Frisco, TX 75033', lat: 33.2129, lng: -96.8485, fee: 10000, minTripDays: 0, accessMethod: 'remote_unlock' as const },
];
const CHICAGO_SPOTS = [
  { kind: 'airport' as const, name: "O'Hare International Airport (ORD)", address: "10000 W O'Hare Ave, Chicago, IL 60666", lat: 41.9786, lng: -87.9048, fee: 4000, minTripDays: 2, accessMethod: 'lockbox' as const },
];

// A car gets an area's standard spots only when it sits within this distance of the area's centre.
const AREAS = [
  { centre: { lat: 32.8998, lng: -97.0403 }, spots: DALLAS_SPOTS },
  { centre: { lat: 41.9786, lng: -87.9048 }, spots: CHICAGO_SPOTS },
];
const AREA_KM = 100;

function withinKm(lng: number, lat: number, c: { lat: number; lng: number }): boolean {
  const rad = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(rad(lat - c.lat) / 2) ** 2 + Math.cos(rad(c.lat)) * Math.cos(rad(lat)) * Math.sin(rad(lng - c.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a)) <= AREA_KM;
}

/** Whether a car sits close enough to Dallas for the standard DFW / Love Field / Frisco spots to make sense. */
export function isDallasArea(lng?: number, lat?: number): boolean {
  return typeof lng === 'number' && typeof lat === 'number' && withinKm(lng, lat, AREAS[0].centre);
}

const custom = () => ({ kind: 'custom', name: 'Custom delivery', address: '', fee: 10000, minTripDays: 0, accessMethod: 'in_person', radiusMiles: 20, enabled: true });

/** The Dallas spots plus custom delivery; used where a car is already known to be Dallas-area. */
export function buildDefaultDeliveryLocations(): Locations {
  return [...DALLAS_SPOTS.map((t) => ({ ...t, enabled: true })), custom()] as Locations;
}

/** The standard priced spots for wherever a car sits, or undefined outside a served area. */
export function defaultDeliveryFor(lng?: number, lat?: number): Locations | undefined {
  if (typeof lng !== 'number' || typeof lat !== 'number') return undefined;
  const area = AREAS.find((a) => withinKm(lng, lat, a.centre));
  return area ? ([...area.spots.map((t) => ({ ...t, enabled: true })), custom()] as Locations) : undefined;
}
