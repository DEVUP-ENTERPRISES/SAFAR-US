import { config } from '../../../config';
import { ExternalServiceError } from '../../../core/errors/app-error';
import { logger } from '../../../infrastructure/logging/logger';
import { kv } from '../../../infrastructure/cache/kv-store';

export interface Money {
  value: number;
  currency: string;
  display: string;
}

export interface WbLineItem {
  type: string;
  name: string;
  quantity: number;
  amount: Money;
  tax_amount: Money;
  required: boolean;
  meta?: Record<string, unknown>;
}

export interface WbTotals {
  subtotal: Money;
  tax_total: Money;
  discount: Money;
  security_deposit: Money;
  total: Money;
}

export interface WbPayment {
  total: Money;
  total_paid: Money;
  balance: Money;
  reserve?: { amount: Money; due_date: string | null; paid: boolean } | null;
  final_balance?: { amount: Money; due_date: string | null; paid: boolean } | null;
}

export interface WbQuote {
  dates: { start_date: string; end_date: string; duration_nights: number };
  currency: string;
  line_items: WbLineItem[];
  taxes: { name: string; amount: Money; rate: number | null }[];
  totals: WbTotals;
  payment?: WbPayment;
  discount?: { code: string; amount: Money; message: string };
  trip_details?: {
    mileage_included?: number | null;
    minimum_days?: number | null;
    instant_book?: boolean;
    check_in_time?: { value: string; display: string } | null;
    check_out_time?: { value: string; display: string } | null;
  };
}

export interface WbBooking {
  id: number;
  status: string;
  listing: { id: number; name: string } | null;
  renter: { id: number; first_name: string; last_name: string } | null;
  start_date?: string;
  end_date?: string;
  dates?: { start_date: string; end_date: string };
  totals?: WbTotals;
  payment?: WbPayment;
  /** Only on a single-booking read, not in the list. */
  line_items?: WbLineItem[];
  created_at?: string;
  updated_at?: string;
}

export interface WbInsuranceOption {
  id: string;
  name: string;
  tier: number;
  is_default: boolean;
  description: string;
  disclaimer: string;
  price_per_day: Money;
  deductible: Money;
  features: { category: string; items: { name: string; type: string }[] }[];
}

export interface WbAddon {
  id: number;
  name: string;
  description: string;
  pricing_type: 'fixed' | 'percent_of_rental';
  price: Money;
  percent: number;
  daily: boolean;
  max_quantity: number;
}

export interface WbListing {
  id: number;
  instant_book: boolean | null;
  rating: number | null;
  reviews_count: number | null;
  security_deposit: Money | null;
  prices?: { day?: Money; week?: Money; month?: Money };
  location?: { id: number | null; name: string; city: string; state: string };
  delivery?: { available: boolean; unit: string; included: number; included_period: string; tiers: { up_to: number | null; per_unit: Money; minimum_fee: Money }[] };
}

export interface WbLocation {
  id: number;
  name: string;
  address: { city: string; state: string };
  /** Times come as { value: "07:00", display: "7:00 AM" }; null when the dealer set none for that day. */
  hours?: { pickup?: Record<string, { closed: boolean; open: { value: string; display: string } | string | null; close: { value: string; display: string } | string | null }> };
}

export interface WbDelivery {
  address: { line_1: string; line_2?: string; city: string; state: string; zip: string; country?: string };
  comment?: string;
}

export interface WbPaymentEntry {
  id: number;
  scheduled: boolean;
  type: string;
  status: string;
  amount: Money;
  refunded?: Money;
  original_payment_id?: number | null;
  description?: string;
  due_date?: string | null;
  charged_at?: string | null;
  created_at?: string;
  method?: { kind?: string; brand?: string; last_four?: string } | null;
}

export interface WbPayoutEntry {
  id: number;
  status: string;
  amount: Money;
  expected_deposit_date?: string | null;
  deposited_at?: string | null;
  created_at?: string;
}

export interface WbDepositRow {
  booking: { id: number; status: string };
  amount: Money;
  claimed_amount: Money;
  status: string;
  outstanding: boolean;
  overdue: boolean;
  days_since_trip_end: number | null;
  days_held: number;
  max_hold_days: number;
  over_max_hold: boolean;
}

export interface WbCalendarBlock {
  id: number;
  from?: string;
  to?: string;
  start_date?: string;
  end_date?: string;
  reason?: string;
}

export interface WbPricingRule {
  id: string | number;
  kind: 'price' | 'min_stay';
  dates?: { from?: string; to?: string } | null;
  days_of_week?: string[] | null;
  price?: { mode?: 'set' | 'amount' | 'percent'; amount?: number | { value?: number }; percent?: number } | null;
  min_nights?: number | null;
  active?: boolean;
  description?: string | null;
}

export interface WbPricingRuleInput {
  listing_id: number;
  kind: 'price' | 'min_stay';
  dates?: { from: string; to: string };
  days_of_week?: string[];
  price?: { mode: 'set' | 'percent'; amount?: number; percent?: number };
  min_nights?: number;
  description?: string;
}

export interface WbFleetVehicle {
  id: number;
  name: string;
  status: string;
  days_unpublished?: number;
  location?: { id: number; name: string } | null;
}

export interface WbBookingReportRow {
  id: number;
  renter?: { email?: string };
  dates?: { start_date?: string; end_date?: string; start_time?: { value?: string }; end_time?: { value?: string } };
  usage?: { mileage_out?: number; mileage_in?: number; mileage_used?: number };
}

export interface WbTransaction {
  id: number;
  category: string;
  type: string;
  display_type: string;
  status: string;
  amount: Money;
  refunded?: Money;
  fees?: Record<string, Money>;
  method?: { kind?: string; brand?: string } | null;
  dates?: { created?: string; charged?: string | null; expected_deposit_date?: string | null; deposited_at?: string | null };
  booking?: { id: number } | null;
}

export interface WbCustomer {
  id: number;
  managed_by: 'dealer' | 'marketplace';
  email: string;
}

export class WheelbaseApiError extends ExternalServiceError {
  constructor(
    public readonly status: number,
    public readonly upstreamMessage: string,
  ) {
    super(`Wheelbase API ${status}: ${upstreamMessage}`);
  }
}

const TIMEOUT_MS = 15_000;
const MAX_RETRIES = 2;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const TOKEN_KEY = 'wheelbase:api-token';
const MINT_LOCK = 'wheelbase:api-token:mint';
const TOKEN_TTL_S = 12 * 3600;

let token = '';
let minting: Promise<string> | null = null;

const canMint = () => !!(config.wheelbase.clientId && config.wheelbase.clientSecret);

export const wheelbaseApiConfigured = (): boolean => canMint() || !!config.wheelbase.accessToken;

// Each mint rotates the credential's token, so every process shares one token in KV and only one mints at a time.
async function mint(stale: string): Promise<string> {
  minting ??= (async () => {
    try {
      const shared = await kv().get(TOKEN_KEY).catch(() => null);
      if (shared && shared !== stale) return (token = shared);
      if (!(await kv().acquire(MINT_LOCK, 20).catch(() => true))) {
        for (let i = 0; i < 20; i++) {
          await sleep(500);
          const t = await kv().get(TOKEN_KEY).catch(() => null);
          if (t && t !== stale) return (token = t);
        }
      }
      const res = await fetch(`${config.wheelbase.apiUrl}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: config.wheelbase.clientId, client_secret: config.wheelbase.clientSecret }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
      if (!res.ok || !body?.access_token) throw new WheelbaseApiError(res.status, 'Could not get a Wheelbase API token');
      token = body.access_token;
      const ttl = body.expires_in && body.expires_in > 120 ? Math.min(body.expires_in - 60, TOKEN_TTL_S) : TOKEN_TTL_S;
      await kv().set(TOKEN_KEY, token, ttl).catch(() => undefined);
      await kv().del(MINT_LOCK).catch(() => undefined);
      logger.info('wheelbase api token renewed');
      return token;
    } finally {
      minting = null;
    }
  })();
  return minting;
}

async function currentToken(): Promise<string> {
  if (token) return token;
  if (canMint()) {
    const shared = await kv().get(TOKEN_KEY).catch(() => null);
    return shared ? (token = shared) : mint('');
  }
  if (config.wheelbase.accessToken) return (token = config.wheelbase.accessToken);
  throw new ExternalServiceError('Wheelbase API is not set up');
}


interface CallOptions {
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  idempotencyKey?: string;
}

async function call<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, opts: CallOptions = {}): Promise<T> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== '') q.set(k, String(v));
  const url = `${config.wheelbase.apiUrl}${path}${q.size ? `?${q}` : ''}`;
  // Only reads and keyed writes are safe to send twice.
  const retryable = method === 'GET' || !!opts.idempotencyKey;
  let renewed = false;

  for (let attempt = 0; ; attempt++) {
    const bearer = await currentToken();
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${bearer}`,
          Accept: 'application/json',
          ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}),
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      if (retryable && attempt < MAX_RETRIES) {
        await sleep(400 * 2 ** attempt + Math.random() * 200);
        continue;
      }
      throw new ExternalServiceError(`Wheelbase API unreachable: ${(err as Error).message}`);
    }

    if (res.status === 401 && !renewed && canMint()) {
      renewed = true;
      token = '';
      await mint(bearer);
      continue;
    }
    if ((res.status === 429 || res.status >= 500) && retryable && attempt < MAX_RETRIES) {
      const wait = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(wait) && wait > 0 ? Math.min(wait, 10) * 1000 : 500 * 2 ** attempt + Math.random() * 250);
      continue;
    }
    const body = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) {
      const msg = (body as { error?: { message?: string } } | null)?.error?.message ?? res.statusText;
      throw new WheelbaseApiError(res.status, String(msg).slice(0, 300));
    }
    return body as T;
  }
}


export interface WbDriver {
  id: number;
  first_name: string;
  last_name: string;
  is_renter: boolean;
  verified: boolean;
  verification_status: string;
  age_verified: boolean;
}

const PAGE_SIZE = 150;

export const wheelbaseApi = {
  /** Bookings on the dealer's cars, newest first, optionally only those starting on or after a day; capped at `maxPages`. */
  async listBookings(opts: { startFrom?: string; maxPages?: number } = {}): Promise<WbBooking[]> {
    const out: WbBooking[] = [];
    for (let page = 1; page <= (opts.maxPages ?? 20); page++) {
      const r = await call<{ data: WbBooking[] }>('GET', '/v1/bookings', { query: { page, page_size: PAGE_SIZE, start_date_from: opts.startFrom } });
      out.push(...r.data);
      if (r.data.length < PAGE_SIZE) break;
    }
    return out;
  },
  getBooking: (id: number) => call<WbBooking>('GET', `/v1/bookings/${id}`),
  payments: (id: number) => call<{ payments: WbPaymentEntry[]; payouts?: WbPayoutEntry[] }>('GET', `/v1/bookings/${id}/payments`),
  availability: (listingId: number, from: string, to: string) =>
    call<{ unavailable: { start_date: string; end_date: string }[] }>('GET', `/v1/listings/${listingId}/availability`, { query: { from, to } }),
  insuranceOptions: async (listingId: number) => (await call<{ data: WbInsuranceOption[] }>('GET', `/v1/listings/${listingId}/insurance-options`)).data,
  addons: async (listingId: number) => (await call<{ data: WbAddon[] }>('GET', `/v1/listings/${listingId}/addons`)).data,
  listing: (listingId: number) => call<WbListing>('GET', `/v1/listings/${listingId}`),
  /** Wheelbase accepts only name, description, nightly price (cents) and instant book here; anything else is dropped. */
  updateListing: (listingId: number, body: { name?: string; description?: string; price_per_day?: number }) => call<unknown>('PATCH', `/v1/listings/${listingId}`, { body }),
  locations: async () => (await call<{ data: WbLocation[] }>('GET', '/v1/locations')).data,
  documents: (bookingId: number) => call<{ generated: { type: string; url: string }[] }>('GET', `/v1/bookings/${bookingId}/documents`),
  quote: (body: { listing_id: number; start_date: string; end_date: string; insurance_option_id?: string; addons?: { id: number; quantity: number }[]; discount_code?: string; delivery?: WbDelivery }) =>
    call<WbQuote>('POST', '/v1/quotes', { body }),
  upsertCustomer: (body: { first_name: string; last_name: string; email: string; phone?: string; birthdate?: string }) => call<WbCustomer>('POST', '/v1/customers', { body }),
  createBooking: (
    body: { listing_id: number; start_date: string; end_date: string; customer_id: number; insurance_option_id?: string; addons?: { id: number; quantity: number }[]; discount_code?: string; delivery?: WbDelivery },
    idempotencyKey: string,
  ) => call<WbBooking>('POST', '/v1/bookings', { body, idempotencyKey }),
  checkoutLink: (bookingId: number, type: 'booking' | 'payment') => call<{ type: string; url: string; expires_at: string }>('POST', `/v1/bookings/${bookingId}/links`, { body: { type } }),
  /** Every security deposit on the dealer's bookings; needs the Reports permission. Capped so a huge account cannot run away. */
  async securityDeposits(maxPages = 20): Promise<WbDepositRow[]> {
    const out: WbDepositRow[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const r = await call<{ data: WbDepositRow[] }>('GET', '/v1/reports/security-deposits', { query: { page, page_size: 100 } });
      out.push(...r.data);
      if (r.data.length < 100) break;
    }
    return out;
  },
  calendarBlocks: async (listingId: number) => (await call<{ data: WbCalendarBlock[] }>('GET', `/v1/listings/${listingId}/blocks`)).data,
  createCalendarBlock: (listingId: number, from: string, to: string, reason: string) => call<WbCalendarBlock>('POST', `/v1/listings/${listingId}/blocks`, { body: { start_date: from, end_date: to, reason } }),
  deleteCalendarBlock: (listingId: number, blockId: number) => call<unknown>('DELETE', `/v1/listings/${listingId}/blocks/${blockId}`),
  pricingRules: async (listingId: number) => (await call<{ data: WbPricingRule[] }>('GET', `/v1/listings/${listingId}/pricing-rules`, { query: { page_size: 100 } })).data,
  createPricingRule: ({ listing_id, ...body }: WbPricingRuleInput) => call<WbPricingRule>('POST', `/v1/listings/${listing_id}/pricing-rules`, { body }),
  deletePricingRule: (listingId: number, ruleId: string) => call<unknown>('DELETE', `/v1/listings/${listingId}/pricing-rules/${encodeURIComponent(ruleId)}`),
  /** Every car in the dealer's fleet, unpublished ones included; search only sees published listings. */
  async vehiclesReport(maxPages = 5): Promise<WbFleetVehicle[]> {
    const out: WbFleetVehicle[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const r = await call<{ data: WbFleetVehicle[] }>('GET', '/v1/reports/vehicles', { query: { page, page_size: 200 } });
      out.push(...r.data);
      if (r.data.length < 200) break;
    }
    return out;
  },
  /** Booking report rows for trips starting on or after a day: times, mileage and the renter's email. Needs Reports. */
  async bookingReport(tripStartFrom: string, maxPages = 30): Promise<WbBookingReportRow[]> {
    const out: WbBookingReportRow[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const r = await call<{ data: WbBookingReportRow[] }>('GET', '/v1/reports/bookings', { query: { trip_start_from: tripStartFrom, page, page_size: 100 } });
      out.push(...r.data);
      if (r.data.length < 100) break;
    }
    return out;
  },
  /** The account's money ledger for a date window; needs Reports. Capped so one month can never run away. */
  async transactions(from: string, to: string, maxPages = 10): Promise<WbTransaction[]> {
    const out: WbTransaction[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const r = await call<{ data: WbTransaction[] }>('GET', '/v1/reports/transactions', { query: { created_from: from, created_to: to, page, page_size: 100 } });
      out.push(...r.data);
      if (r.data.length < 100) break;
    }
    return out;
  },
  drivers: async (bookingId: number) => (await call<{ data: WbDriver[] }>('GET', `/v1/bookings/${bookingId}/drivers`)).data,
  updateDates: (bookingId: number, body: { start_date?: string; end_date?: string }) => call<WbBooking>('PATCH', `/v1/bookings/${bookingId}`, { body }),
  transition: (bookingId: number, action: 'approve' | 'decline' | 'cancel', body: { reason?: string; notify?: boolean }) =>
    call<WbBooking>('POST', `/v1/bookings/${bookingId}/${action}`, { body }),
};
