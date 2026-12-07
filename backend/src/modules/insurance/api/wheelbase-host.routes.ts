import { Router, type Request } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../../shared/middleware/async-handler';
import { authenticate } from '../../../shared/middleware/authenticate';
import { validate } from '../../../shared/middleware/validate';
import { sendSuccess } from '../../../shared/http/api-response';
import { ForbiddenError, NotFoundError } from '../../../core/errors/app-error';
import { hostService } from '../../hosts/application/host.service';
import { hostStaffService } from '../../hosts/application/host-staff.service';
import type { CaptainAbility } from '../../hosts/infrastructure/host-staff.model';
import { VehicleModel } from '../../vehicles/infrastructure/vehicle.model';
import { WheelbaseReservationModel } from '../infrastructure/wheelbase-reservation.model';
import { wheelbaseBookingService } from '../application/wheelbase-booking.service';
import { wheelbaseClaimService } from '../application/wheelbase-claim.service';
import { wheelbaseCalendarService } from '../application/wheelbase-calendar.service';
import { wheelbasePricingService, WEEKDAYS } from '../application/wheelbase-pricing.service';
import { wheelbaseExtensionService } from '../application/wheelbase-extension.service';
import { wheelbaseInsuranceService } from '../application/wheelbase-insurance.service';
import { wheelbaseReservationService } from '../application/wheelbase-reservation.service';
import { CLAIM_STATUSES } from '../infrastructure/wheelbase-reservation.model';

// Wheelbase tools for a host's cars, used by the owner or a Captain with the ability; approve, decline and cancel go through the normal booking endpoints.
const router = Router();
router.use(authenticate);

const OWNER_ONLY = 'Only the fleet owner can do this';

const hostIdOf = async (req: Request): Promise<string> => {
  const host = await hostService.getByUserId(req.principal!.userId);
  if (!host) throw new ForbiddenError(OWNER_ONLY);
  return host._id;
};

// Same rule as the trip screens: the owner, or an active Captain with the ability on that car.
const allowed = async (req: Request, ability: CaptainAbility, hostId: string, vehicleId?: string): Promise<string> => {
  const { allowed: ok } = await hostStaffService.can(req.principal!.userId, ability, hostId, vehicleId);
  if (!ok) throw new ForbiddenError('You don’t have access to this trip');
  return hostId;
};

const bookingHost = async (req: Request, ability: CaptainAbility): Promise<string> => {
  const r = await WheelbaseReservationModel.findById(req.params.id).select('hostId vehicleId').lean<{ hostId?: string; vehicleId?: string }>();
  if (!r?.hostId) throw new NotFoundError('Booking');
  return allowed(req, ability, r.hostId, r.vehicleId);
};

const carHost = async (req: Request, ability: CaptainAbility): Promise<string> => {
  const v = await VehicleModel.findById(req.params.vehicleId).select('hostId').lean<{ hostId?: string }>();
  if (!v?.hostId) throw new NotFoundError('Car');
  return allowed(req, ability, v.hostId, req.params.vehicleId);
};

const reservation = z.object({ id: z.string().regex(/^\d{1,20}$/) });
const car = z.object({ vehicleId: z.string().trim().min(1).max(64) });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

router.get('/cars', asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseInsuranceService.forHost(await hostIdOf(req)))));

router.get('/earnings', asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseReservationService.hostEarnings(await hostIdOf(req)))));

router.get(
  '/bookings/:id/documents',
  validate({ params: reservation }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseBookingService.documents({ hostId: await bookingHost(req, 'trip:view') }, req.params.id))),
);

router.get(
  '/bookings/:id/drivers',
  validate({ params: reservation }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseBookingService.drivers({ hostId: await bookingHost(req, 'trip:view') }, req.params.id))),
);

router.post(
  '/bookings/:id/claim',
  validate({ params: reservation, body: z.object({ description: z.string().trim().min(5).max(2000) }) }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseClaimService.report(await bookingHost(req, 'incident:report'), req.params.id, req.principal!.userId, req.body.description))),
);

router.patch(
  '/bookings/:id/claim',
  validate({
    params: reservation,
    body: z.object({ status: z.enum(CLAIM_STATUSES).optional(), wheelbaseClaimNumber: z.string().trim().min(1).max(60).optional(), note: z.string().trim().max(1000).optional() }),
  }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseClaimService.update(await bookingHost(req, 'incident:report'), req.params.id, req.principal!.userId, req.body))),
);

router.post(
  '/bookings/:id/extension/:action',
  validate({ params: reservation.extend({ action: z.enum(['done', 'decline']) }), body: z.object({ note: z.string().trim().max(500).optional() }) }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseExtensionService.decide(await hostIdOf(req), req.params.id, req.params.action as 'done' | 'decline', req.body.note))),
);

router.get('/cars/:vehicleId/blocks', validate({ params: car }), asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseCalendarService.list(await carHost(req, 'calendar:manage'), req.params.vehicleId))));

router.post(
  '/cars/:vehicleId/blocks',
  validate({ params: car, body: z.object({ from: day, to: day, reason: z.string().trim().min(2).max(120) }) }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseCalendarService.create(await carHost(req, 'calendar:manage'), req.params.vehicleId, req.body))),
);

router.delete(
  '/cars/:vehicleId/blocks/:blockId',
  validate({ params: car.extend({ blockId: z.coerce.number().int().positive() }) }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseCalendarService.remove(await carHost(req, 'calendar:manage'), req.params.vehicleId, Number(req.params.blockId)))),
);

router.get('/cars/:vehicleId/price-rules', validate({ params: car }), asyncHandler(async (req, res) => sendSuccess(res, await wheelbasePricingService.list(await hostIdOf(req), req.params.vehicleId))));

router.post(
  '/cars/:vehicleId/price-rules',
  validate({
    params: car,
    body: z.object({
      kind: z.enum(['price', 'min_stay']),
      from: day.optional(),
      to: day.optional(),
      days: z.array(z.enum(WEEKDAYS)).max(7).optional(),
      mode: z.enum(['set', 'percent']).optional(),
      amountCents: z.number().int().optional(),
      percent: z.number().int().optional(),
      minNights: z.number().int().optional(),
      label: z.string().trim().max(120).optional(),
    }),
  }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbasePricingService.create(await hostIdOf(req), req.params.vehicleId, req.body))),
);

router.delete(
  '/cars/:vehicleId/price-rules/:ruleId',
  validate({ params: car.extend({ ruleId: z.string().trim().regex(/^[\w-]{1,64}$/) }) }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbasePricingService.remove(await hostIdOf(req), req.params.vehicleId, req.params.ruleId))),
);

export { router as wheelbaseHostRoutes };
