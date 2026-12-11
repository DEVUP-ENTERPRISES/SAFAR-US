import { trackingPhaseService } from './tracking-phase.service';
import { platformConfigService } from '../../platform-config/application/platform-config.service';
import type { BookingDoc } from '../../bookings/infrastructure/booking.model';

const MIN = 60_000;
const booking = (startOffsetMin: number) =>
  ({ _id: 'b1', status: 'paid', period: { start: new Date(Date.now() + startOffsetMin * MIN), end: new Date(Date.now() + 3 * 24 * 60 * MIN) } }) as unknown as BookingDoc;

beforeEach(async () => {
  jest.restoreAllMocks();
  jest.spyOn(platformConfigService, 'get').mockResolvedValue({ tracking: { approachWindowMinutes: 60, overdueGraceMinutes: 60 } } as never);
});

describe('pickup location window', () => {
  it('is off until the window opens before pickup', async () => {
    expect((await trackingPhaseService.resolveFor(booking(90), null)).trackingEnabled).toBe(false);
  });

  it('shares before pickup and says it stops an hour after the pickup time at the latest', async () => {
    const s = await trackingPhaseService.resolveFor(booking(30), null);
    expect(s.phase).toBe('approach');
    expect(+s.closesAt! - +booking(30).period.start).toBeGreaterThan(59 * MIN);
  });

  it('keeps sharing for a late handover inside the window', async () => {
    expect((await trackingPhaseService.resolveFor(booking(-30), null)).phase).toBe('approach');
  });

  it('stops on its own once the window after pickup has passed, even if the trip never started', async () => {
    const s = await trackingPhaseService.resolveFor(booking(-61), null);
    expect(s.trackingEnabled).toBe(false);
    expect(s.phase).toBe('off');
  });
});
