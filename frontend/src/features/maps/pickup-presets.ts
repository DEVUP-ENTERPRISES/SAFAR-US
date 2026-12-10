export interface PickupPreset { name: string; label: string; lat: number; lng: number; city: string }

// Airports the fleet hands cars over at; shown as one-tap picks above the address search.
export const PICKUP_PRESETS: PickupPreset[] = [
  { name: 'Dallas Love Field Airport (DAL)', label: '8008 Herb Kelleher Way, Dallas, TX 75235', lat: 32.8439, lng: -96.8497, city: 'Dallas' },
  { name: 'Dallas/Fort Worth International Airport (DFW)', label: '2400 Aviation Dr, DFW Airport, TX 75261', lat: 32.8998, lng: -97.0403, city: 'Dallas' },
  { name: "O'Hare International Airport (ORD)", label: "10000 W O'Hare Ave, Chicago, IL 60666", lat: 41.9786, lng: -87.9048, city: 'Chicago' },
];
