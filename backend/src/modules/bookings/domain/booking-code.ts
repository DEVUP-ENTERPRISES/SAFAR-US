import { randomId } from '../../../shared/utils/uuid';

/** The short code a guest and host quote for a trip. */
export const BOOKING_CODE_PREFIX = 'CATODRIVE-';

export const newBookingCode = (): string => `${BOOKING_CODE_PREFIX}${randomId().replace(/-/g, '').slice(0, 6).toUpperCase()}`;

/** Trips booked before the rename carry TURA- in old emails; either spelling finds the trip. */
export const normalizeBookingCode = (code: string): string => code.trim().toUpperCase().replace(/^TURA-/, BOOKING_CODE_PREFIX);
