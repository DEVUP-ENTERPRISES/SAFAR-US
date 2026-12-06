import { Router, type Request } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../../shared/middleware/async-handler';
import { authenticate } from '../../../shared/middleware/authenticate';
import { authorize } from '../../../shared/middleware/authorize';
import { validate } from '../../../shared/middleware/validate';
import { sendSuccess } from '../../../shared/http/api-response';
import { ForbiddenError } from '../../../core/errors/app-error';
import { hostService } from '../../hosts/application/host.service';
import { wheelbaseBookingService } from '../application/wheelbase-booking.service';
import { wheelbaseClaimService } from '../application/wheelbase-claim.service';
import { wheelbaseCalendarService } from '../application/wheelbase-calendar.service';
import { wheelbasePricingService, WEEKDAYS } from '../application/wheelbase-pricing.service';
import { wheelbaseExtensionService } from '../application/wheelbase-extension.service';
import { wheelbaseInsuranceService } from '../application/wheelbase-insurance.service';
import { CLAIM_STATUSES } from '../infrastructure/wheelbase-reservation.model';

// Wheelbase tools for a host's own cars; approve, decline and cancel go through the normal booking endpoints.
const router = Router();
router.use(authenticate, authorize('host:manage'));

const hostIdOf = async (req: Request): Promise<string> => {
  const host = await hostService.getByUserId(req.principal!.userId);
  if (!host) throw new ForbiddenError('Only hosts can do this');
  return host._id;
};

const reservation = z.object({ id: z.string().regex(/^\d{1,20}$/) });
const car = z.object({ vehicleId: z.string().trim().min(1).max(64) });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

router.get('/cars', asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseInsuranceService.forHost(await hostIdOf(req)))));

router.get(
  '/bookings/:id/documents',
  validate({ params: reservation }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseBookingService.documents({ hostId: await hostIdOf(req) }, req.params.id))),
);

router.get(
  '/bookings/:id/drivers',
  validate({ params: reservation }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseBookingService.drivers({ hostId: await hostIdOf(req) }, req.params.id))),
);

router.post(
  '/bookings/:id/claim',
  validate({ params: reservation, body: z.object({ description: z.string().trim().min(5).max(2000) }) }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseClaimService.report(await hostIdOf(req), req.params.id, req.principal!.userId, req.body.description))),
);

router.patch(
  '/bookings/:id/claim',
  validate({
    params: reservation,
    body: z.object({ status: z.enum(CLAIM_STATUSES).optional(), wheelbaseClaimNumber: z.string().trim().min(1).max(60).optional(), note: z.string().trim().max(1000).optional() }),
  }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseClaimService.update(await hostIdOf(req), req.params.id, req.principal!.userId, req.body))),
);

router.post(
  '/bookings/:id/extension/:action',
  validate({ params: reservation.extend({ action: z.enum(['done', 'decline']) }), body: z.object({ note: z.string().trim().max(500).optional() }) }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseExtensionService.decide(await hostIdOf(req), req.params.id, req.params.action as 'done' | 'decline', req.body.note))),
);

router.get('/cars/:vehicleId/blocks', validate({ params: car }), asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseCalendarService.list(await hostIdOf(req), req.params.vehicleId))));

router.post(
  '/cars/:vehicleId/blocks',
  validate({ params: car, body: z.object({ from: day, to: day, reason: z.string().trim().min(2).max(120) }) }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseCalendarService.create(await hostIdOf(req), req.params.vehicleId, req.body))),
);

router.delete(
  '/cars/:vehicleId/blocks/:blockId',
  validate({ params: car.extend({ blockId: z.coerce.number().int().positive() }) }),
  asyncHandler(async (req, res) => sendSuccess(res, await wheelbaseCalendarService.remove(await hostIdOf(req), req.params.vehicleId, Number(req.params.blockId)))),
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
