const send = jest.fn(async (_n: { userId: string; title: string; body: string }) => undefined);
jest.mock('../modules/notifications/application/notification.service', () => ({ notificationService: { send } }));
jest.mock('../realtime/emitter', () => ({ realtimeEmitter: { toUser: jest.fn(), toBooking: jest.fn() }, RT: {} }));
jest.mock('../modules/insurance/application/wheelbase-mirror.service', () => ({ wheelbaseMirrorService: { closeInWheelbase: jest.fn(async () => undefined) } }));

import { registerEventSubscribers } from './event-subscriptions';
import { emit } from '../shared/events/event-bus';
import { EVENTS } from '../core/events/event-names';

const flush = () => new Promise((r) => setTimeout(r, 20));
const expire = async (reason?: string) => {
  send.mockClear();
  emit(EVENTS.BOOKING_EXPIRED, 'b1', { bookingId: 'b1', guestId: 'guest-1', hostId: 'host-1', reason });
  await flush();
  return send.mock.calls.map(([n]) => n);
};

beforeAll(() => registerEventSubscribers());

describe('the booking-expired notice says what really happened', () => {
  it('an unfinished checkout tells only the guest, and never blames the host', async () => {
    const sent = await expire('payment');
    expect(sent).toEqual([expect.objectContaining({ userId: 'guest-1', title: 'Your booking wasn’t finished' })]);
    expect(sent[0].body).toMatch(/haven’t been charged/);
    expect(sent[0].body).not.toMatch(/host/i);
  });

  it('a paid trip lost to someone else says the refund comes through Wheelbase', async () => {
    const sent = await expire('dates_taken');
    expect(sent).toEqual([expect.objectContaining({ userId: 'guest-1', title: 'We couldn’t confirm your trip' })]);
    expect(sent[0].body).toMatch(/refund/);
    expect(sent[0].body).not.toMatch(/haven’t been charged/);
  });

  it('a request the host never answered keeps its own notice', async () => {
    const sent = await expire('no_response');
    expect(sent[0]).toMatchObject({ userId: 'guest-1', title: 'Your request expired' });
  });
});
