import { updateVehicleSchema } from './vehicle.schemas';

const spot = (over: Record<string, unknown>) => ({
  kind: 'airport', name: '', address: 'Dallas Love Field, 8008 Herb Kelleher Way, Dallas, TX', lng: -96.85, lat: 32.84, feeCents: 7500, ...over,
});
const parse = (s: Record<string, unknown>) => updateVehicleSchema.safeParse({ listing: { deliveryLocations: [s] } });

describe('delivery spot names', () => {
  it('takes a missing name from the address', () => {
    const r = parse(spot({}));
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.listing?.deliveryLocations?.[0].name).toBe('Dallas Love Field');
  });

  it('falls back to the kind when there is no address either', () => {
    const r = parse(spot({ kind: 'hotel', name: ' ', address: '' }));
    expect(r.success && r.data.listing?.deliveryLocations?.[0].name).toBe('Hotel');
  });

  it('keeps a name the host typed', () => {
    const r = parse(spot({ name: 'Terminal A curb' }));
    expect(r.success && r.data.listing?.deliveryLocations?.[0].name).toBe('Terminal A curb');
  });
});
