import { Router } from 'express';
import { z } from 'zod';
import { bookingService } from '../../bookings/application/booking.service';
import { messageService } from '../../messaging/application/message.service';
import { asyncHandler } from '../../../shared/middleware/async-handler';
import { authorize } from '../../../shared/middleware/authorize';
import { validate } from '../../../shared/middleware/validate';
import { sendSuccess } from '../../../shared/http/api-response';
import { adminBookingOverviewService } from '../../bookings/application/admin-booking-overview.service';
import { guestIdentityCheckService } from '../../trips/application/guest-identity-check.service';
import { viewerOf, noStore } from '../../../shared/http/viewer';
import { tripChangeService } from '../../bookings/application/trip-change.service';
import { storageGateway } from '../../../infrastructure/storage/storage.provider';
import { NotFoundError } from '../../../core/errors/app-error';
import { depositService } from '../../payments/application/deposit.service';
import { tripEvidenceService } from '../../trips/application/trip-evidence.service';
import { auditService } from '../../audit/application/audit.service';
import { ownInsuranceService } from '../../insurance/application/own-insurance.service';
import { chargeRequestService } from '../../bookings/application/charge-request.service';
import { assertEvidenceUrl } from '../../bookings/application/incidentals.service';

const router = Router();

router.get(
  '/bookings',
  authorize('admin:read'),
  asyncHandler(async (req, res) => {
    const result = await bookingService.adminList({
      status: req.query.status as string,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      skip: req.query.skip ? Number(req.query.skip) : undefined,
    });
    sendSuccess(res, result.items, 200, { total: result.total });
  }),
);

/** Late cancellations guests asked us to review; a refund decision, so it sits with whoever can refund. */
router.get(
  '/bookings/exceptions',
  authorize('payment:refund'),
  validate({ query: z.object({ status: z.enum(['pending', 'decided']).default('pending') }) }),
  asyncHandler(async (req, res) => {
    noStore(res);
    const status = (req.query as { status?: 'pending' | 'decided' }).status ?? 'pending';
    sendSuccess(res, await tripChangeService.listExceptions(status));
  }),
);

/** Short-lived links to the proof on one request; only files attached to that request can be opened here. */
router.get(
  '/bookings/:id/exception/proof',
  authorize('payment:refund'),
  asyncHandler(async (req, res) => {
    noStore(res);
    const booking = await bookingService.getDoc(req.params.id);
    if (!booking.exception) throw new NotFoundError('Exception request');
    const files = await Promise.all(
      booking.exception.proofKeys.map(async (key) => ({ key, url: await storageGateway.createDownloadUrl(key) })),
    );
    sendSuccess(res, files);
  }),
);

/** A short-lived link to the insurance card the guest uploaded for this trip. */
router.get(
  '/bookings/:id/own-insurance/card',
  authorize('kyc:review'),
  asyncHandler(async (req, res) => {
    noStore(res);
    void auditService.record({ actorId: req.principal!.userId, actorRoles: req.principal!.roles, action: 'own_insurance.view', resourceType: 'booking', resourceId: req.params.id, status: 200 });
    sendSuccess(res, { url: await ownInsuranceService.cardUrl(req.params.id) });
  }),
);

router.post(
  '/bookings/:id/own-insurance/review',
  authorize('kyc:review'),
  validate({ body: z.object({ decision: z.enum(['approved', 'rejected']), reason: z.string().trim().max(500).optional() }) }),
  asyncHandler(async (req, res) => {
    const own = await ownInsuranceService.review(req.principal!.userId, req.params.id, req.body.decision, req.body.reason);
    void auditService.record({ actorId: req.principal!.userId, actorRoles: req.principal!.roles, action: `own_insurance.${req.body.decision}`, resourceType: 'booking', resourceId: req.params.id, after: { reason: req.body.reason }, status: 200 });
    sendSuccess(res, own);
  }),
);

router.post(
  '/bookings/:id/own-insurance/reinstate',
  authorize('kyc:review'),
  asyncHandler(async (req, res) => {
    const own = await ownInsuranceService.reinstate(req.principal!.userId, req.params.id);
    void auditService.record({ actorId: req.principal!.userId, actorRoles: req.principal!.roles, action: 'own_insurance.reinstated', resourceType: 'booking', resourceId: req.params.id, after: { charge: own.charge }, status: 200 });
    sendSuccess(res, own);
  }),
);

router.post(
  '/bookings/:id/charge-requests',
  authorize('payment:refund'),
  validate({
    body: z.object({
      type: z.enum(['fuel', 'cleaning', 'smoking', 'pet', 'toll', 'fine', 'other']),
      title: z.string().trim().min(3).max(80),
      amount: z.number().int().min(100).max(100_000),
      note: z.string().trim().min(10).max(300),
      evidenceUrl: z.string().url().max(600).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    if (req.body.evidenceUrl) assertEvidenceUrl(req.body.evidenceUrl);
    sendSuccess(res, await chargeRequestService.request(req.params.id, req.body, req.principal!.userId), 201);
  }),
);

router.post(
  '/bookings/:id/charge-requests/:requestId/cancel',
  authorize('payment:refund'),
  validate({ body: z.object({ reason: z.string().trim().min(3).max(300) }) }),
  asyncHandler(async (req, res) => {
    await chargeRequestService.cancel(req.params.id, req.params.requestId, req.principal!.userId, req.body.reason);
    sendSuccess(res, { cancelled: true });
  }),
);

router.post(
  '/bookings/:id/charge-requests/:requestId/resend',
  authorize('payment:refund'),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await chargeRequestService.resend(req.params.id, req.params.requestId, req.principal!.userId));
  }),
);

router.post(
  '/bookings/:id/exception/decide',
  authorize('payment:refund'),
  validate({
    body: z.object({
      decision: z.enum(['approved', 'partial', 'rejected']),
      amountCents: z.number().int().min(1).optional(),
      note: z.string().trim().max(1000).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await tripChangeService.decideException(req.principal!.userId, req.params.id, req.body));
  }),
);

router.get(
  '/bookings/:id',
  authorize('admin:read'),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await bookingService.getDoc(req.params.id));
  }),
);

/** The booking with its car, host and guest (identity summary, no photos). */
router.get(
  '/bookings/:id/overview',
  authorize('admin:read'),
  asyncHandler(async (req, res) => {
    noStore(res);
    const p = req.principal!.permissions;
    sendSuccess(res, await adminBookingOverviewService.overview(req.params.id, p.includes('*') || p.includes('kyc:review')));
  }),
);

/** One PDF with everything about a trip for an insurer or adjuster; each download is audit-logged because it holds personal data. */
router.get(
  '/bookings/:id/evidence.pdf',
  authorize('claim:manage'),
  asyncHandler(async (req, res) => {
    const { pdf, filename, sha256 } = await tripEvidenceService.build(req.params.id, req.principal!.userId);
    void auditService.record({ actorId: req.principal!.userId, actorRoles: req.principal!.roles, action: 'trip_evidence.download', resourceType: 'booking', resourceId: req.params.id, after: { sha256 }, status: 200 });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'private, no-store', 'X-Content-SHA256': sha256 });
    res.send(pdf);
  }),
);

/** No security deposit for this booking (e.g. CatoDrive's own trips); a hold already placed is released. */
router.post(
  '/bookings/:id/deposit-waiver',
  authorize('claim:manage'),
  validate({ body: z.object({ reason: z.string().trim().min(3).max(300) }) }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await depositService.waive(req.params.id, req.principal!.userId, req.body.reason));
  }),
);

router.delete(
  '/bookings/:id/deposit-waiver',
  authorize('claim:manage'),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await depositService.unwaive(req.params.id, req.principal!.userId));
  }),
);

/** Open the guest's ID photos for a timed view; the reason goes to the audit log. */
router.post(
  '/bookings/:id/guest-id/open',
  authorize('kyc:review'),
  validate({ body: z.object({ reason: z.string().trim().min(5).max(200) }).strict() }),
  asyncHandler(async (req, res) => {
    noStore(res);
    sendSuccess(res, await adminBookingOverviewService.openId(viewerOf(req), req.params.id, req.body.reason));
  }),
);

router.post(
  '/bookings/:id/guest-id/file',
  authorize('kyc:review'),
  validate({ body: z.object({ token: z.string().min(20).max(100), kind: z.enum(['selfie', 'licence_front', 'licence_back']) }).strict() }),
  asyncHandler(async (req, res) => {
    noStore(res);
    sendSuccess(res, await adminBookingOverviewService.idFile(viewerOf(req), req.params.id, req.body.token, req.body.kind));
  }),
);

/** Staff checked the guest after the host's "not the same person": the trip can start again. */
router.post(
  '/bookings/:id/identity-check/clear',
  authorize('kyc:review'),
  validate({ body: z.object({ reason: z.string().trim().min(5).max(300) }).strict() }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await guestIdentityCheckService.clear(viewerOf(req), req.params.id, req.body.reason));
  }),
);

/** Read-only host↔guest thread for a booking — for investigating disputes. */
router.get(
  '/bookings/:id/messages',
  authorize('booking:manage'),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await messageService.adminThread(req.params.id));
  }),
);

/** Admin intervention: force-cancel + full refund (finance/refund approval). */
router.post(
  '/bookings/:id/cancel',
  authorize('booking:manage'),
  validate({ body: z.object({ reason: z.string().min(3).max(300) }) }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await bookingService.adminCancel(req.principal!.userId, req.params.id, req.body.reason));
  }),
);

export const bookingsAdminRoutes = router;
