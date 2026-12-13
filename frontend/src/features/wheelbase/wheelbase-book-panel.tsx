'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Lock, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api/types';
import { cn } from '@/lib/utils/cn';
import { useAuthStore } from '@/features/auth/store';
import { BookingHelp } from '@/features/contact/booking-help';
import { usePlatformConfig, leadMinutes, bookingsOpen } from '@/features/platform/config';
import { TripDatesField } from '@/features/vehicles/components/trip-dates-field';
import { accountApi } from '@/features/account/api';
import { ContactStep } from '@/features/account/booking-readiness';
import { eligibilityApi } from '@/features/account/eligibility-api';
import { WatchDatesButton } from '@/features/favorites/watch-dates-button';
import { wheelbaseApi, takenDays, priceBeforeProtection, protectionLine, type TripChoice, type WbDeliveryAddress } from './api';
import { openCheckoutTab, goToCheckout } from './checkout-tab';
import { wallDate } from '@/lib/utils/us-time';

const day = (iso: string) => (iso ? iso.slice(0, 10) : '');
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const EMPTY_ADDRESS: WbDeliveryAddress = { line_1: '', line_2: '', city: '', state: '', zip: '' };
const addressReady = (a: WbDeliveryAddress) => !!a.line_1.trim() && !!a.city.trim() && /^[A-Za-z]{2}$/.test(a.state.trim()) && /^\d{5}$/.test(a.zip.trim());


/** The car page's booking box: Wheelbase prices the trip live; the guest pays, signs and is checked on Wheelbase. */
/** The trip dates belong to the car page, so its calendar and this box always show the same trip. */
export interface TripDates { start: string; end: string }

export function WheelbaseBookPanel({ vehicleId, advanceNoticeHours, dates, onDatesChange, bare = false }: { vehicleId: string; advanceNoticeHours: number; dates: TripDates; onDatesChange: (d: TripDates) => void; bare?: boolean }) {
  const router = useRouter();
  const status = useAuthStore((s) => s.status);
  const start = DAY.test(dates.start) ? `${dates.start}T12:00` : '';
  const end = DAY.test(dates.end) ? `${dates.end}T12:00` : '';
  const [addons, setAddons] = useState<Record<number, number>>({});
  const [codeDraft, setCodeDraft] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [deliver, setDeliver] = useState(false);
  const [address, setAddress] = useState<WbDeliveryAddress>(EMPTY_ADDRESS);
  const [deliveryTo, setDeliveryTo] = useState<WbDeliveryAddress | null>(null);
  const [guest, setGuest] = useState({ firstName: '', lastName: '', phone: '' });
  const qc = useQueryClient();
  // Same query the session uses, so the account is read once.
  const me = useQuery({ queryKey: ['me'], queryFn: () => accountApi.me(), enabled: status === 'authenticated', staleTime: 60_000 });
  // The server decides whether an email code is needed (admin can switch it off), so the box asks only when it is.
  const eligibility = useQuery({ queryKey: ['eligibility'], queryFn: () => eligibilityApi.get(), enabled: status === 'authenticated', retry: false });
  const needs = {
    firstName: !!me.data && !me.data.firstName?.trim(),
    lastName: !!me.data && !me.data.lastName?.trim(),
    phone: !!me.data && !me.data.phone?.trim(),
    email: !!eligibility.data?.blockers.includes('email_unverified'),
  };
  const detailsReady = (!needs.firstName || !!guest.firstName.trim()) && (!needs.lastName || !!guest.lastName.trim()) && !needs.email;
  const platform = usePlatformConfig();
  const open = bookingsOpen(platform.data);
  const terms = platform.data?.legal;
  const earliest = wallDate(Date.now() + leadMinutes(platform.data, advanceNoticeHours) * 60_000);

  const options = useQuery({ queryKey: ['wb-options', vehicleId], queryFn: () => wheelbaseApi.options(vehicleId), staleTime: 10 * 60_000 });
  const blocked = useMemo(() => takenDays(options.data?.unavailable ?? []), [options.data]);

  const choice: TripChoice = {
    vehicleId,
    start: day(start),
    end: day(end),
    ...(Object.keys(addons).length ? { addons: Object.entries(addons).map(([id, quantity]) => ({ id: Number(id), quantity })) } : {}),
    ...(code ? { discountCode: code } : {}),
    ...(deliver && deliveryTo ? { delivery: { address: { ...deliveryTo, line_2: deliveryTo.line_2 || undefined, state: deliveryTo.state.toUpperCase() } } } : {}),
    ...(terms?.termsVersion ? { acceptedTermsVersion: terms.termsVersion } : {}),
  };
  // Protection is chosen once, at Wheelbase's checkout, so it is left out of the price here.
  const protection = protectionLine(options.data);
  const ready = DAY.test(choice.start) && DAY.test(choice.end) && choice.end > choice.start && !options.isLoading && (!deliver || !!deliveryTo);
  const taken = ready && [...blocked].some((d) => d >= choice.start && d < choice.end);
  const quote = useQuery({
    queryKey: ['wb-quote', { ...choice, acceptedTermsVersion: undefined }],
    queryFn: () => wheelbaseApi.quote(choice),
    enabled: ready,
    staleTime: 60_000,
    retry: false,
  });

  const guestPatch = Object.fromEntries(
    (['firstName', 'lastName', 'phone'] as const).filter((k) => needs[k] && guest[k].trim()).map((k) => [k, guest[k].trim()]),
  );
  const book = useMutation({
    mutationFn: (_tab: Window | null) => wheelbaseApi.book({ ...choice, ...(Object.keys(guestPatch).length ? { guest: guestPatch } : {}) }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['me'] }),
    onSuccess: (r, tab) => {
      if (r.checkoutUrl && r.bookingId) return goToCheckout(tab, r.checkoutUrl, r.bookingId, (p) => router.push(p));
      tab?.close();
      if (r.bookingId) router.push(`/bookings/${encodeURIComponent(r.bookingId)}`);
      else setSent(r.reservationId);
    },
    onError: (_e, tab) => tab?.close(),
  });

  const onBook = () => {
    if (status !== 'authenticated') {
      const back = `/vehicles/${vehicleId}?start=${choice.start}&end=${choice.end}`;
      router.push(`/login?next=${encodeURIComponent(back)}`);
      return;
    }
    book.mutate(openCheckoutTab());
  };

  const err = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
  const q = quote.data;
  const carLines = q ? q.line_items.filter((l) => l.type !== 'service' && l.amount.value > 0) : [];
  const carTax = carLines.reduce((sum, l) => sum + (l.tax_amount?.value ?? 0), 0);
  const usd = (c: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(c / 100);
  const beforeProtection = q ? priceBeforeProtection(q) : 0;
  const minDays = q?.trip_details?.minimum_days ?? 0;
  const tooShort = !!q && minDays > 1 && q.dates.duration_nights < minDays;

  if (sent) {
    return (
      <div role="status" className="space-y-3 rounded-lg border border-border bg-card p-6">
        <p className="text-xl font-semibold">Request sent</p>
        <p className="text-sm text-muted-foreground">We’ve asked for this car for your dates. You’ll get an email from Wheelbase, our booking and insurance partner, with a link to pay and sign. Your trip is in My trips.</p>
        <Button onClick={() => router.push('/bookings')}>Go to My trips</Button>
      </div>
    );
  }

  return (
    <div id="book" className={cn('scroll-mt-24 space-y-6', !bare && 'rounded-lg border border-border bg-card p-6')}>
      {options.data?.prices.day && (
        <p className="text-sm text-muted-foreground">
          <span className="text-2xl font-bold tabular-nums text-foreground">{options.data.prices.day.display}</span> / day
          {options.data.prices.week ? ` · ${options.data.prices.week.display} / week` : ''}
        </p>
      )}
      <div className="rounded-sm border border-border">
        <TripDatesField dateOnly start={start} end={end} onChange={(s, e) => onDatesChange({ start: day(s), end: day(e) })} earliest={earliest} blocked={blocked} />
      </div>
      {blocked.size > 0 && <p className="-mt-3 text-xs text-muted-foreground">Crossed-out days are already booked.</p>}

      {options.data?.delivery && (
        <section aria-labelledby="wb-delivery" className="space-y-2">
          <h3 id="wb-delivery" className="text-sm font-semibold">Pickup or delivery</h3>
          <div role="radiogroup" className="grid grid-cols-2 gap-2 text-sm">
            {([[false, 'Pick up'], [true, 'Deliver to me']] as const).map(([value, label]) => (
              <label key={label} className={cn('flex cursor-pointer items-center gap-2 rounded-sm border p-3', deliver === value ? 'border-primary bg-primary/5' : 'border-border')}>
                <input type="radio" name="wb-delivery" checked={deliver === value} onChange={() => setDeliver(value)} />
                {value ? <Truck className="h-4 w-4" /> : null}
                {label}
              </label>
            ))}
          </div>
          {deliver && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (addressReady(address)) setDeliveryTo({ ...address });
              }}
            >
              <Input aria-label="Street address" placeholder="Street address" autoComplete="address-line1" value={address.line_1} maxLength={120} onChange={(e) => setAddress((a) => ({ ...a, line_1: e.target.value }))} />
              <Input aria-label="Apartment, suite (optional)" placeholder="Apt, suite (optional)" autoComplete="address-line2" value={address.line_2} maxLength={120} onChange={(e) => setAddress((a) => ({ ...a, line_2: e.target.value }))} />
              <div className="grid grid-cols-[1fr_4.5rem_6rem] gap-2">
                <Input aria-label="City" placeholder="City" autoComplete="address-level2" value={address.city} maxLength={80} onChange={(e) => setAddress((a) => ({ ...a, city: e.target.value }))} />
                <Input aria-label="State" placeholder="TX" autoComplete="address-level1" value={address.state} maxLength={2} onChange={(e) => setAddress((a) => ({ ...a, state: e.target.value }))} />
                <Input aria-label="ZIP code" placeholder="ZIP" inputMode="numeric" autoComplete="postal-code" value={address.zip} maxLength={5} onChange={(e) => setAddress((a) => ({ ...a, zip: e.target.value.replace(/\D/g, '') }))} />
              </div>
              <Button type="submit" variant="outline" className="w-full" disabled={!addressReady(address)}>
                {deliveryTo ? 'Update delivery price' : 'Get delivery price'}
              </Button>
              <p className="text-xs text-muted-foreground">
                {options.data.delivery.tiers.map((t) => `${t.perUnit.value ? `${t.perUnit.display}/${options.data!.delivery!.unit}` : 'free'}${t.upTo ? ` up to ${t.upTo} ${options.data!.delivery!.unit}s` : ' after that'}`).join(' · ')}
              </p>
            </form>
          )}
        </section>
      )}

      {!!options.data?.addons.length && (
        <section aria-labelledby="wb-extras">
          <h3 id="wb-extras" className="mb-2 text-sm font-semibold">Extras</h3>
          <div className="space-y-2">
            {options.data.addons.map((a) => (
              <label key={a.id} className="flex cursor-pointer items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={!!addons[a.id]}
                  onChange={(e) => setAddons((prev) => {
                    const next = { ...prev };
                    if (e.target.checked) next[a.id] = 1;
                    else delete next[a.id];
                    return next;
                  })}
                />
                <span className="flex-1">
                  {a.name}
                  <span className="block text-muted-foreground">{a.percent ? `${Math.round(a.percent * 100)}% of rental` : `${a.price.display}${a.daily ? '/day' : ''}`}</span>
                </span>
              </label>
            ))}
          </div>
        </section>
      )}

      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setCode(codeDraft.trim()); }}>
        <Input aria-label="Promo code" placeholder="Promo code" value={codeDraft} onChange={(e) => setCodeDraft(e.target.value)} maxLength={40} />
        <Button type="submit" variant="outline" disabled={!codeDraft.trim()}>Apply</Button>
      </form>

      <section aria-live="polite" className="space-y-2 text-sm">
        {!ready ? (
          <p className="text-muted-foreground">
            {deliver && !deliveryTo && DAY.test(choice.start) ? 'Add the delivery address to see the price.' : 'Choose your dates to see the price.'}
          </p>
        ) : quote.isLoading ? (
          <Skeleton className="h-28 w-full" />
        ) : taken || quote.isError ? (
          <div className="space-y-2">
            <p className="text-destructive">{taken ? 'This car is booked on some of these days. Choose other dates.' : err(quote.error)}</p>
            <WatchDatesButton vehicleId={vehicleId} start={`${choice.start}T12:00:00`} end={`${choice.end}T12:00:00`} signedIn={status === 'authenticated'} />
          </div>
        ) : q ? (
          <>
            {tooShort && <p role="alert" className="rounded bg-warning/10 px-2 py-1 text-warning">This car needs a trip of at least {minDays} days for these dates. Choose a later return date.</p>}
            {carLines.map((l, i) => (
              <div key={i} className="flex justify-between gap-3">
                <span className="text-muted-foreground">{l.type === 'rental' ? `${l.quantity} day${l.quantity === 1 ? '' : 's'}` : l.name}</span>
                <span className="tabular-nums">{l.amount.display}</span>
              </div>
            ))}
            {q.totals.discount.value > 0 && (
              <div className="flex justify-between text-success"><span>Discount</span><span>−{q.totals.discount.display}</span></div>
            )}
            {carTax > 0 && (
              <div className="flex justify-between"><span className="text-muted-foreground">Tax</span><span>{usd(carTax)}</span></div>
            )}
            {q.discount?.message && <p className="text-xs text-muted-foreground">{q.discount.message}</p>}
            <div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{protection.label}</span>
                <span className="tabular-nums text-muted-foreground">{protection.value}</span>
              </div>
              {protection.poweredBy && <p className="text-xs text-muted-foreground">{protection.poweredBy}</p>}
            </div>
            <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
              <span>Total before protection</span>
              <span className="tabular-nums">{usd(beforeProtection)}</span>
            </div>
            {q.totals.security_deposit.value > 0 && (
              <p className="text-xs text-muted-foreground">Plus a refundable {q.totals.security_deposit.display} security deposit.</p>
            )}
            <p className="text-xs text-muted-foreground">You choose your protection plan on the next step, on Wheelbase’s secure checkout, where you also see the final total before you pay. Wheelbase may add required extras such as roadside assistance.</p>
            {(q.trip_details?.mileage_included || q.trip_details?.check_in_time) && (
              <p className="text-xs text-muted-foreground">
                {[q.trip_details?.mileage_included ? `${q.trip_details.mileage_included} miles included` : '', q.trip_details?.check_in_time ? `pickup ${q.trip_details.check_in_time.display}` : '', q.trip_details?.check_out_time ? `return ${q.trip_details.check_out_time.display}` : '']
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
          </>
        ) : null}
      </section>

      {terms?.termsVersion && (
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>
            I agree to the CatoDrive{' '}
            <a href={terms.termsUrl} target="_blank" rel="noreferrer" className="underline">Terms &amp; Conditions</a>.
          </span>
        </label>
      )}
      {status === 'authenticated' && (needs.firstName || needs.lastName || needs.phone || needs.email) && (
        <section aria-labelledby="wb-you" className="space-y-2 rounded-sm border border-border p-3">
          <h3 id="wb-you" className="text-sm font-semibold">Your details</h3>
          <p className="text-xs text-muted-foreground">Asked once and saved to your account. Wheelbase uses them for your rental agreement.</p>
          {(needs.firstName || needs.lastName) && (
            <div className="grid grid-cols-2 gap-2">
              {needs.firstName && <Input aria-label="First name" placeholder="First name" autoComplete="given-name" maxLength={60} value={guest.firstName} onChange={(e) => setGuest((g) => ({ ...g, firstName: e.target.value }))} />}
              {needs.lastName && <Input aria-label="Last name" placeholder="Last name" autoComplete="family-name" maxLength={60} value={guest.lastName} onChange={(e) => setGuest((g) => ({ ...g, lastName: e.target.value }))} />}
            </div>
          )}
          {needs.phone && <Input aria-label="Phone number (optional)" placeholder="Phone number (optional)" type="tel" autoComplete="tel" maxLength={20} value={guest.phone} onChange={(e) => setGuest((g) => ({ ...g, phone: e.target.value }))} />}
          {needs.email && <ContactStep channel="email" onDone={() => { void qc.invalidateQueries({ queryKey: ['me'] }); void qc.invalidateQueries({ queryKey: ['eligibility'] }); }} />}
        </section>
      )}
      {book.isError && <p role="alert" className="text-sm text-destructive">{err(book.error)}</p>}
      {!open.open && <p role="status" className="text-sm text-muted-foreground">{open.message}</p>}
      <Button className="w-full" size="lg" disabled={!open.open || !q || taken || tooShort || quote.isFetching || (!!terms?.termsVersion && !agreed) || (status === 'authenticated' && !detailsReady)} loading={book.isPending} onClick={onBook}>
        {status === 'authenticated' ? 'Book this car' : 'Sign in to book'}
      </Button>
      <BookingHelp vehicleId={vehicleId} start={start} end={end} problem={book.isError ? err(book.error) : quote.isError ? err(quote.error) : undefined} />

      <div className="space-y-2 text-xs text-muted-foreground">
        <p className="flex gap-2"><Lock className="h-3.5 w-3.5 shrink-0" />Next, on Wheelbase, our booking and insurance partner: choose your protection, pay, sign the rental agreement and confirm your driver’s license.</p>
        <p className="flex gap-2"><ShieldCheck className="h-3.5 w-3.5 shrink-0" />Every trip is insured through Wheelbase. Your trip shows in My trips.</p>
      </div>
    </div>
  );
}
