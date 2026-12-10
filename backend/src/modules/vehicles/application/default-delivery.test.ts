import { defaultDeliveryFor, isDallasArea } from './default-delivery';

describe('defaultDeliveryFor', () => {
  it('gives a Dallas car DAL, DFW, Frisco and custom delivery with fixed coordinates', () => {
    const spots = defaultDeliveryFor(-96.85, 32.84)!;
    expect(spots.map((s) => s.name)).toEqual([
      'Dallas Love Field Airport (DAL)',
      'Dallas/Fort Worth International Airport (DFW)',
      'Omni PGA Frisco Resort',
      'Custom delivery',
    ]);
    expect(spots.find((s) => s.name.includes('DFW'))).toMatchObject({ fee: 8000, minTripDays: 2, accessMethod: 'lockbox', lat: 32.8998 });
    expect(spots.find((s) => s.name.includes('DAL'))).toMatchObject({ fee: 7500, parkingRate: 'hourly' });
  });

  it("gives a Chicago car O'Hare", () => {
    const spots = defaultDeliveryFor(-87.63, 41.88)!;
    expect(spots.map((s) => s.name)).toEqual(["O'Hare International Airport (ORD)", 'Custom delivery']);
    expect(spots[0]).toMatchObject({ fee: 4000, kind: 'airport' });
  });

  it('gives nothing outside a served area or without coordinates', () => {
    expect(defaultDeliveryFor(-118.24, 34.05)).toBeUndefined();
    expect(defaultDeliveryFor(undefined, undefined)).toBeUndefined();
    expect(isDallasArea(-87.63, 41.88)).toBe(false);
  });
});
