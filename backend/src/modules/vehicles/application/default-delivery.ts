import type { createVehicleSchema } from '../dto/vehicle.schemas';

// Fixed coordinates: the geocoder cannot find airports by name, and these spots never move.
const DEFAULT_DELIVERY_TEMPLATE = [
  { kind: 'airport' as const, name: 'Dallas Love Field Airport', address: '8008 Herb Kelleher Way, Dallas, TX 75235', lat: 32.8439, lng: -96.8497, fee: 7500, minTripDays: 2, accessMethod: 'lockbox' as const, parkingRate: 'hourly' as const },
  { kind: 'airport' as const, name: 'Dallas/Fort Worth International Airport', address: '2400 Aviation Dr, DFW Airport, TX 75261', lat: 32.8998, lng: -97.0403, fee: 8000, minTripDays: 2, accessMethod: 'lockbox' as const },
  { kind: 'hotel' as const, name: 'Omni PGA Frisco Resort', address: '4341 PGA Parkway, Frisco, TX 75033', lat: 33.2129, lng: -96.8485, fee: 10000, minTripDays: 0, accessMethod: 'remote_unlock' as const },
] as const;

// The standard spots are Dallas-area; a car further than this from DFW does not get them.
const DFW = { lat: 32.8998, lng: -97.0403 };
const AREA_KM = 100;

/** Whether a car sits close enough to Dallas for the standard DFW / Love Field / Frisco spots to make sense. */
export function isDallasArea(lng?: number, lat?: number): boolean {
  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
  const rad = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(rad(lat - DFW.lat) / 2) ** 2 + Math.cos(rad(DFW.lat)) * Math.cos(rad(lat)) * Math.sin(rad(lng - DFW.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a)) <= AREA_KM;
}

type Locations =NonNullable<ReturnType<typeof createVehicleSchema.parse>['listing']['deliveryLocations']>;

export function buildDefaultDeliveryLocations(): Locations {
  return [
    ...DEFAULT_DELIVERY_TEMPLATE.map((t) => ({ ...t, enabled: true })),
    { kind: 'custom', name: 'Custom delivery', address: '', fee: 10000, minTripDays: 0, accessMethod: 'in_person', radiusMiles: 20, enabled: true },
  ] as Locations;
}
