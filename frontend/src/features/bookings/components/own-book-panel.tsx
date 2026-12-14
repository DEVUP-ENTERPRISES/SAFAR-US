'use client';

import { PromoApplied } from '@/features/promo/promo-applied';
import { reviewsApi } from '@/features/reviews/api';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api/types';
import { cn } from '@/lib/utils/cn';
import { formatClock, formatMoney, kmToMiles, perKmToPerMile } from '@/lib/utils/format';
import { useAuthStore } from '@/features/auth/store';
import { usePlatformConfig, describeCancellation, leadMinutes } from '@/features/platform/config';
import { DisclosureNote } from '@/features/legal/disclosure-note';
import { DailyPrice, MemberBanner, ProBadge } from '@/features/subscriptions/member-ui';
import { useMembership } from '@/features/subscriptions/hooks';
import { walletApi } from '@/features/wallet/api';
import { AddCard } from '@/features/payments/add-card';
import { PayNow } from '@/features/payments/pay-now';
import { confirmCardPayment } from '@/features/payments/confirm-payment';
import { WatchDatesButton } from '@/features/favorites/watch-dates-button';
import { TripDatesField } from '@/features/vehicles/components/trip-dates-field';
import type { Vehicle } from '@/features/vehicles/types';
import { useQuote, useCreateBooking } from '../hooks';
import { BookingHelp } from '@/features/contact/booking-help';
import { saveDraft, takeDraft } from '../booking-draft';
import { addDaysLocal, bookingInput, canQuote as canQuoteChoices, discountNudge, freeCancellationUntil, tripDays, tripLengthIssue, type BookingChoices } from '../booking-selection';
import { tripTime, wallDate, zoneForState } from '@/lib/utils/us-time';
import { HOLIDAY_SALE, holidaySaleOn, holidaySaleTimeLeft } from '@/features/promo/holiday-sale';
import { MarketCompare } from '@/features/promo/market-compare';
import { tripSavingHeadline } from '@/features/promo/market-price';
import { bookingApi } from '../api';
import { NEW_INSURANCE_CHOICE, insuranceIssue, insuranceRequest, type InsuranceChoice } from '../insurance-choice';
import { InsuranceChoiceCard } from './insurance-choice-card';

const LANDING_TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

type DeliveryMode = BookingChoices['deliveryMode'];

/** CatoDrive checkout for cars not on Wheelbase: card payment, and CatoDrive Insurance or the guest's own card. */
export function OwnBookPanel({ v, dates, onDatesChange }: {
  v: Vehicle;
  dates: { start: string; end: string };
  onDatesChange: (d: { start: string; end: string }) => void;
}) {
  const id = v._id;
  const router = useRouter();
  const toast = useToast();
  const status = useAuthStore((s) => s.status);
  const platformCfg = usePlatformConfig();
  const membership = useMembership();
  const quote = useQuote();
  const createBooking = useCreateBooking();

  const [start, setStart] = useState(dates.start ? `${dates.start}T10:00` : '');
  const [end, setEnd] = useState(dates.end ? `${dates.end}T10:00` : '');
  const [addOnCodes, setAddOnCodes] = useState<string[]>([]);
  const [payWithWallet, setPayWithWallet] = useState(false);
  const [payOther, setPayOther] = useState(false);
  const [checkout, setCheckout] = useState<{ bookingId: string; clientSecret: string } | null>(null);
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [ownInsurance, setOwnInsurance] = useState(false);
  const [insurance, setInsurance] = useState<InsuranceChoice>(NEW_INSURANCE_CHOICE);
  const plans = useQuery({ queryKey: ['protection-plans', id], queryFn: () => bookingApi.protectionPlans(id), staleTime: 5 * 60_000 });
  const cdPlan = plans.data?.find((p) => p.code === 'catodrive');
  const insReq = cdPlan ? insuranceRequest(insurance) : null;
  const insIssue = cdPlan ? insuranceIssue(insurance, end.slice(0, 10)) : null;
  const insuranceOk = cdPlan ? !insIssue : ownInsurance;
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>('');
  const [deliveryLocationId, setDeliveryLocationId] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [returnAddress, setReturnAddress] = useState('');
  const [returnElsewhere, setReturnElsewhere] = useState(false);
  const [flightNumber, setFlightNumber] = useState('');
  const [terminal, setTerminal] = useState('');
  const [arrivesAt, setArrivesAt] = useState('');
  const [couponCode, setCouponCode] = useState(() => (holidaySaleOn(v._id) ? HOLIDAY_SALE.code : ''));
  const [appliedCoupon, setAppliedCoupon] = useState(() => (holidaySaleOn(v._id) ? HOLIDAY_SALE.code : ''));
  const [couponError, setCouponError] = useState<string | null>(null);

  // Dates picked on the page's calendar flow in; times picked here are kept.
  useEffect(() => {
    if (dates.start && dates.start !== start.slice(0, 10)) setStart(`${dates.start}T${start.slice(11, 16) || '10:00'}`);
    if (dates.end && dates.end !== end.slice(0, 10)) setEnd(`${dates.end}T${end.slice(11, 16) || '10:00'}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dates.start, dates.end]);

  // Back from sign-in or account setup: restore what the guest had chosen.
  useEffect(() => {
    const draft = takeDraft(id);
    if (!draft) return;
    setStart(draft.start);
    setEnd(draft.end);
    setAddOnCodes(draft.addOnCodes ?? []);
    setPayWithWallet(!!draft.payWithWallet);
    setDeliveryMode((draft.deliveryMode as DeliveryMode) || '');
    setDeliveryAddress(draft.deliveryAddress ?? '');
    setFlightNumber(draft.flightNumber ?? '');
    setTerminal(draft.terminal ?? '');
    setArrivesAt(draft.arrivesAt ?? '');
    const code = draft.couponCode || (holidaySaleOn(v._id) ? HOLIDAY_SALE.code : '');
    setCouponCode(code);
    setAppliedCoupon(code);
    toast({ tone: 'success', title: 'Picked up where you left off', description: 'Your dates and options are still here - check them and book.' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const wallet = useQuery({ queryKey: ['wallet', 'balance'], queryFn: () => walletApi.balance(), enabled: status === 'authenticated' });

  const choices: BookingChoices = { start, end, addOnCodes, protectionPlan: insReq?.protectionPlan ?? 'none', payWithWallet, payOther, deliveryMode, deliveryLocationId, deliveryAddress, returnAddress: returnElsewhere ? returnAddress : '', flightNumber, terminal, arrivesAt, appliedCoupon };
  const tz = zoneForState(v.location?.state);
  const selection = () => bookingInput(id, choices, { instantBook: !!v.listing.instantBook, termsVersion: platformCfg.data?.legal?.termsVersion, ownInsuranceConfirmed: insReq ? !!insReq.ownInsuranceConfirmed : ownInsurance, ownInsurance: insReq?.ownInsurance, timeZone: tz });
  const saving = quote.data ? tripSavingHeadline(v, quote.data.days, quote.data.base.amount, quote.data.discount.amount) : null;
  const lengthIssue = tripLengthIssue(start, end, v.listing.minTripHours, v.listing.maxTripHours);
  const canQuote = canQuoteChoices(choices) && !lengthIssue;
  const draft = () => saveDraft({ vehicleId: id, start, end, addOnCodes, protectionPlan: 'none', payWithWallet, deliveryMode, deliveryAddress, flightNumber, terminal, arrivesAt, couponCode: appliedCoupon });

  // The price recalculates by itself whenever anything that changes it changes.
  const quoteKey = JSON.stringify([start, end, insReq?.protectionPlan, appliedCoupon, addOnCodes, deliveryMode, deliveryLocationId, deliveryAddress.trim(), returnElsewhere ? returnAddress.trim() : '', flightNumber.trim(), terminal, arrivesAt]);
  useEffect(() => {
    if (!canQuote) return;
    const t = setTimeout(() => {
      quote.mutate(selection(), {
        onError: (err) => {
          // A promo that cannot be used must not hide the price: drop it, say why, and price without it.
          if (appliedCoupon && err instanceof ApiError && err.details?.some((d) => d.field === 'couponCode')) {
            // The sale code added for the guest is dropped quietly; only a code they typed gets an error.
            if (appliedCoupon !== HOLIDAY_SALE.code) setCouponError(err.message);
            else setCouponCode('');
            setAppliedCoupon('');
          }
        },
      });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey, canQuote]);

  const proceed = async () => {
    let b;
    try {
      b = await createBooking.mutateAsync(selection());
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PROFILE_INCOMPLETE') {
        draft();
        createBooking.reset();
        router.push(`/account/setup?next=${encodeURIComponent(`/vehicles/${id}`)}`);
      }
      if (err instanceof ApiError && err.code === 'IDENTITY_REQUIRED') {
        draft();
        createBooking.reset();
        toast({ tone: 'info', title: 'Verify your ID to book this trip', description: err.message });
        router.push(`/account/verify-identity?next=${encodeURIComponent(`/vehicles/${id}`)}`);
      }
      return;
    }
    if (b.requiresPayment && b.clientSecret) {
      setCheckout({ bookingId: b._id, clientSecret: b.clientSecret });
      return;
    }
    if (b.requiresAction && b.clientSecret) {
      const ok = await confirmCardPayment(b.clientSecret);
      if (!ok) toast({ tone: 'error', title: 'Your bank did not approve the payment', description: 'The trip is held. Try again from your bookings, or use another card.' });
    }
    toast({ tone: 'success', title: 'Have a safe journey', description: 'All the best from CatoDrive.' });
    router.push(`/bookings?highlight=${b._id}`);
  };

  const book = async () => {
    if (status !== 'authenticated') {
      draft();
      return router.push(`/login?next=${encodeURIComponent(`/vehicles/${id}`)}`);
    }
    if (!agreedTerms || !insuranceOk) return;
    await proceed();
  };

  const toggleAddOn = (code: string) => setAddOnCodes((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  const couponSaved = appliedCoupon && !quote.isPending ? quote.data?.discountLines?.find((l: { kind: string }) => l.kind === 'coupon')?.amount : undefined;
  const applyCoupon = () => { setCouponError(null); setAppliedCoupon(couponCode.trim()); };
  const pickDates = (s2: string, e2: string) => {
    setStart(s2);
    setEnd(e2);
    if (s2 && e2) onDatesChange({ start: s2.slice(0, 10), end: e2.slice(0, 10) });
  };

  const activeDeliveryLocations = (v.listing.deliveryLocations ?? []).filter((l) => l.enabled);
  const cheapestDeliveryFee = activeDeliveryLocations.length ? Math.min(...activeDeliveryLocations.map((l) => l.fee)) : 0;
  const picked = activeDeliveryLocations.find((l) => l.id === deliveryLocationId);
  const days = tripDays(start, end);
  const cancelTerms = describeCancellation(v.listing.cancellationPolicy, platformCfg.data);
  const signedIn = status === 'authenticated';
  const reviewOwed = useQuery({ queryKey: ['review-pending'], queryFn: () => reviewsApi.pending(), enabled: signedIn, staleTime: 60_000 });

  return (
    <div className="space-y-6">
      <span className="flex items-baseline gap-1">
        <DailyPrice market={v.marketDaily} sale={holidaySaleOn(v._id)} amount={v.pricing.dailyPrice} currency={v.pricing.currency} className="text-2xl font-extrabold tracking-tight" />
        <span className="text-[15px] font-medium text-muted-foreground">/ day</span>
      </span>
      <MarketCompare v={v} variant="card" className="-mt-4 text-sm" />

      <div className="rounded-xl border border-border bg-card">
        <TripDatesField
          start={start}
          end={end}
          earliest={wallDate(Date.now() + leadMinutes(platformCfg.data, v.listing?.advanceNoticeHours ?? 0) * 60_000, tz)}
          onChange={pickDates}
        />
        <div className="p-3">
          <label className="mb-1 block text-xs font-bold uppercase tracking-wider text-muted-foreground">Pickup &amp; return</label>
          <div className="truncate text-sm font-medium">{v.location.address || v.location.city}</div>
        </div>
      </div>

      {activeDeliveryLocations.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">Delivery</p>
            {picked && picked.fee > 0 ? (
              <span className="text-xs text-muted-foreground">+{formatMoney({ amount: picked.fee, currency: v.pricing.currency })}</span>
            ) : !picked && cheapestDeliveryFee > 0 ? (
              <span className="text-xs text-muted-foreground">from {formatMoney({ amount: cheapestDeliveryFee, currency: v.pricing.currency })}</span>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => { setDeliveryLocationId(''); setDeliveryMode(''); setDeliveryAddress(''); }}
              className={cn('rounded-full border px-3 py-1 text-xs font-medium transition-colors', deliveryLocationId === '' ? 'border-primary bg-primary/10 text-primary' : 'border-border')}
            >
              Pick up myself
            </button>
            {activeDeliveryLocations.map((loc) => (
              <button
                key={loc.id}
                type="button"
                onClick={() => {
                  setDeliveryLocationId(loc.id);
                  setDeliveryMode(loc.kind === 'custom' ? 'home' : loc.kind);
                  setDeliveryAddress(loc.kind === 'custom' ? '' : loc.address || loc.name);
                }}
                className={cn('rounded-full border px-3 py-1 text-xs font-medium transition-colors', deliveryLocationId === loc.id ? 'border-primary bg-primary/10 text-primary' : 'border-border')}
              >
                {loc.name}
              </button>
            ))}
          </div>
          {picked && (
            <div className="space-y-2">
              {picked.minTripDays > 0 && !!days && days < picked.minTripDays && (
                <p className="text-xs font-medium text-destructive">{picked.name} delivery needs a trip of at least {picked.minTripDays} days.</p>
              )}
              {picked.kind === 'custom' && (
                <>
                  <p className="text-xs text-muted-foreground">We bring the car to you and pick it up after your trip. One {formatMoney({ amount: picked.fee, currency: v.pricing.currency })} fee covers both.</p>
                  <Input value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} placeholder={`Delivery address (within ${picked.radiusMiles ?? 20} miles)`} aria-label="Delivery address" />
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={!returnElsewhere} onChange={(e) => setReturnElsewhere(!e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                    Pick the car up from the same address after the trip
                  </label>
                  {returnElsewhere && (
                    <Input value={returnAddress} onChange={(e) => setReturnAddress(e.target.value)} placeholder={`Pick-up address after the trip (within ${picked.radiusMiles ?? 20} miles)`} aria-label="Pick-up address after the trip" />
                  )}
                </>
              )}
              {picked.kind === 'airport' && (
                <>
                  <DisclosureNote ids={['airport']} />
                  <div className="grid grid-cols-2 gap-2">
                    <Input value={flightNumber} onChange={(e) => setFlightNumber(e.target.value.toUpperCase())} placeholder="Flight no. (AA123)" />
                    <Input value={terminal} onChange={(e) => setTerminal(e.target.value)} placeholder="Terminal (opt.)" />
                  </div>
                  <label className="block text-xs font-medium text-muted-foreground">
                    Flight lands {start ? `on ${new Date(start).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}` : ''} at
                    <Select
                      className="mt-1"
                      value={arrivesAt ? arrivesAt.slice(11, 16) : ''}
                      onChange={(e) => setArrivesAt(e.target.value && start ? `${start.slice(0, 10)}T${e.target.value}` : '')}
                    >
                      <option value="">Choose landing time</option>
                      {LANDING_TIMES.map((t) => <option key={t} value={t}>{formatClock(t)}</option>)}
                    </Select>
                  </label>
                  <p className="text-xs text-muted-foreground">Your host meets your flight. If it’s delayed, your pickup window moves with it.</p>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {v.addOns && v.addOns.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Extras</p>
          {v.addOns.map((a) => (
            <label key={a.code} className="flex cursor-pointer items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-2">
                <input type="checkbox" checked={addOnCodes.includes(a.code)} onChange={() => toggleAddOn(a.code)} className="accent-[hsl(var(--primary))]" />
                {a.label}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {formatMoney({ amount: a.amount, currency: v.pricing.currency })}{a.priceType === 'per_day' ? '/day' : ''}
              </span>
            </label>
          ))}
        </div>
      )}

      <div className="space-y-1.5">
        <label className="text-xs font-semibold text-muted-foreground">Promo code</label>
        <div className="flex gap-2">
          <Input value={couponCode} onChange={(e) => setCouponCode(e.target.value.toUpperCase())} placeholder="Optional" className="h-10" />
          <Button variant="outline" className="shrink-0" type="button" disabled={!couponCode.trim() || couponCode.trim() === appliedCoupon} loading={quote.isPending && !!appliedCoupon} onClick={applyCoupon}>
            {appliedCoupon && couponCode.trim() === appliedCoupon ? 'Applied' : 'Apply'}
          </Button>
        </div>
        {couponError && <p role="alert" className="text-xs text-destructive">{couponError}</p>}
      </div>

      {couponSaved && quote.data && (
        <PromoApplied
          code={appliedCoupon}
          saved={couponSaved}
          before={{ amount: quote.data.total.amount + couponSaved.amount, currency: quote.data.total.currency }}
          after={quote.data.total}
          label={appliedCoupon === HOLIDAY_SALE.code ? HOLIDAY_SALE.name : undefined}
        />
      )}

      <MemberBanner />

      {!canQuote && (
        <p className="rounded-lg border border-dashed border-border p-3 text-center text-sm text-muted-foreground">
          {start && end ? 'Add the delivery details to see your total.' : 'Pick your dates to see the total.'}
        </p>
      )}
      {canQuote && quote.isPending && !quote.data && (
        <div className="space-y-2 rounded-lg border border-border p-3" aria-busy="true">
          {[0, 1, 2].map((i) => <div key={i} className="h-4 animate-pulse rounded bg-muted" />)}
        </div>
      )}
      {lengthIssue && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 p-3 text-sm" role="status">
          <span>{lengthIssue.message}</span>
          <Button size="sm" variant="outline" type="button" onClick={() => setEnd(lengthIssue.fixEnd)}>{lengthIssue.fixLabel}</Button>
        </div>
      )}
      {canQuote && quote.isError && !couponError && (
        <p role="alert" className="text-sm text-destructive">{quote.error instanceof ApiError ? quote.error.message : 'We could not price this trip. Please try again.'}</p>
      )}
      {quote.isError && quote.error instanceof ApiError && quote.error.code === 'NOT_AVAILABLE' && start && end && (
        <WatchDatesButton vehicleId={id} start={start} end={end} signedIn={signedIn} />
      )}
      {quote.data && canQuote && (
        <div className={cn('space-y-1.5 rounded-lg border border-border p-3 text-sm transition-opacity', quote.isPending && 'opacity-60')} aria-live="polite">
          {saving && (
            <div className="relative -mx-3 -mt-3 mb-3 overflow-hidden rounded-t-lg border-b border-success/30 bg-gradient-to-r from-success/20 via-success/10 to-transparent px-3 py-3">
              <p className="flex items-baseline gap-2">
                <span className="font-display text-xl font-extrabold text-success tabular-nums">You save {formatMoney({ amount: saving.amount, currency: quote.data.total.currency })}</span>
                <span className="rounded-full bg-success px-2 py-0.5 text-xs font-bold text-success-foreground tabular-nums">
                  {saving.pct}% {saving.vsMarket ? 'below Dallas' : 'off'}
                </span>
              </p>
              {saving.vsMarket ? (
                <p className="mt-0.5 text-xs font-semibold text-success">vs renting a similar car at the Dallas-area price for {quote.data.days} {quote.data.days === 1 ? 'day' : 'days'}</p>
              ) : appliedCoupon === HOLIDAY_SALE.code && holidaySaleOn(v._id) ? (
                <p className="mt-0.5 text-xs font-semibold text-destructive">🎄 Christmas price · {holidaySaleTimeLeft()}</p>
              ) : (
                <p className="mt-0.5 text-xs text-muted-foreground">Already taken off your total below.</p>
              )}
            </div>
          )}
          <Row label={`${quote.data.days} ${quote.data.days === 1 ? 'day' : 'days'}`} value={formatMoney(quote.data.base)} />
          {quote.data.delivery?.amount > 0 && <Row label="Delivery" value={formatMoney(quote.data.delivery)} />}
          {quote.data.selectedAddOns?.map((a) => <Row key={a.code} label={a.label} value={formatMoney(a.amount)} />)}
          {quote.data.protection?.amount > 0 && <Row label="CatoDrive Insurance" value={formatMoney(quote.data.protection)} />}
          {quote.data.serviceFee?.amount > 0 && <Row label="Platform fee" value={formatMoney(quote.data.serviceFee)} />}
          {quote.data.serviceFee?.amount === 0 && membership.benefits?.waiveServiceFee && <Row label="Platform fee" value="Waived · PRO" />}
          {(quote.data.discountLines?.length ? quote.data.discountLines : quote.data.discount.amount > 0 ? [{ kind: 'trip', label: 'Discount', amount: quote.data.discount }] : []).map((d: { kind: string; label: string; bps?: number; amount: { amount: number; currency: string } }) => (
            <div key={d.kind + d.label} className="flex justify-between font-medium text-success">
              <span>{d.kind === 'coupon' && appliedCoupon === HOLIDAY_SALE.code ? `🎄 ${HOLIDAY_SALE.name}` : d.label}{d.bps ? ` (${Math.round(d.bps / 100)}%)` : ''}</span>
              <span className="tabular-nums">−{formatMoney(d.amount)}</span>
            </div>
          ))}
          {quote.data.tax?.amount > 0 && <Row label="Taxes" value={formatMoney(quote.data.tax)} />}
          {quote.data.taxLines?.map((t) => <Row key={t.ruleId} label={t.label} value={formatMoney({ amount: t.amount, currency: quote.data.total.currency })} />)}
          <div className="mt-2 flex items-baseline justify-between border-t border-border pt-2 tabular-nums">
            <span className="font-semibold">Total</span><span className="font-display text-xl font-extrabold">{formatMoney(quote.data.total)}</span>
          </div>
          {(() => {
            const n = discountNudge(quote.data.days, v.pricing.weeklyDiscountBps, v.pricing.monthlyDiscountBps);
            if (!n || !end) return null;
            return (
              <button type="button" onClick={() => setEnd(addDaysLocal(end, n.addDays))} className="mt-2 flex w-full items-center justify-between gap-2 rounded-lg border border-dashed border-success/50 bg-success/5 px-3 py-2 text-left text-sm transition-colors hover:bg-success/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span>Add {n.addDays} more day{n.addDays === 1 ? '' : 's'} and get <span className="font-bold text-success">{n.pct}% off</span> the whole trip ({n.kind} rate)</span>
                <span className="shrink-0 font-semibold text-success">Add →</span>
              </button>
            );
          })()}
          <div className="space-y-1 pt-1 text-xs text-muted-foreground">
            {v.mileageLimit?.perDayKm ? (
              <p>
                {kmToMiles(v.mileageLimit.perDayKm * quote.data.days).toLocaleString()} miles included
                {v.mileageLimit.overageFeePerKm ? ` · ${formatMoney({ amount: perKmToPerMile(v.mileageLimit.overageFeePerKm), currency: v.pricing.currency })}/mile after` : ''}
              </p>
            ) : null}
            {(() => {
              const rule = platformCfg.data?.cancellation?.[v.listing.cancellationPolicy];
              if (!rule || !start) return null;
              const deadline = freeCancellationUntil(start, rule.fullBeforeHours, tz);
              return deadline ? (
                <p className="font-medium text-success">
                  Free cancellation until {tripTime(deadline, tz)}
                </p>
              ) : null;
            })()}
          </div>
          {quote.data.memberSavings && quote.data.memberSavings.amount > 0 && (
            <p className="mt-2 flex items-center gap-1.5 rounded-lg bg-warning/15 px-2.5 py-1.5 text-label font-semibold text-warning">
              <ProBadge /> You save {formatMoney(quote.data.memberSavings)} on this trip
            </p>
          )}
          {quote.data.memberOffer && (
            <Link href="/membership" className="mt-3 flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm transition-colors hover:border-primary/60">
              <Sparkles className="h-4 w-4 shrink-0 text-primary" />
              <span className="min-w-0">
                Save <span className="font-semibold">{formatMoney(quote.data.memberOffer.savings)}</span> on this trip with {quote.data.memberOffer.planName}
                <span className="block text-xs text-muted-foreground">${(quote.data.memberOffer.monthlyCents / 100).toFixed(0)}/month, cancel any time</span>
              </span>
            </Link>
          )}
        </div>
      )}

      {quote.data && v.listing.instantBook && signedIn && (wallet.data?.balance ?? 0) > 0 && (() => {
        const bal = wallet.data!.balance;
        const applied = Math.min(bal, quote.data.total.amount);
        const remaining = quote.data.total.amount - (payWithWallet ? applied : 0);
        return (
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-muted/40 p-3 text-sm">
            <input type="checkbox" checked={payWithWallet} onChange={(e) => setPayWithWallet(e.target.checked)} className="mt-0.5 accent-[hsl(var(--primary))]" />
            <span className="flex-1">
              <span className="font-medium">Pay with CatoDrive Wallet</span>
              <span className="ms-1 text-muted-foreground">({formatMoney({ amount: bal, currency: quote.data.total.currency })} available)</span>
              {payWithWallet && (
                <span className="mt-1 block text-xs text-muted-foreground">
                  {formatMoney({ amount: applied, currency: quote.data.total.currency })} from wallet
                  {remaining > 0 && <> · {formatMoney({ amount: remaining, currency: quote.data.total.currency })} on card</>}
                </span>
              )}
            </span>
          </label>
        );
      })()}
      {platformCfg.data?.checkout?.otherMethodsEnabled && v.listing.instantBook && signedIn && (
        <div className="grid grid-cols-2 gap-2 text-sm" role="radiogroup" aria-label="How to pay">
          {[
            { other: false, title: 'Saved card', sub: 'One tap' },
            { other: true, title: 'Other ways', sub: 'Apple Pay, Google Pay, Klarna, Cash App…' },
          ].map((o) => (
            <button key={o.title} type="button" role="radio" aria-checked={payOther === o.other} onClick={() => setPayOther(o.other)}
              className={cn('rounded-xl border p-3 text-start transition-colors', payOther === o.other ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40')}>
              <span className="block font-semibold">{o.title}</span>
              <span className="block text-xs text-muted-foreground">{o.sub}</span>
            </button>
          ))}
        </div>
      )}
      {checkout && (
        <div className="space-y-2 rounded-xl border border-primary/30 p-3">
          <p className="text-sm font-semibold">Pay to confirm your trip</p>
          <PayNow clientSecret={checkout.clientSecret} returnPath={`/bookings/${checkout.bookingId}?paid=1`} onPaid={() => router.push(`/bookings?highlight=${checkout.bookingId}`)} />
        </div>
      )}
      {createBooking.isError && (
        createBooking.error instanceof ApiError && (createBooking.error.code === 'PAYMENT_METHOD_REQUIRED' || createBooking.error.code === 'CARD_DECLINED') ? (
          <div className="space-y-3 rounded-xl border border-border p-3">
            <p className={cn('text-sm font-medium', createBooking.error.code === 'CARD_DECLINED' && 'text-destructive')}>{createBooking.error.message}</p>
            {createBooking.error.code === 'CARD_DECLINED' && <p className="text-xs text-muted-foreground">Use another card:</p>}
            <AddCard onSaved={() => { createBooking.reset(); void book(); }} />
          </div>
        ) : (
          <p role="alert" className="text-sm text-destructive">{createBooking.error instanceof ApiError ? createBooking.error.message : 'We could not book this trip. Please try again.'}</p>
        )
      )}

      {cdPlan && canQuote && (
        <InsuranceChoiceCard plan={cdPlan} days={quote.data?.days ?? tripDays(start, end) ?? 1} value={insurance} onChange={setInsurance} issue={insIssue} />
      )}
      {signedIn && (
        <div className="space-y-2">
          {!cdPlan && (<>
          <div className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
            <p>
              <span className="font-semibold">Bring your own car insurance.</span>{' '}
              <span className="text-muted-foreground">This trip does not include a protection plan. Your own auto insurance must cover you while you drive this car.</span>
            </p>
          </div>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
            <input type="checkbox" checked={ownInsurance} onChange={(e) => setOwnInsurance(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[hsl(var(--primary))]" />
            <span>I confirm I have my own valid car insurance that covers me on this trip.</span>
          </label>
          </>)}
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
            <input type="checkbox" checked={agreedTerms} onChange={(e) => setAgreedTerms(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[hsl(var(--primary))]" />
            <span>
              I have read, understood and agree with the{' '}
              <a href={platformCfg.data?.legal?.privacyUrl || '/privacy'} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline underline-offset-2">privacy policy</a>{' '}
              and all other{' '}
              <a href={platformCfg.data?.legal?.termsUrl || '/terms'} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline underline-offset-2">terms and conditions</a>{' '}
              of CatoDrive Inc. I also agree to receive communication via email, phone, etc. as and when required during the rental period or till any billing/incident issues are resolved.
            </span>
          </label>
        </div>
      )}

      {reviewOwed.data && (
        <div className="flex flex-col gap-2 rounded-lg border border-warning bg-warning/10 p-3 text-sm" role="alert">
          <p className="font-semibold">Rate your last trip to book again</p>
          <p className="text-muted-foreground">Trip {reviewOwed.data.code} is waiting for your rating. It takes a few seconds.</p>
          <Button size="sm" variant="outline" className="self-start" onClick={() => router.push(`/bookings/${reviewOwed.data!.bookingId}#review`)}>Rate your trip</Button>
        </div>
      )}

      <Button
        className="w-full rounded-xl py-6 text-base font-bold"
        size="lg"
        disabled={!quote.data || !canQuote || quote.isPending || !!reviewOwed.data || (signedIn && (!agreedTerms || !insuranceOk))}
        loading={createBooking.isPending}
        onClick={book}
      >
        {!signedIn ? 'Sign in to book' : v.listing.instantBook ? 'Book and pay now' : 'Request to book'}
      </Button>
      <p className="text-center text-sm font-medium text-muted-foreground">
        {v.listing.instantBook ? 'Instant book: you pay the full amount now and your trip is confirmed right away.' : 'You won’t be charged until the host accepts.'}
      </p>
      <BookingHelp vehicleId={id} start={start} end={end} problem={createBooking.error instanceof ApiError ? createBooking.error.message : quote.error instanceof ApiError ? quote.error.message : undefined} />
      <p className="text-center text-xs text-muted-foreground">
        {v.listing.depositRequired === false
          ? 'No security deposit on this car.'
          : v.listing.depositAmountCents
            ? `A refundable ${formatMoney({ amount: v.listing.depositAmountCents, currency: v.pricing.currency })} security deposit is held on your card at pickup and released after the trip.`
            : 'A refundable security deposit is held on your card at pickup and released after the trip.'}
      </p>
      {v.insurance?.minRenterAge ? (
        <p className="text-center text-xs text-muted-foreground">Drivers must be {v.insurance.minRenterAge} or older.</p>
      ) : null}

      <div className="mt-4 border-t border-border pt-4">
        <p className="text-sm font-medium">{cancelTerms.title} cancellation</p>
        <p className="mt-0.5 text-label text-muted-foreground">{cancelTerms.detail || 'Refunds follow the host’s cancellation policy.'}</p>
      </div>
      <DisclosureNote ids={['pricing']} />
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-muted-foreground">
      <span>{label}</span><span className="tabular-nums text-foreground">{value}</span>
    </div>
  );
}
