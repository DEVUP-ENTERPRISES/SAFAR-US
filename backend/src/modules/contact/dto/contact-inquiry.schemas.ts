import { z } from 'zod';
import { CONTACT_INTERESTS } from '../infrastructure/contact-inquiry.model';

export const createContactInquirySchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  phone: z.string().trim().max(20).optional(),
  interest: z.enum(CONTACT_INTERESTS),
  message: z.string().trim().min(5).max(2000),
});

export type CreateContactInquiryDto = z.infer<typeof createContactInquirySchema>;

// A signed-in guest stuck while booking; who they are comes from their account, never the form.
export const bookingHelpSchema = z.object({
  vehicleId: z.string().trim().max(64).optional(),
  start: z.string().trim().max(40).optional(),
  end: z.string().trim().max(40).optional(),
  problem: z.string().trim().max(300).optional(),
  message: z.string().trim().max(1000).optional(),
  page: z.string().trim().max(200).optional(),
});

export type BookingHelpDto = z.infer<typeof bookingHelpSchema>;

export const respondContactInquirySchema = z.object({
  notes: z.string().trim().max(1000).optional(),
});
