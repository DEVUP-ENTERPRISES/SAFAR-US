import { stateOf } from './us-state';

describe('the state a car is in', () => {
  it('uses the saved state first', () => expect(stateOf({ state: 'tx', address: 'Tulsa, Oklahoma' })).toBe('TX'));
  it('reads a state name or code from the address', () => {
    expect(stateOf({ address: 'Love Field, Dallas, Texas, United States' })).toBe('TX');
    expect(stateOf({ address: '1 Main St, Irving, TX 75038' })).toBe('TX');
    expect(stateOf({ address: '5 Elm, New York, New York, USA' })).toBe('NY');
  });
  it('is unknown when the address names no state', () => {
    expect(stateOf({ address: 'Irving' })).toBeUndefined();
    expect(stateOf(undefined)).toBeUndefined();
  });
});
