import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, ExternalLink } from 'lucide-react-native';
import { Button, Checkbox, Chip, Skeleton, Text, useTheme, useToast, radius, space } from '@catodrive/ui';
import { openInAppBrowser } from '@catodrive/core';
import { priceBeforeProtection, wheelbaseApi, type WbTrip } from '@catodrive/core/web/features/wheelbase/api';
import { usd } from '@catodrive/core/web/features/insurance/money-entry';
import { usePlatformConfig } from '@catodrive/core/web/features/platform/config';
import { ApiError } from '@catodrive/core/web/lib/api/types';

const POLL_MS = 5_000;
const MAX_DAY_CHOICES = 30;
const DAY_MS = 86_400_000;
const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export function WheelbaseExtend({ bookingId, trip }: { bookingId: string; trip: WbTrip }) {
  const { c } = useTheme();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const ext = trip.extension;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['wb-live', trip.id] });
    void qc.invalidateQueries({ queryKey: ['booking', bookingId] });
  };
  const withdraw = useMutation({
    meta: { silentError: true },
    mutationFn: () => wheelbaseApi.withdrawExtension(trip.id),
    onSuccess: () => { refresh(); toast({ tone: 'success', title: 'Extension withdrawn' }); },
    onError: (e) => toast({ tone: 'error', title: errText(e, 'That didn’t go through. Please try again.') }),
  });

  if (ext?.status === 'booked' && ext.bookingId) {
    return <ExtensionCheckout extensionId={ext.bookingId} end={ext.end} onDone={refresh} onWithdraw={() => withdraw.mutate()} withdrawing={withdraw.isPending} />;
  }
  if (ext?.status === 'requested') {
    return (
      <Box>
        <Text>You asked to keep the car until <Text variant="label">{dayText(ext.end)}</Text>. The host changes it on Wheelbase, and you pay the difference there. We’ll email you.</Text>
        <Button title="Withdraw" size="sm" variant="ghost" full={false} loading={withdraw.isPending} onPress={() => withdraw.mutate()} />
      </Box>
    );
  }
  if (!trip.canExtend && ext?.status !== 'done' && ext?.status !== 'declined') return null;
  return (
    <Box>
      {ext?.status === 'done' ? <Text tone="success">Trip extended to {dayText(ext.end)}.</Text> : null}
      {ext?.status === 'declined' ? <Text tone="muted">Your extension to {dayText(ext.end)} wasn’t possible{ext.note ? `: ${ext.note}` : '.'}</Text> : null}
      {trip.canExtend
        ? open
          ? <ExtendForm trip={trip} onClose={() => setOpen(false)} onPlaced={() => { setOpen(false); refresh(); }} />
          : <Button title="Extend trip" size="sm" variant="outline" full={false} icon={<CalendarPlus size={16} color={c.foreground} />} onPress={() => setOpen(true)} />
        : null}
    </Box>
  );
}

function Box({ children }: { children: React.ReactNode }) {
  const { c } = useTheme();
  return <View accessibilityLabel="Extend your trip" style={[styles.box, { borderColor: c.border }]}>{children}</View>;
}

function ExtendForm({ trip, onClose, onPlaced }: { trip: WbTrip; onClose: () => void; onPlaced: () => void }) {
  const toast = useToast();
  const terms = usePlatformConfig().data?.legal;
  const [end, setEnd] = useState('');
  const [agreed, setAgreed] = useState(false);
  const opts = useQuery({ queryKey: ['wb-extend', trip.id], queryFn: () => wheelbaseApi.extendOptions(trip.id), staleTime: 30_000 });
  const latest = opts.data?.latestEnd ?? null;
  const current = opts.data?.currentEnd ?? trip.end.slice(0, 10);
  const valid = !!latest && end > current && end <= latest;
  const quote = useQuery({ queryKey: ['wb-extend-quote', trip.id, end], queryFn: () => wheelbaseApi.extendQuote(trip.id, end), enabled: valid });
  const days = useMemo(() => {
    if (!latest) return [];
    const out: string[] = [];
    for (let t = Date.parse(`${current}T12:00:00Z`) + DAY_MS, last = Date.parse(`${latest}T12:00:00Z`); t <= last && out.length < MAX_DAY_CHOICES; t += DAY_MS) out.push(new Date(t).toISOString().slice(0, 10));
    return out;
  }, [current, latest]);
  const go = useMutation({
    meta: { silentError: true },
    mutationFn: () => wheelbaseApi.extend(trip.id, end, terms?.termsVersion ?? ''),
    onSuccess: async (r) => {
      onPlaced();
      if (r.checkoutUrl) await openInAppBrowser(r.checkoutUrl);
      else toast({ tone: 'success', title: 'Extension asked. The host will answer soon.' });
    },
    onError: (e) => toast({ tone: 'error', title: errText(e, 'Your extension couldn’t be placed. Please try again.') }),
  });

  if (opts.isPending) return <Skeleton height={40} />;
  if (opts.isError) return <Text tone="destructive" accessibilityRole="alert">{errText(opts.error, 'The car’s calendar couldn’t be read. Please try again.')}</Text>;
  if (!opts.data?.canExtend || !latest || !days.length) return <Text tone="muted">{opts.data?.reason ?? 'This trip can’t be extended.'}</Text>;
  const needsTerms = !!terms?.termsVersion;

  return (
    <View style={{ gap: space.md }}>
      <Text variant="label">New return day</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        {days.map((d) => <Chip key={d} label={dayText(d)} selected={end === d} onPress={() => setEnd(d)} />)}
      </ScrollView>
      <Text variant="caption" tone="muted">Latest {dayText(latest)}</Text>
      {valid ? (quote.isFetching
        ? <Skeleton height={20} width="70%" />
        : quote.isError
          ? <Text tone="destructive" accessibilityRole="alert">{errText(quote.error, 'The price couldn’t be worked out.')}</Text>
          : quote.data
            ? <Text>Extra days: <Text variant="label" style={{ fontVariant: ['tabular-nums'] }}>{usd(priceBeforeProtection(quote.data), trip.currency || 'USD')}</Text> before protection. You choose protection and pay on Wheelbase, like your first booking.</Text>
            : null) : null}
      {needsTerms ? (
        <Checkbox checked={agreed} onChange={setAgreed} label="I agree to the CatoDrive Terms & Conditions">
          <Text>I agree to the CatoDrive{' '}
            <Text tone="primary" accessibilityRole="link" onPress={() => void openInAppBrowser(terms.termsUrl)}>Terms &amp; Conditions</Text>.
          </Text>
        </Checkbox>
      ) : null}
      <View style={styles.actions}>
        <Button title="Extend and pay" size="sm" full={false} loading={go.isPending} disabled={!valid || (needsTerms && !agreed) || quote.isFetching} onPress={() => go.mutate()} />
        <Button title="Cancel" size="sm" variant="ghost" full={false} onPress={onClose} />
      </View>
    </View>
  );
}

function ExtensionCheckout({ extensionId, end, onDone, onWithdraw, withdrawing }: { extensionId: string; end: string; onDone: () => void; onWithdraw: () => void; withdrawing: boolean }) {
  const { c } = useTheme();
  const toast = useToast();
  const doneOnce = useRef(false);
  const live = useQuery({
    queryKey: ['wb-live', extensionId],
    queryFn: () => wheelbaseApi.live(extensionId),
    refetchInterval: (q) => (q.state.data?.state === 'active' || q.state.data?.state === 'cancelled' ? false : POLL_MS),
  });
  const state = live.data?.state;
  useEffect(() => {
    if (doneOnce.current || (state !== 'active' && state !== 'cancelled')) return;
    doneOnce.current = true;
    onDone();
    toast(state === 'active' ? { tone: 'success', title: `Trip extended. Your new return is ${dayText(end)}.` } : { tone: 'info', title: 'The extension was closed on Wheelbase' });
  }, [state, end, onDone, toast]);
  const reopen = useMutation({
    meta: { silentError: true },
    mutationFn: async () => openInAppBrowser((await wheelbaseApi.payLink(extensionId)).checkoutUrl),
    onSettled: () => void live.refetch(),
    onError: (e) => toast({ tone: 'error', title: errText(e, 'Wheelbase couldn’t open checkout. Please try again.') }),
  });
  return (
    <Box>
      <View style={styles.row} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={c.primary} />
        <Text variant="label" style={{ flex: 1 }}>{live.data && !live.data.checkoutOpen ? 'Checkout done. Confirming your extra days…' : `Finish checkout on Wheelbase to keep the car until ${dayText(end)}.`}</Text>
      </View>
      <View style={styles.actions}>
        <Button title="Open checkout" size="sm" full={false} icon={<ExternalLink size={16} color={c.primaryForeground} />} loading={reopen.isPending} onPress={() => reopen.mutate()} />
        <Button title="Withdraw" size="sm" variant="ghost" full={false} loading={withdrawing} onPress={onWithdraw} />
      </View>
    </Box>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.sm, borderWidth: 1, borderRadius: radius.lg, padding: space.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
