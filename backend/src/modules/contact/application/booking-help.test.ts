import { contactInquiryService } from './contact-inquiry.service';
import { ContactInquiryModel } from '../infrastructure/contact-inquiry.model';
import { UserModel } from '../../users/infrastructure/user.model';
import { VehicleModel } from '../../vehicles/infrastructure/vehicle.model';
import { channelProviders } from '../../notifications/infrastructure/channel.providers';
import * as bus from '../../../shared/events/event-bus';
import { EVENTS } from '../../../core/events/event-names';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';

beforeAll(connectTestDb);
afterAll(async () => {
  await clearTestDb();
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearTestDb();
  jest.restoreAllMocks();
  await UserModel.collection.insertOne({ _id: 'g1', email: 'sam@example.com', phone: '+12145550100', firstName: 'Sam', lastName: 'Lee' } as never);
  await VehicleModel.collection.insertOne({ _id: 'car1', year: 2023, make: 'Honda', model: 'Odyssey' } as never);
});

describe('booking help from checkout', () => {
  it('takes the phone and email from the account, records the car and problem, and alerts staff', async () => {
    const email = jest.spyOn(channelProviders.email, 'send').mockResolvedValue(undefined as never);
    const emit = jest.spyOn(bus, 'emit');
    const r = await contactInquiryService.bookingHelp('g1', { vehicleId: 'car1', start: '2026-12-20T16:00:00Z', problem: 'Your card was declined' }, {});

    expect(r.repeat).toBe(false);
    const doc = (await ContactInquiryModel.findById(r.id).lean())!;
    expect(doc).toMatchObject({ fullName: 'Sam Lee', email: 'sam@example.com', phone: '+12145550100', interest: 'booking_help', status: 'new', submittedByUserId: 'g1' });
    expect(doc.message).toContain('2023 Honda Odyssey');
    expect(doc.message).toContain('Your card was declined');
    expect(email.mock.calls[0]?.[0]).toMatchObject({ templateKey: 'contact.booking_help' });
    expect(emit).toHaveBeenCalledWith(EVENTS.BOOKING_HELP_REQUESTED, r.id, expect.objectContaining({ phone: '+12145550100', email: 'sam@example.com' }));
  });

  it('a second tap within 10 minutes returns the same request instead of a new one', async () => {
    jest.spyOn(channelProviders.email, 'send').mockResolvedValue(undefined as never);
    const first = await contactInquiryService.bookingHelp('g1', {}, {});
    const again = await contactInquiryService.bookingHelp('g1', { message: 'Still stuck' }, {});
    expect(again).toEqual({ id: first.id, repeat: true });
    expect(await ContactInquiryModel.countDocuments()).toBe(1);
  });
});
