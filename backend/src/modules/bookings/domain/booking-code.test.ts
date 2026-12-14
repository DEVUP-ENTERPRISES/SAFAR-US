import { newBookingCode, normalizeBookingCode } from './booking-code';

describe('booking code', () => {
  it('new trips are CATODRIVE- codes', () => {
    expect(newBookingCode()).toMatch(/^CATODRIVE-[0-9A-F]{6}$/);
  });

  it('an old TURA- code from an email still finds the renamed trip', () => {
    expect(normalizeBookingCode(' tura-e76e19 ')).toBe('CATODRIVE-E76E19');
    expect(normalizeBookingCode('CATODRIVE-E76E19')).toBe('CATODRIVE-E76E19');
  });
});
