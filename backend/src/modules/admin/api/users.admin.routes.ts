import { Router } from 'express';
import { z } from 'zod';
import { userRepository } from '../../users/infrastructure/user.repository';
import { asyncHandler } from '../../../shared/middleware/async-handler';
import { authorize } from '../../../shared/middleware/authorize';
import { validate } from '../../../shared/middleware/validate';
import { sendSuccess } from '../../../shared/http/api-response';
import { adminUserProfileService } from '../../users/application/admin-user-profile.service';
import { accountActionService } from '../../users/application/account-action.service';

const router = Router();

router.get(
  '/users',
  authorize('admin:read'),
  asyncHandler(async (req, res) => {
    const page = await userRepository.adminList({
      q: req.query.q as string,
      status: req.query.status as string,
      role: req.query.role as string,
      cursor: req.query.cursor as string,
    });
    sendSuccess(res, page.items, 200, { pagination: { nextCursor: page.nextCursor, hasMore: page.hasMore } });
  }),
);

/** User 360: setup steps, booking readiness, ID check, cards, documents, trips, host profile, recent activity. */
router.get(
  '/users/:id',
  authorize('admin:read'),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await adminUserProfileService.get(req.params.id));
  }),
);

router.post(
  '/users/:id/status',
  authorize('user:manage'),
  validate({ body: z.object({ status: z.enum(['active', 'restricted', 'under_review', 'suspended', 'banned']), reason: z.string().trim().min(5).max(500), blockIdentity: z.boolean().optional() }) }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, { id: req.params.id, ...(await accountActionService.apply(req.params.id, req.body.status, req.body.reason, req.principal!.userId, { blockIdentity: req.body.blockIdentity })) });
  }),
);

export const usersAdminRoutes = router;
