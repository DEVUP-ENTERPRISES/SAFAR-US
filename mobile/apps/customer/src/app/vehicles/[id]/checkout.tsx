import { useEffect, useMemo, useState } from 'react';
import { PromoApplied } from '@/features/promo/PromoApplied';
import { reviewsApi } from '@catodrive/core/web/features/reviews/api';
import { Pressable, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { CalendarDays, CreditCard, Plane, Sparkles } from 'lucide-react-native';
import {
  Badge, BottomSheet, Button, Card, Checkbox, Chip, Divider, ErrorState, Input, KeyValue, RadioCard, Screen, ScreenHeader, Section, Skeleton, Text, useTheme, useToast, space,
} from '@catodrive/ui';
import { RequireAuth, openInAppBrowser, webUrl } from '@catodrive/core';
import { useVehicle } from '@catodrive/core/web/features/vehicles/hooks';
import { BookingHelp } from '@/features/support/BookingHelp';
import { useCreateBooking, useQuote } from '@catodrive/core/web/features/bookings/queries';
import { addDaysLocal, bookingInput, canQuote, discountNudge, freeCancellationUntil, tripDays, tripLengthIssue, type BookingChoices } from '@catodrive/core/web/features/bookings/booking-selection';
import { HOLIDAY_SALE, holidaySaleOn, holidaySaleTimeLeft } from '@catodrive/core/web/features/promo/holiday-sale';
import { walletApi } from '@catodrive/core/web/features/wallet/api';
import { usePlatformConfig, describeCancellation } from '@catodrive/core/web/features/platform/config';
import { useMembership } from '@catodrive/core/web/features/subscriptions/hooks';
import { ApiError } from '@catodrive/core/web/lib/api/types';
import { formatClock, formatMoney, kmToMiles, perKmToPerMile } from '@catodrive/core/web/lib/utils/format';
import { useCheckout } from '@/features/bookings/checkout-store';
import { usePayments } from '@/features/payments/usePayments';
import { VehicleCalendar } from '@/features/vehicles/VehicleCalendar';
import { tripTime, zoneForState } from '@catodrive/core/web/lib/utils/us-time';
import { TimeSheet } from '@/features/search/TimeSheet';
import { safeMessage } from '@catodrive/core/web/lib/utils/safe-message';
import { tripSavingHeadline } from '@catodrive/core/web/features/promo/market-price';
import { InsuranceChoice } from '@/features/bookings/InsuranceChoice';
import { bookingApi } from '@catodrive/core/web/features/bookings/api';
import { NEW_INSURANCE_CHOICE, insuranceIssue, insuranceRequest, type InsuranceChoice as Choice } from '@catodrive/core/web/features/bookings/insurance-choice';

/** Where the guest is, only if location was already allowed: the risk check is best effort and never prompts at checkout. */
async function knownCoords(): Promise<{ lat: number; lng: number } | undefined> {
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (!perm.granted) return undefined;
    const pos = await Location.getLastKnownPositionAsync({ maxAge: 300_000 });
    return pos ? { lat: pos.coords.latitude, lng: pos.coords.longitude } : undefined;
  } catch {
    return undefined;
  }
}

const dateLabel = (local: string) =>
  local ? `${new Date(local).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} · ${formatClock(local.slice(11, 16))}` : 'Add date';

function Checkout() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const toast = useToast();
  const router = useRouter();
  const { data: v, isPending, isError, refetch } = useVehicle(id);
  const cfg = usePlatformConfig().data;
  const membership = useMembership();
  const choices = useCheckout((s) => s.forVehicle(id));
  const patch = (p: Partial<BookingChoices>) => useCheckout.getState().set(id, p);
  const payments = usePayments();

  const [sheet, setSheet] = useState<'dates' | 'from-time' | 'until-time' | 'landing' | null>(null);
  const [couponCode, setCouponCode] = useState(choices.appliedCoupon || (holidaySaleOn(id) ? HOLIDAY_SALE.code : ''));
  // The sale code is added once per visit; if the guest removes it or it fails, it stays off.
  useEffect(() => {
    if (!choices.appliedCoupon && holidaySaleOn(id)) patch({ appliedCoupon: HOLIDAY_SALE.code });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [returnElsewhere, setReturnElsewhere] = useState(!!choices.returnAddress);
  const reviewOwed = useQuery({ queryKey: ['review-pending'], queryFn: () => reviewsApi.pending(), staleTime: 60_000 });
  const [ownInsurance, setOwnInsurance] = useState(false);
  const [insurance, setInsurance] = useState<Choice>(NEW_INSURANCE_CHOICE);
  const plans = useQuery({ queryKey: ['protection-plans', id], queryFn: () => bookingApi.protectionPlans(id), staleTime: 5 * 60_000 });
  const cdPlan = plans.data?.find((p) => p.code === 'catodrive');
  const insReq = cdPlan ? insuranceRequest(insurance) : null;
  const insIssue = cdPlan ? insuranceIssue(insurance, choices.end.slice(0, 10)) : null;
  const insuranceOk = cdPlan ? !insIssue : ownInsurance;
  const [paying, setPaying] = useState(false);

  const wallet = useQuery({ queryKey: ['wallet', 'balance'], queryFn: () => walletApi.balance() });
  const quote = useQuote();
  const createBooking = useCreateBooking(knownCoords);

  const lengthIssue = tripLengthIssue(choices.start, choices.end, v?.listing.minTripHours, v?.listing.maxTripHours);
  const ready = canQuote(choices) && !lengthIssue;
  const input = useMemo(() => (v && ready ? bookingInput(id, { ...choices, protectionPlan: insReq?.protectionPlan ?? 'none' }, { instantBook: v.listing.instantBook, termsVersion: cfg?.legal?.termsVersion, ownInsuranceConfirmed: insReq ? !!insReq.ownInsuranceConfirmed : ownInsurance, ownInsurance: insReq?.ownInsurance, timeZone: zoneForState(v.location?.state) }) : null), [v, ready, id, choices, cfg?.legal?.termsVersion, ownInsurance, insReq?.protectionPlan, insReq?.ownInsuranceConfirmed, insReq?.ownInsurance?.documentId, insReq?.ownInsurance?.expiresOn]);
  const quoteKey = input ? JSON.stringify({ ...input, useWallet: undefined, payWith: undefined, ownInsuranceConfirmed: undefined, ownInsurance: undefined }) : '';

  useEffect(() => {
    if (!input) return;
    const t = setTimeout(() => {
      quote.mutate(input, {
        onError: (err) => {
          if (choices.appliedCoupon && err instanceof ApiError && err.details?.some((d) => d.field === 'couponCode')) {
            if (choices.appliedCoupon !== HOLIDAY_SALE.code) setCouponError(err.message);
            else setCouponCode('');
            patch({ appliedCoupon: '' });
          }
        },
      });
    }, 350);
    return () => clearTimeout(t);
  }, [quoteKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (isPending) {
    return (
      <Screen header={<ScreenHeader title="Checkout" onBack={() => router.back()} />}>
        <Skeleton height={120} />
        <Skeleton height={220} />
      </Screen>
    );
  }
  if (isError || !v) return <Screen><ErrorState message="Vehicle not found." onRetry={() => void refetch()} /></Screen>;

  const cur = v.pricing.currency;
  const days = tripDays(choices.start, choices.end);
  const locations = (v.listing.deliveryLocations ?? []).filter((l) => l.enabled);
  const picked = locations.find((l) => l.id === choices.deliveryLocationId);
  const cancelTerms = describeCancellation(v.listing.cancellationPolicy, cfg);
  const tz = zoneForState(v.location?.state);
  const freeUntil = freeCancellationUntil(choices.start, cfg?.cancellation?.[v.listing.cancellationPolicy]?.fullBeforeHours, tz);
  const q = ready ? quote.data : undefined;
  const couponSaved = choices.appliedCoupon && !quote.isPending ? quote.data?.discountLines?.find((l: { kind: string }) => l.kind === 'coupon')?.amount : undefined;
  const saving = q && v ? tripSavingHeadline(v, q.days, q.base.amount, q.discount.amount) : null;
  const balance = wallet.data?.balance ?? 0;
  const needsCard = createBooking.error instanceof ApiError && (createBooking.error.code === 'PAYMENT_METHOD_REQUIRED' || createBooking.error.code === 'CARD_DECLINED');

  const toggleAddOn = (code: string) => patch({ addOnCodes: choices.addOnCodes.includes(code) ? choices.addOnCodes.filter((x) => x !== code) : [...choices.addOnCodes, code] });

  const proceed = async () => {
    if (!input) return;
    let b;
    try {
      b = await createBooking.mutateAsync(input);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PROFILE_INCOMPLETE') {
        createBooking.reset();
        router.push({ pathname: '/account/setup', params: { returnTo: `/vehicles/${id}/checkout` } });
      } else if (err instanceof ApiError && err.code === 'IDENTITY_REQUIRED') {
        createBooking.reset();
        toast({ tone: 'info', title: 'Verify your ID to book this trip', body: err.message });
        router.push({ pathname: '/account/verify-identity', params: { returnTo: `/vehicles/${id}/checkout` } });
      }
      return;
    }
    setPaying(true);
    try {
      if (b.requiresPayment && b.clientSecret) {
        const paid = await payments.payIntent(b.clientSecret);
        if (!paid.ok && !paid.cancelled) toast({ tone: 'error', title: 'The payment didn’t go through', body: paid.message ?? 'Your trip is held. Finish paying from Trips.' });
        if (!paid.ok && paid.cancelled) toast({ tone: 'info', title: 'Your trip is held', body: 'Finish paying from Trips to confirm it.' });
      } else if (b.requiresAction && b.clientSecret) {
        const ok = await payments.confirmNextAction(b.clientSecret);
        if (!ok) toast({ tone: 'error', title: 'Your bank did not approve the payment', body: 'The trip is held. Try again from your trips, or use another card.' });
      }
    } finally {
      setPaying(false);
    }
    useCheckout.getState().clear();
    toast({ tone: 'success', title: 'Have a safe journey', body: 'All the best from CatoDrive.' });
    router.replace(`/bookings/${b._id}`);
  };

  const addCardThenBook = async () => {
    const saved = await payments.saveCard().catch((e: unknown) => ({ ok: false as const, cancelled: false, message: e instanceof Error ? safeMessage(e.message) : undefined }));
    if (saved.ok) {
      createBooking.reset();
      toast({ tone: 'success', title: 'Card saved' });
      await proceed();
    } else if (!saved.cancelled) {
      toast({ tone: 'error', title: saved.message ?? 'That card could not be saved' });
    }
  };

  return (
    <Screen
      header={<ScreenHeader title="Checkout" subtitle={`${v.year} ${v.make} ${v.model}`} onBack={() => router.back()} />}
      footer={
        <>
          {reviewOwed.data ? (
            <Card>
              <View style={{ gap: space.sm }}>
                <Text variant="label" tone="warning">Rate your last trip to book again</Text>
                <Text variant="caption" tone="muted">Trip {reviewOwed.data.code} is waiting for your rating. It takes a few seconds.</Text>
                <Button title="Rate your trip" size="sm" variant="outline" onPress={() => router.push(`/bookings/${reviewOwed.data!.bookingId}`)} />
              </View>
            </Card>
          ) : null}
          {q ? <KeyValue label="Total" value={formatMoney(q.total)} strong /> : null}
          <Button
            title={v.listing.instantBook ? 'Book and pay now' : 'Request to book'}
            loading={createBooking.isPending || paying}
            disabled={!q || quote.isPending || !agreedTerms || !insuranceOk || !!reviewOwed.data}
            onPress={() => void proceed()}
          />
          <Text variant="caption" tone="muted" center>{v.listing.instantBook ? 'Instant book: you pay the full amount now and your trip is confirmed right away.' : 'You won’t be charged until the host accepts.'}</Text>
          <BookingHelp vehicleId={id} start={choices.start} end={choices.end} problem={createBooking.error instanceof ApiError ? createBooking.error.message : undefined} />
        </>
      }
    >
      <Section title="Your trip">
        <Card padded={false}>
          <Pressable accessibilityRole="button" onPress={() => setSheet('dates')} style={styles.tripRow}>
            <CalendarDays size={20} color={c.primary} />
            <View style={{ flex: 1 }}>
              <Text variant="small" tone="muted">FROM</Text>
              <Text variant="label">{dateLabel(choices.start)}</Text>
            </View>
          </Pressable>
          <Divider inset={52} />
          <Pressable accessibilityRole="button" onPress={() => setSheet('dates')} style={styles.tripRow}>
            <CalendarDays size={20} color={c.primary} />
            <View style={{ flex: 1 }}>
              <Text variant="small" tone="muted">UNTIL</Text>
              <Text variant="label">{dateLabel(choices.end)}</Text>
            </View>
          </Pressable>
        </Card>
      </Section>

      {locations.length ? (
        <Section title="Delivery">
          <View style={styles.wrap}>
            <Chip label="Pick up myself" selected={!choices.deliveryLocationId} onPress={() => patch({ deliveryLocationId: '', deliveryMode: '', deliveryAddress: '' })} />
            {locations.map((loc) => (
              <Chip
                key={loc.id}
                label={`${loc.name}${loc.fee > 0 ? ` · +${formatMoney({ amount: loc.fee, currency: cur })}` : ''}`}
                selected={choices.deliveryLocationId === loc.id}
                onPress={() => patch({ deliveryLocationId: loc.id, deliveryMode: loc.kind === 'custom' ? 'home' : loc.kind, deliveryAddress: loc.kind === 'custom' ? '' : loc.address || loc.name })}
              />
            ))}
          </View>
          {picked ? (
            <View style={{ gap: space.md }}>
              {picked.minTripDays > 0 && !!days && days < picked.minTripDays ? (
                <Text variant="caption" tone="warning">{picked.name} delivery needs a trip of at least {picked.minTripDays} days.</Text>
              ) : null}
              {picked.kind === 'custom' ? (
                <>
                  <Text variant="caption" tone="muted">We bring the car to you and pick it up after your trip. One {formatMoney({ amount: picked.fee, currency: cur })} fee covers both.</Text>
                  <Input value={choices.deliveryAddress} onChangeText={(t) => patch({ deliveryAddress: t })} placeholder={`Delivery address (within ${picked.radiusMiles ?? 20} miles)`} autoComplete="street-address" />
                  <Checkbox checked={!returnElsewhere} onChange={(same) => { setReturnElsewhere(!same); if (same) patch({ returnAddress: '' }); }} label="Pick the car up from the same address after the trip" />
                  {returnElsewhere ? (
                    <Input value={choices.returnAddress ?? ''} onChangeText={(t) => patch({ returnAddress: t })} placeholder={`Pick-up address after the trip (within ${picked.radiusMiles ?? 20} miles)`} autoComplete="street-address" />
                  ) : null}
                </>
              ) : null}
              {picked.kind === 'airport' ? (
                <>
                  <View style={{ flexDirection: 'row', gap: space.sm }}>
                    <View style={{ flex: 3 }}>
                      <Input value={choices.flightNumber} onChangeText={(t) => patch({ flightNumber: t.toUpperCase() })} placeholder="Flight no. (AA123)" autoCapitalize="characters" left={<Plane size={18} color={c.mutedForeground} />} />
                    </View>
                    <View style={{ flex: 2 }}>
                      <Input value={choices.terminal} onChangeText={(t) => patch({ terminal: t })} placeholder="Terminal (opt.)" />
                    </View>
                  </View>
                  <Button
                    title={choices.arrivesAt ? `Flight lands ${formatClock(choices.arrivesAt.slice(11, 16))}` : 'Choose landing time'}
                    variant="outline"
                    disabled={!choices.start}
                    onPress={() => setSheet('landing')}
                  />
                  <Text variant="caption" tone="muted">Your host meets your flight. If it’s delayed, your pickup window moves with it.</Text>
                </>
              ) : null}
            </View>
          ) : null}
        </Section>
      ) : null}


      {v.addOns?.length ? (
        <Section title="Extras">
          {v.addOns.map((a) => (
            <Checkbox
              key={a.code}
              checked={choices.addOnCodes.includes(a.code)}
              onChange={() => toggleAddOn(a.code)}
              label={a.label}
              right={<Text variant="label">{formatMoney({ amount: a.amount, currency: cur })}{a.priceType === 'per_day' ? '/day' : ''}</Text>}
            />
          ))}
        </Section>
      ) : null}

      <Section title="Promo code">
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}>
            <Input value={couponCode} onChangeText={(t) => setCouponCode(t.toUpperCase())} placeholder="Optional" autoCapitalize="characters" error={couponError ?? undefined} />
          </View>
          <Button
            title={choices.appliedCoupon && couponCode.trim() === choices.appliedCoupon ? 'Applied' : 'Apply'}
            variant="outline"
            full={false}
            disabled={!couponCode.trim() || couponCode.trim() === choices.appliedCoupon}
            loading={quote.isPending && !!choices.appliedCoupon}
            onPress={() => {
              setCouponError(null);
              patch({ appliedCoupon: couponCode.trim() });
            }}
          />
        </View>
        {couponSaved && q ? (
          <PromoApplied
            code={choices.appliedCoupon}
            saved={couponSaved}
            before={{ amount: q.total.amount + couponSaved.amount, currency: q.total.currency }}
            after={q.total}
            label={choices.appliedCoupon === HOLIDAY_SALE.code ? HOLIDAY_SALE.name : undefined}
          />
        ) : null}
      </Section>

      <Section title="Price details">
        {lengthIssue ? (
          <View style={{ gap: space.sm }}>
            <Text>{lengthIssue.message}</Text>
            <Button title={lengthIssue.fixLabel} variant="outline" onPress={() => patch({ end: lengthIssue.fixEnd })} />
          </View>
        ) : !ready ? (
          <Text tone="muted">{choices.start && choices.end ? 'Add the delivery details to see your total.' : 'Pick your dates to see the total.'}</Text>
        ) : quote.isPending && !quote.data ? (
          <Skeleton height={120} />
        ) : quote.isError && !couponError ? (
          <Text tone="destructive">{quote.error instanceof ApiError ? quote.error.message : 'Could not price this trip'}</Text>
        ) : q ? (
          <Card>
            <View style={{ gap: space.sm }}>
              {saving ? (
                <View style={{ backgroundColor: c.successSoft, borderRadius: 12, padding: space.sm, gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
                    <Text variant="heading" tone="success">You save {formatMoney({ amount: saving.amount, currency: q.total.currency })}</Text>
                    <Badge label={`${saving.pct}% ${saving.vsMarket ? 'below Dallas' : 'off'}`} tone="success" />
                  </View>
                  {saving.vsMarket ? (
                    <Text variant="caption" tone="success">vs renting a similar car at the Dallas-area price for {q.days} {q.days === 1 ? 'day' : 'days'}</Text>
                  ) : choices.appliedCoupon === HOLIDAY_SALE.code && holidaySaleOn(id) ? (
                    <Text variant="caption" tone="destructive">🎄 Christmas price · {holidaySaleTimeLeft()}</Text>
                  ) : (
                    <Text variant="caption" tone="muted">Already taken off your total below.</Text>
                  )}
                </View>
              ) : null}
              <KeyValue label={`${q.days} ${q.days === 1 ? 'day' : 'days'}`} value={formatMoney(q.base)} />
              {q.cleaningFee.amount > 0 ? <KeyValue label="Cleaning fee" value={formatMoney(q.cleaningFee)} /> : null}
              {q.delivery?.amount > 0 ? <KeyValue label="Delivery" value={formatMoney(q.delivery)} /> : null}
              {q.selectedAddOns?.map((a) => <KeyValue key={a.code} label={a.label} value={formatMoney(a.amount)} />)}
              {q.protection?.amount > 0 ? <KeyValue label="CatoDrive Insurance" value={formatMoney(q.protection)} /> : null}
              {q.taxLines?.map((t) => <KeyValue key={t.ruleId} label={t.label} value={formatMoney({ amount: t.amount, currency: q.total.currency })} />)}
              {q.serviceFee?.amount > 0 ? <KeyValue label="Platform fee" value={formatMoney(q.serviceFee)} /> : null}
              {q.serviceFee?.amount === 0 && membership.benefits?.waiveServiceFee ? <KeyValue label="Platform fee" value="Waived · PRO" /> : null}
              {(q.discountLines?.length ? q.discountLines : q.discount.amount > 0 ? [{ kind: 'trip', label: 'Discount', amount: q.discount }] : []).map((d: { kind: string; label: string; bps?: number; amount: { amount: number; currency: string } }) => (
                <KeyValue
                  key={d.kind + d.label}
                  label={`${d.kind === 'coupon' && choices.appliedCoupon === HOLIDAY_SALE.code ? `🎄 ${HOLIDAY_SALE.name}` : d.label}${d.bps ? ` (${Math.round(d.bps / 100)}%)` : ''}`}
                  value={`−${formatMoney(d.amount)}`}
                  tone="success"
                />
              ))}
              <Divider />
              <KeyValue label="Total" value={formatMoney(q.total)} strong />
              {(() => {
                const n = discountNudge(q.days, v.pricing.weeklyDiscountBps, v.pricing.monthlyDiscountBps);
                if (!n || !choices.end) return null;
                return (
                  <Pressable accessibilityRole="button" onPress={() => patch({ end: addDaysLocal(choices.end, n.addDays) })} style={{ borderWidth: 1, borderStyle: 'dashed', borderColor: c.success, borderRadius: 12, padding: space.sm, backgroundColor: c.successSoft }}>
                    <Text variant="caption">Add {n.addDays} more day{n.addDays === 1 ? '' : 's'} and get <Text variant="caption" tone="success" style={{ fontWeight: '700' }}>{n.pct}% off</Text> the whole trip ({n.kind} rate) →</Text>
                  </Pressable>
                );
              })()}
              {v.mileageLimit?.perDayKm ? (
                <Text variant="caption" tone="muted">
                  {kmToMiles(v.mileageLimit.perDayKm * q.days).toLocaleString()} miles included
                  {v.mileageLimit.overageFeePerKm ? ` · ${formatMoney({ amount: perKmToPerMile(v.mileageLimit.overageFeePerKm), currency: cur })}/mile after` : ''}
                </Text>
              ) : null}
              {freeUntil ? (
                <Text variant="caption" tone="success">
                  Free cancellation until {tripTime(freeUntil, tz)}
                </Text>
              ) : null}
              {q.memberSavings && q.memberSavings.amount > 0 ? <Text variant="caption" tone="warning">PRO · You save {formatMoney(q.memberSavings)} on this trip</Text> : null}
              {q.memberOffer ? (
                <Pressable accessibilityRole="link" onPress={() => router.push('/membership')} style={[styles.offer, { backgroundColor: c.warningSoft }]}>
                  <Sparkles size={18} color={c.warning} />
                  <Text variant="caption" style={{ flex: 1 }}>
                    Save {formatMoney(q.memberOffer.savings)} on this trip with {q.memberOffer.planName} · ${(q.memberOffer.monthlyCents / 100).toFixed(0)}/month, cancel any time
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </Card>
        ) : null}
      </Section>

      {q && v.listing.instantBook && balance > 0 ? (
        <Checkbox checked={choices.payWithWallet} onChange={(next) => patch({ payWithWallet: next })} label="Pay with CatoDrive Wallet">
          <Text variant="label">Pay with CatoDrive Wallet</Text>
          <Text variant="caption" tone="muted">({formatMoney({ amount: balance, currency: q.total.currency })} available)</Text>
          {choices.payWithWallet ? (
            <Text variant="caption" tone="primary">
              {formatMoney({ amount: Math.min(balance, q.total.amount), currency: q.total.currency })} from wallet
              {q.total.amount - Math.min(balance, q.total.amount) > 0 ? ` · ${formatMoney({ amount: q.total.amount - Math.min(balance, q.total.amount), currency: q.total.currency })} on card` : ''}
            </Text>
          ) : null}
        </Checkbox>
      ) : null}

      {cfg?.checkout?.otherMethodsEnabled && v.listing.instantBook ? (
        <Section title="How to pay">
          <RadioCard selected={!choices.payOther} onPress={() => patch({ payOther: false })} title="Saved card" detail="One tap" />
          <RadioCard selected={choices.payOther} onPress={() => patch({ payOther: true })} title="Other ways" detail="Google Pay, Apple Pay, Klarna, Cash App…" />
        </Section>
      ) : null}

      {createBooking.isError ? (
        needsCard ? (
          <Card>
            <Text tone="destructive">{(createBooking.error as ApiError).message}</Text>
            <Button title="Add a card" variant="outline" icon={<CreditCard size={18} color={c.foreground} />} style={{ marginTop: space.md }} onPress={() => void addCardThenBook()} />
          </Card>
        ) : (
          <Text tone="destructive" accessibilityRole="alert">{createBooking.error instanceof ApiError ? createBooking.error.message : 'Booking failed'}</Text>
        )
      ) : null}

      {cdPlan ? (
        <InsuranceChoice plan={cdPlan} days={q?.days ?? tripDays(choices.start, choices.end) ?? 1} value={insurance} onChange={setInsurance} issue={insIssue} />
      ) : (
        <>
          <Card style={{ backgroundColor: c.warningSoft }}>
            <Text variant="label">Bring your own car insurance</Text>
            <Text variant="caption" tone="muted">This trip does not include a protection plan. Your own auto insurance must cover you while you drive this car.</Text>
          </Card>
          <Checkbox checked={ownInsurance} onChange={setOwnInsurance} label="I confirm I have my own valid car insurance that covers me on this trip">
            <Text variant="caption">I confirm I have my own valid car insurance that covers me on this trip.</Text>
          </Checkbox>
        </>
      )}

      <Checkbox checked={agreedTerms} onChange={setAgreedTerms} label="I agree to the privacy policy and terms and conditions">
        <Text variant="caption">
          I have read, understood and agree with the{' '}
          <Text variant="caption" tone="primary" onPress={() => void openInAppBrowser(cfg?.legal?.privacyUrl || webUrl('/privacy'))}>privacy policy</Text> and all other{' '}
          <Text variant="caption" tone="primary" onPress={() => void openInAppBrowser(cfg?.legal?.termsUrl || webUrl('/terms'))}>terms and conditions</Text> of CatoDrive Inc. I also agree to receive communication via email, phone, etc. as and when required during the rental period or till any billing/incident issues are resolved.
        </Text>
      </Checkbox>

      <Text variant="caption" tone="muted">
        {v.listing.depositRequired === false
          ? 'No security deposit on this car.'
          : v.listing.depositAmountCents
            ? `A refundable ${formatMoney({ amount: v.listing.depositAmountCents, currency: cur })} security deposit is held on your card at pickup and released after the trip.`
            : 'A refundable security deposit is held on your card at pickup and released after the trip.'}
      </Text>
      {v.insurance?.minRenterAge ? <Text variant="caption" tone="muted">Drivers must be {v.insurance.minRenterAge} or older.</Text> : null}
      <Card>
        <Text variant="label">{cancelTerms.title} cancellation</Text>
        <Text variant="caption" tone="muted">{cancelTerms.detail || 'Refunds follow the host’s cancellation policy.'}</Text>
      </Card>

      <BottomSheet
        visible={sheet === 'dates'}
        onClose={() => setSheet(null)}
        title="Trip dates"
        footer={<Button title="Next: pick-up time" disabled={!choices.start || !choices.end} onPress={() => setSheet('from-time')} />}
      >
        <VehicleCalendar
          vehicle={v}
          from={choices.start.slice(0, 10)}
          to={choices.end.slice(0, 10)}
          onChange={(f, t) => patch({ start: f ? `${f}T${choices.start.slice(11, 16) || '10:00'}` : '', end: t ? `${t}T${choices.end.slice(11, 16) || '10:00'}` : '' })}
        />
      </BottomSheet>
      <TimeSheet visible={sheet === 'from-time'} title="Pick-up time" value={choices.start.slice(11, 16)} onClose={() => setSheet(null)} onPick={(t) => { patch({ start: `${choices.start.slice(0, 10)}T${t}` }); setSheet('until-time'); }} />
      <TimeSheet visible={sheet === 'until-time'} title="Return time" value={choices.end.slice(11, 16)} onClose={() => setSheet(null)} onPick={(t) => { patch({ end: `${choices.end.slice(0, 10)}T${t}` }); setSheet(null); }} />
      <TimeSheet visible={sheet === 'landing'} title="Flight lands at" value={choices.arrivesAt.slice(11, 16)} onClose={() => setSheet(null)} onPick={(t) => { patch({ arrivesAt: choices.start ? `${choices.start.slice(0, 10)}T${t}` : '' }); setSheet(null); }} />
    </Screen>
  );
}

export default function CheckoutScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <RequireAuth>
      <Checkout key={id} />
    </RequireAuth>
  );
}

const styles = StyleSheet.create({
  tripRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  offer: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: 12, padding: space.md },
});
