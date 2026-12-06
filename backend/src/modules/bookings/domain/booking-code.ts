import { randomId } from '../../../shared/utils/uuid';

/** The short code a guest and host quote for a trip. */
export const newBookingCode = (): string => `TURA-${randomId().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
