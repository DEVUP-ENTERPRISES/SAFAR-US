import { Router } from 'express';
import { sendCsv } from '../../../shared/utils/csv';
import { z } from 'zod';
import { assetPartnerApplicationService } from '../application/asset-partner-application.service';
import { assetPartnerSignupService } from '../application/asset-partner-signup.service';
import { reviewApplicationSchema } from '../dto/asset-partner-application.schemas';
import { explainRejection } from '../domain/rejection-reasons';
import { REJECTION_REASONS } from '../infrastructure/asset-partner-application.model';
import { CHANGE_ITEMS, CHANGE_KEYS } from '../domain/application-rules';
import { asyncHandler } from '../../../shared/middleware/async-handler';
import { authorize } from '../../../shared/middleware/authorize';
import { validate } from '../../../shared/middleware/validate';
import { sendSuccess } from '../../../shared/http/api-response';
import { applicationsCsv } from '../application/asset-partner-application-export';

const router = Router();

router.get(
  '/asset-partner-applications',
  authorize('admin:read'),
  validate({
    query: z.object({
      status: z.enum(['submitted', 'under_review', 'changes_requested', 'approved', 'rejected']).optional(),
      kind: z.enum(['partner', 'vehicle']).optional(),
      limit: z.coerce.number().int().min(1).max(50).optional(),
      skip: z.coerce.number().int().min(0).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const result = await assetPartnerApplicationService.adminList(req.query as never);
    sendSuccess(res, result.items, 200, { total: result.total });
  }),
);

/** People who signed up on the partner portal and have not sent an application. */
router.get(
  '/asset-partner-signups',
  authorize('admin:read'),
  validate({
    query: z.object({
      emailVerified: z.enum(['true', 'false']).optional(),
      limit: z.coerce.number().int().min(1).max(50).optional(),
      skip: z.coerce.number().int().min(0).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as { emailVerified?: 'true' | 'false'; limit?: number; skip?: number };
    const result = await assetPartnerSignupService.list({ ...q, emailVerified: q.emailVerified && q.emailVerified === 'true' });
    res.set('Cache-Control', 'private, no-store');
    sendSuccess(res, result.items, 200, { total: result.total });
  }),
);

/** The decline reasons ops can pick, with the words the applicant will read. */
router.get(
  '/asset-partner-applications/rejection-reasons',
  authorize('admin:read'),
  asyncHandler(async (_req, res) => {
    sendSuccess(res, explainRejection([...REJECTION_REASONS]));
  }),
);

/** What ops can send back for correction, with the names the partner will read. */
router.get(
  '/asset-partner-applications/change-items',
  authorize('admin:read'),
  asyncHandler(async (_req, res) => {
    sendSuccess(res, CHANGE_KEYS.map((key) => ({ key, label: CHANGE_ITEMS[key] })));
  }),
);

/** Every application matching the list filters, as a spreadsheet for the team. */
router.get(
  '/asset-partner-applications/export.csv',
  authorize('admin:read'),
  validate({ query: z.object({ status: z.enum(['submitted', 'under_review', 'changes_requested', 'approved', 'rejected']).optional(), kind: z.enum(['partner', 'vehicle']).optional() }) }),
  asyncHandler(async (req, res) => {
    const rows = await assetPartnerApplicationService.exportRows(req.query as { status?: string; kind?: string });
    sendCsv(res, `asset-partner-applications-${new Date().toISOString().slice(0, 10)}.csv`, applicationsCsv(rows));
  }),
);

router.get(
  '/asset-partner-applications/:id/export.csv',
  authorize('admin:read'),
  asyncHandler(async (req, res) => {
    const [app] = await assetPartnerApplicationService.exportRows({ id: req.params.id });
    sendCsv(res, `application-${app.reference}.csv`, applicationsCsv([app]));
  }),
);

router.get(
  '/asset-partner-applications/:id',
  authorize('admin:read'),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await assetPartnerApplicationService.adminOne(req.params.id));
  }),
);

/** Approve or reject. Approving is the gate: it verifies the applicant's host
 *  account (creating one if needed) so vehicle.service will let them list. */
router.post(
  '/asset-partner-applications/:id/review',
  authorize('host:manage'),
  validate({ body: reviewApplicationSchema }),
  asyncHandler(async (req, res) => {
    const app = await assetPartnerApplicationService.review(
      req.params.id,
      req.principal!.userId,
      req.body.decision,
      req.body.notes,
      req.body.rejection,
      req.body.joiningFeeCents,
      req.body.changes,
    );
    sendSuccess(res, app);
  }),
);

export const assetPartnerApplicationAdminRoutes = router;
