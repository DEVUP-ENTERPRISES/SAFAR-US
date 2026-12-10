import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { BookingHelp } from '@/features/support/BookingHelp';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, ShieldCheck } from 'lucide-react-native';
import {
  Button, Card, Checkbox, DateRangeCalendar, Divider, ErrorState, Input, KeyValue, RadioCard, Screen, ScreenHeader, Section, Skeleton, Text, useTheme, space,
} from '@catodrive/ui';
import { RequireAuth, openInAppBrowser } from '@catodrive/core';
import { useVehicle } from '@catodrive/core/web/features/vehicles/hooks';
import { accountApi } from '@catodrive/core/web/features/account/api';
import { eligibilityApi } from '@catodrive/core/web/features/account/eligibility-api';
import { usePlatformConfig, leadMinutes, bookingsOpen } from '@catodrive/core/web/features/platform/config';
import { wheelbaseApi, takenDays, priceBeforeProtection, type TripChoice, type WbDeliveryAddress } from '@catodrive/core/web/features/wheelbase/api';
import { ApiError } from '@catodrive/core/web/lib/api/types';
import { safeMessage } from '@catodrive/core/web/lib/utils/safe-message';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const EMPTY_ADDRESS: WbDeliveryAddress = { line_1: '', line_2: '', city: '', state: '', zip: '' };
const addressReady = (a: WbDeliveryAddress) => !!a.line_1.trim() && !!a.city.trim() && /^[A-Za-z]{2}$/.test(a.state.trim()) && /^\d{5}$/.test(a.zip.trim());
const usd = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const errText = (e: unknown) => (e instanceof ApiError ? safeMessage(e.message) : 'Something went wrong. Please try again.');

function Book() {
  const { id, start: startParam, end: endParam } = useLocalSearchParams<{ id: string; start?: string; end?: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { c } = useTheme();
  const vehicle = useVehicle(id);
  const platform = usePlatformConfig();
  const terms = platform.data?.legal;
  const open = bookingsOpen(platform.data);

  const [from, setFrom] = useState(DAY.test(startParam ?? '') ? startParam! : '');
  const [to, setTo] = useState(DAY.test(endParam ?? '') ? endParam! : '');
  const [deliver, setDeliver] = useState(false);
  const [address, setAddress] = useState<WbDeliveryAddress>(EMPTY_ADDRESS);
  const [deliveryTo, setDeliveryTo] = useState<WbDeliveryAddress | null>(null);
  const [addons, setAddons] = useState<Record<number, number>>({});
  const [codeDraft, setCodeDraft] = useState('');
  const [code, setCode] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [guest, setGuest] = useState({ firstName: '', lastName: '', phone: '' });

  const me = useQuery({ queryKey: ['me'], queryFn: () => accountApi.me(), staleTime: 60_000 });
  const eligibility = useQuery({ queryKey: ['eligibility'], queryFn: () => eligibilityApi.get(), retry: false });
  const needs = {
    firstName: !!me.data && !me.data.firstName?.trim(),
    lastName: !!me.data && !me.data.lastName?.trim(),
    phone: !!me.data && !me.data.phone?.trim(),
    email: !!eligibility.data?.blockers.includes('email_unverified'),
  };
  const detailsReady = (!needs.firstName || !!guest.firstName.trim()) && (!needs.lastName || !!guest.lastName.trim()) && !needs.email;

  const options = useQuery({ queryKey: ['wb-options', id], queryFn: () => wheelbaseApi.options(id), staleTime: 10 * 60_000 });
  const blocked = useMemo(() => takenDays(options.data?.unavailable ?? []), [options.data]);
  const earliest = new Date(Date.now() + leadMinutes(platform.data, vehicle.data?.listing?.advanceNoticeHours ?? 0) * 60_000);

  const choice: TripChoice = {
    vehicleId: id,
    start: from,
    end: to,
    ...(Object.keys(addons).length ? { addons: Object.entries(addons).map(([addonId, quantity]) => ({ id: Number(addonId), quantity })) } : {}),
    ...(code ? { discountCode: code } : {}),
    ...(deliver && deliveryTo ? { delivery: { address: { ...deliveryTo, line_2: deliveryTo.line_2 || undefined, state: deliveryTo.state.toUpperCase() } } } : {}),
    ...(terms?.termsVersion ? { acceptedTermsVersion: terms.termsVersion } : {}),
  };
  const ready = DAY.test(from) && DAY.test(to) && to > from && !options.isLoading && (!deliver || !!deliveryTo);
  const taken = ready && [...blocked].some((d) => d >= from && d < to);
  const quote = useQuery({
    queryKey: ['wb-quote', { ...choice, acceptedTermsVersion: undefined }],
    queryFn: () => wheelbaseApi.quote(choice),
    enabled: ready && !taken,
    staleTime: 60_000,
    retry: false,
  });

  const guestPatch = Object.fromEntries(
    (['firstName', 'lastName', 'phone'] as const).filter((k) => needs[k] && guest[k].trim()).map((k) => [k, guest[k].trim()]),
  );
  const book = useMutation({
    mutationFn: () => wheelbaseApi.book({ ...choice, ...(Object.keys(guestPatch).length ? { guest: guestPatch } : {}) }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['me'] }),
    onSuccess: async (r) => {
      // Checkout runs in the in-app browser; when the guest closes it they land on the trip, which updates itself.
      if (r.checkoutUrl) await openInAppBrowser(r.checkoutUrl);
      void qc.invalidateQueries({ queryKey: ['bookings'] });
      if (r.bookingId) router.replace(`/bookings/${encodeURIComponent(r.bookingId)}`);
      else router.replace('/(tabs)/bookings');
    },
  });

  if (vehicle.isPending) {
    return (
      <Screen header={<ScreenHeader title="Book" onBack={() => router.back()} />}>
        <Skeleton height={320} />
        <Skeleton height={160} />
      </Screen>
    );
  }
  const v = vehicle.data;
  if (vehicle.isError || !v) return <Screen header={<ScreenHeader title="Book" onBack={() => router.back()} />}><ErrorState message="We couldn't load this car." onRetry={() => void vehicle.refetch()} /></Screen>;
  // Cars not on Wheelbase book through CatoDrive checkout.
  if (v.bookable !== false && !v.wheelbaseBooking?.rentalId) return <Redirect href={`/vehicles/${id}/checkout`} />;
  if (v.bookable === false) {
    return (
      <Screen header={<ScreenHeader title="Book" subtitle={`${v.year} ${v.make} ${v.model}`} onBack={() => router.back()} />}>
        <Card>
          <Text variant="heading">Not bookable right now</Text>
          <Text tone="muted">This car can’t take new trips at the moment. Pick another car, or check back soon.</Text>
        </Card>
      </Screen>
    );
  }

  const q = quote.data;
  const carLines = q ? q.line_items.filter((l) => l.type !== 'service' && l.amount.value > 0) : [];
  const carTax = carLines.reduce((sum, l) => sum + (l.tax_amount?.value ?? 0), 0);
  const cheapestPlan = (options.data?.insurance ?? []).reduce<{ value: number; display: string } | null>((min, o) => (!min || o.pricePerDay.value < min.value ? o.pricePerDay : min), null);
  const minDays = q?.trip_details?.minimum_days ?? 0;
  const tooShort = !!q && minDays > 1 && q.dates.duration_nights < minDays;
  const canBook = open.open && !!q && !taken && !tooShort && !quote.isFetching && (!terms?.termsVersion || agreed) && detailsReady;

  return (
    <Screen
      header={<ScreenHeader title="Book" subtitle={`${v.year} ${v.make} ${v.model}`} onBack={() => router.back()} />}
      footer={
        <View style={{ padding: space.lg, gap: space.sm }}>
          {book.isError ? <Text tone="destructive" accessibilityRole="alert">{errText(book.error)}</Text> : null}
          {!open.open ? <Text tone="muted">{open.message}</Text> : null}
          <Button title="Continue to secure checkout" loading={book.isPending} disabled={!canBook} onPress={() => book.mutate()} />
          <BookingHelp vehicleId={id} start={from} end={to} problem={book.isError ? errText(book.error) : undefined} />
        </View>
      }
    >
      {options.data?.prices.day ? (
        <Text tone="muted">
          <Text variant="title">{options.data.prices.day.display}</Text> / day{options.data.prices.week ? ` · ${options.data.prices.week.display} / week` : ''}
        </Text>
      ) : null}

      <Section title="Dates">
        {options.isLoading ? (
          <Skeleton height={320} />
        ) : options.isError ? (
          <ErrorState message="We couldn't load this car's calendar." onRetry={() => void options.refetch()} />
        ) : (
          <>
            <DateRangeCalendar from={from} to={to} earliest={earliest} unavailable={blocked} onChange={(f, t) => { setFrom(f); setTo(t); }} />
            {blocked.size > 0 ? <Text variant="caption" tone="muted">Crossed-out days are already booked.</Text> : null}
          </>
        )}
      </Section>

      {options.data?.delivery ? (
        <Section title="Pickup or delivery">
          <View style={{ gap: space.sm }}>
            <RadioCard selected={!deliver} onPress={() => setDeliver(false)} title="Pick up" detail={options.data.pickup ? `${options.data.pickup.name}, ${options.data.pickup.city}` : undefined} />
            <RadioCard
              selected={deliver}
              onPress={() => setDeliver(true)}
              title="Deliver to me"
              detail={options.data.delivery.tiers.map((t) => `${t.perUnit.value ? `${t.perUnit.display}/${options.data!.delivery!.unit}` : 'free'}${t.upTo ? ` up to ${t.upTo} ${options.data!.delivery!.unit}s` : ' after that'}`).join(' · ')}
            />
            {deliver ? (
              <View style={{ gap: space.sm }}>
                <Input label="Street address" autoComplete="street-address" value={address.line_1} maxLength={120} onChangeText={(t) => setAddress((a) => ({ ...a, line_1: t }))} />
                <Input label="Apartment, suite (optional)" value={address.line_2} maxLength={120} onChangeText={(t) => setAddress((a) => ({ ...a, line_2: t }))} />
                <View style={{ flexDirection: 'row', gap: space.sm }}>
                  <View style={{ flex: 1 }}><Input label="City" value={address.city} maxLength={80} onChangeText={(t) => setAddress((a) => ({ ...a, city: t }))} /></View>
                  <View style={{ width: 72 }}><Input label="State" placeholder="TX" autoCapitalize="characters" value={address.state} maxLength={2} onChangeText={(t) => setAddress((a) => ({ ...a, state: t }))} /></View>
                  <View style={{ width: 96 }}><Input label="ZIP" keyboardType="number-pad" autoComplete="postal-code" value={address.zip} maxLength={5} onChangeText={(t) => setAddress((a) => ({ ...a, zip: t.replace(/\D/g, '') }))} /></View>
                </View>
                <Button title={deliveryTo ? 'Update delivery price' : 'Get delivery price'} variant="outline" disabled={!addressReady(address)} onPress={() => setDeliveryTo({ ...address })} />
              </View>
            ) : null}
          </View>
        </Section>
      ) : null}

      {options.data?.addons.length ? (
        <Section title="Extras">
          <View style={{ gap: space.sm }}>
            {options.data.addons.map((a) => (
              <Checkbox
                key={a.id}
                checked={!!addons[a.id]}
                label={a.name}
                onChange={(on) => setAddons((prev) => {
                  const next = { ...prev };
                  if (on) next[a.id] = 1;
                  else delete next[a.id];
                  return next;
                })}
                right={<Text variant="caption" tone="muted">{a.percent ? `${Math.round(a.percent * 100)}% of rental` : `${a.price.display}${a.daily ? '/day' : ''}`}</Text>}
              />
            ))}
          </View>
        </Section>
      ) : null}

      <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}><Input label="Promo code" autoCapitalize="characters" value={codeDraft} maxLength={40} onChangeText={setCodeDraft} /></View>
        <Button title="Apply" variant="outline" full={false} disabled={!codeDraft.trim()} onPress={() => setCode(codeDraft.trim())} />
      </View>

      <Section title="Price">
        <View accessibilityLiveRegion="polite" style={{ gap: space.xs }}>
          {!ready ? (
            <Text tone="muted">{deliver && !deliveryTo && DAY.test(from) ? 'Add the delivery address to see the price.' : 'Choose your dates to see the price.'}</Text>
          ) : taken ? (
            <Text tone="destructive">This car is booked on some of these days. Choose other dates.</Text>
          ) : quote.isLoading ? (
            <Skeleton height={120} />
          ) : quote.isError ? (
            <Text tone="destructive">{errText(quote.error)}</Text>
          ) : q ? (
            <>
              {tooShort ? <Text tone="warning" accessibilityRole="alert">This car needs a trip of at least {minDays} days for these dates. Choose a later return date.</Text> : null}
              {carLines.map((l, i) => (
                <KeyValue key={i} label={l.type === 'rental' ? `${l.quantity} day${l.quantity === 1 ? '' : 's'}` : l.name} value={l.amount.display} />
              ))}
              {q.totals.discount.value > 0 ? <KeyValue label="Discount" value={`−${q.totals.discount.display}`} tone="success" /> : null}
              {carTax > 0 ? <KeyValue label="Tax" value={usd(carTax)} /> : null}
              {q.discount?.message ? <Text variant="caption" tone="muted">{q.discount.message}</Text> : null}
              <KeyValue label="Protection" value={cheapestPlan ? `from ${cheapestPlan.display}/day` : 'at checkout'} tone="muted" />
              <Divider />
              <KeyValue label="Total before protection" value={usd(priceBeforeProtection(q))} strong />
              {q.totals.security_deposit.value > 0 ? <Text variant="caption" tone="muted">Plus a refundable {q.totals.security_deposit.display} security deposit.</Text> : null}
              <Text variant="caption" tone="muted">You choose your protection plan on the next step, on Wheelbase’s secure checkout, where you also see the final total before you pay. Wheelbase may add required extras such as roadside assistance.</Text>
            </>
          ) : null}
        </View>
      </Section>

      {needs.firstName || needs.lastName || needs.phone || needs.email ? (
        <Section title="Your details">
          <View style={{ gap: space.sm }}>
            <Text variant="caption" tone="muted">Asked once and saved to your account. Wheelbase uses them for your rental agreement.</Text>
            {needs.firstName ? <Input label="First name" autoComplete="given-name" maxLength={60} value={guest.firstName} onChangeText={(t) => setGuest((g) => ({ ...g, firstName: t }))} /> : null}
            {needs.lastName ? <Input label="Last name" autoComplete="family-name" maxLength={60} value={guest.lastName} onChangeText={(t) => setGuest((g) => ({ ...g, lastName: t }))} /> : null}
            {needs.phone ? <Input label="Phone number (optional)" keyboardType="phone-pad" autoComplete="tel" maxLength={20} value={guest.phone} onChangeText={(t) => setGuest((g) => ({ ...g, phone: t }))} /> : null}
            {needs.email ? (
              <View style={{ gap: space.sm }}>
                <Text tone="warning">Confirm your email before booking.</Text>
                <Button title="Confirm email" variant="outline" onPress={() => router.push('/account/setup')} />
              </View>
            ) : null}
          </View>
        </Section>
      ) : null}

      {terms?.termsVersion ? (
        <Checkbox checked={agreed} onChange={setAgreed} label="I agree to the CatoDrive Terms & Conditions">
          <Text>
            I agree to the CatoDrive{' '}
            <Text tone="primary" accessibilityRole="link" onPress={() => void openInAppBrowser(terms.termsUrl)}>Terms &amp; Conditions</Text>.
          </Text>
        </Checkbox>
      ) : null}

      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Lock size={14} color={c.mutedForeground} />
          <Text variant="caption" tone="muted" style={{ flex: 1 }}>Next, on Wheelbase, our booking and insurance partner: choose your protection, pay, sign the rental agreement and confirm your driver’s license.</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <ShieldCheck size={14} color={c.mutedForeground} />
          <Text variant="caption" tone="muted" style={{ flex: 1 }}>Every trip is insured through Wheelbase. When you close checkout you come back to your trip.</Text>
        </View>
      </View>
    </Screen>
  );
}

export default function BookScreen() {
  return (
    <RequireAuth>
      <Book />
    </RequireAuth>
  );
}
