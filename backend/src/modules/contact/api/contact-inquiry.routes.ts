import { Router } from 'express';
import { contactInquiryService } from '../application/contact-inquiry.service';
import { bookingHelpSchema, createContactInquirySchema } from '../dto/contact-inquiry.schemas';
import { asyncHandler } from '../../../shared/middleware/async-handler';
import { authenticate, authenticateOptional } from '../../../shared/middleware/authenticate';
import { authLimiter } from '../../../shared/middleware/auth-rate-limit';
import { validate } from '../../../shared/middleware/validate';
import { sendCreated } from '../../../shared/http/api-response';

const router = Router();

/** Public contact form. No login required; rate-limited since it's an
 *  unauthenticated write surface. */
router.post(
  '/contact',
  authLimiter,
  authenticateOptional,
  validate({ body: createContactInquirySchema }),
  asyncHandler(async (req, res) => {
    const doc = await contactInquiryService.create(req.body, {
      userId: req.principal?.userId,
      ip: req.ip,
      userAgent: req.header('user-agent'),
    });
    sendCreated(res, { id: doc._id });
  }),
);

/** Signed-in guest stuck while booking: we reach them on the phone and email from their account. */
router.post(
  '/contact/booking-help',
  authLimiter,
  authenticate,
  validate({ body: bookingHelpSchema }),
  asyncHandler(async (req, res) => {
    sendCreated(res, await contactInquiryService.bookingHelp(req.principal!.userId, req.body, { ip: req.ip, userAgent: req.header('user-agent') }));
  }),
);

export const contactInquiryRoutes = router;
