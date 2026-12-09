import { useEffect, useRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, FileText, IdCard, Lock } from 'lucide-react-native';
import { Button, Card, ErrorState, Skeleton, Text, useTheme, useToast, radius, space } from '@catodrive/ui';
import { openInAppBrowser } from '@catodrive/core';
import { wheelbaseApi } from '@catodrive/core/web/features/wheelbase/api';
import { moneyStatus, usd, type MoneyEntryView } from '@catodrive/core/web/features/insurance/money-entry';
import { ApiError } from '@catodrive/core/web/lib/api/types';
import { WheelbaseExtend } from './WheelbaseExtend';

const WAITING_POLL_MS = 4_000;
const SHOWN = ['pending_approval', 'paid', 'confirmed', 'in_progress', 'completed'];

export function WheelbaseTripCard({ bookingId, reservationId, status }: { bookingId: string; reservationId: string; status: string }) {
  const { c } = useTheme();
  const qc = useQueryClient();
  const toast = useToast();
  const waiting = status === 'pending_payment';
  const live = useQuery({
    queryKey: ['wb-live', reservationId],
    queryFn: () => wheelbaseApi.live(reservationId),
    refetchInterval: waiting ? WAITING_POLL_MS : false,
    retry: 1,
  });
  const trip = live.data;
  const confirmedOnce = useRef(false);

  useEffect(() => {
    if (!waiting || !trip || confirmedOnce.current) return;
    if (trip.state === 'active' || (trip.state === 'pending' && !trip.checkoutOpen)) {
      confirmedOnce.current = true;
      void qc.invalidateQueries({ queryKey: ['booking', bookingId] });
      void qc.invalidateQueries({ queryKey: ['bookings'] });
      toast(trip.state === 'active' ? { tone: 'success', title: 'You’re booked. Your confirmation is on its way by email.' } : { tone: 'info', title: 'Request sent. The host will answer soon.' });
    }
  }, [waiting, trip, bookingId, qc, toast]);

  const pay = useMutation({
    meta: { silentError: true },
    mutationFn: async () => {
      const { checkoutUrl } = await wheelbaseApi.payLink(reservationId);
      await openInAppBrowser(checkoutUrl);
    },
    onSettled: () => void live.refetch(),
    onError: (e) => toast({ tone: 'error', title: e instanceof ApiError ? e.message : 'Wheelbase couldn’t open checkout. Please try again.' }),
  });

  if (waiting) {
    return (
      <Card style={{ borderColor: c.primary }}>
        <View style={styles.row}>
          <Lock size={18} color={c.primary} />
          <Text variant="heading" style={{ flex: 1 }}>Finish checkout on Wheelbase</Text>
        </View>
        <Text tone="muted" style={{ marginTop: space.sm }}>
          Your car is held. On Wheelbase, our booking and insurance partner, choose your protection, pay, sign the rental agreement and confirm your license. This screen confirms your trip the moment you finish.
        </Text>
        <View style={[styles.row, { marginVertical: space.md }]} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={c.primary} />
          <Text variant="label">{trip?.checkoutOpen === false ? 'Checkout done. Confirming your trip…' : 'Waiting for checkout to finish…'}</Text>
        </View>
        <Button title="Open Wheelbase checkout" icon={<ExternalLink size={18} color={c.primaryForeground} />} loading={pay.isPending} onPress={() => pay.mutate()} />
      </Card>
    );
  }

  if (!SHOWN.includes(status)) return null;
  const balance = trip?.money?.balanceCents ?? 0;

  return (
    <Card>
      <View style={[styles.row, { marginBottom: space.md }]}>
        <FileText size={18} color={c.primary} />
        <Text variant="heading">Rental papers and payments</Text>
      </View>
      {live.isPending ? (
        <View style={{ gap: space.sm }}><Skeleton height={16} width="70%" /><Skeleton height={16} width="50%" /><Skeleton height={64} /></View>
      ) : live.isError || !trip ? (
        <ErrorState message="We couldn’t reach Wheelbase just now." onRetry={() => void live.refetch()} />
      ) : (
        <View style={{ gap: space.lg }}>
          <LicenceLine cleared={trip.licenceCleared} />
          <Papers reservationId={reservationId} />
          {trip.moneyEntries.length > 0 ? (
            <View style={{ gap: space.sm }}>
              <Text variant="label">Payments</Text>
              <MoneyList entries={trip.moneyEntries} currency={trip.currency} />
            </View>
          ) : null}
          {trip.canPay && balance > 0 ? <Button title={`Pay the remaining ${usd(balance, trip.currency)}`} variant="outline" loading={pay.isPending} onPress={() => pay.mutate()} /> : null}
          {['paid', 'confirmed', 'in_progress'].includes(status) ? <WheelbaseExtend bookingId={bookingId} trip={trip} /> : null}
          {trip.datesChanged ? (
            <View style={[styles.note, { backgroundColor: c.warningSoft }]} accessibilityRole="alert">
              <Text variant="caption" tone="warning">The dates on Wheelbase differ from the ones you picked. Check them above, or message us.</Text>
            </View>
          ) : null}
        </View>
      )}
    </Card>
  );
}

function LicenceLine({ cleared }: { cleared: boolean | null }) {
  const { c } = useTheme();
  const text = cleared === true ? 'Driver’s license verified' : cleared === false ? 'License check not finished. Wheelbase emailed you a link to finish it before pickup.' : 'License check starts once the trip is confirmed.';
  return (
    <View style={[styles.row, { alignItems: 'flex-start' }]}>
      <IdCard size={18} color={cleared ? c.success : c.warning} />
      <Text style={{ flex: 1 }}>{text}</Text>
    </View>
  );
}

function Papers({ reservationId }: { reservationId: string }) {
  const { c } = useTheme();
  const docs = useQuery({ queryKey: ['wb-docs', reservationId], queryFn: () => wheelbaseApi.documents(reservationId), staleTime: 5 * 60_000, retry: 1 });
  if (docs.isPending) return <Skeleton height={40} />;
  if (docs.isError) return <ErrorState message="Your papers couldn’t load." onRetry={() => void docs.refetch()} />;
  if (!docs.data?.length) return <Text variant="caption" tone="muted">Your receipt and rental agreement appear here once Wheelbase issues them.</Text>;
  return (
    <View style={styles.wrap}>
      {docs.data.map((d) => (
        <Pressable
          key={d.type}
          accessibilityRole="link"
          accessibilityLabel={`Open ${d.label}`}
          onPress={() => void openInAppBrowser(d.url)}
          android_ripple={{ color: 'rgba(0,0,0,0.06)' }}
          style={[styles.pill, { borderColor: c.border }]}
          hitSlop={4}
        >
          <FileText size={14} color={c.foreground} />
          <Text variant="label">{d.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const giveBack = (k: MoneyEntryView['kind']) => k === 'refund' || k === 'deposit_release';

function MoneyList({ entries, currency }: { entries: MoneyEntryView[]; currency: string }) {
  const { c } = useTheme();
  return (
    <View style={[styles.list, { borderColor: c.border }]}>
      {entries.map((e, i) => {
        const s = moneyStatus(e, currency);
        return (
          <View key={`${e.kind}-${e.id}`} style={[styles.entry, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}>
            <View style={{ flex: 1 }}>
              <Text variant="label">{e.label}</Text>
              <Text variant="caption" tone={s.tone}>{s.text}{e.card ? ` · ${e.card}` : ''}</Text>
            </View>
            <Text variant="label" tone={giveBack(e.kind) ? 'success' : e.scheduled ? 'muted' : 'default'} style={styles.amount}>
              {giveBack(e.kind) ? '↩ ' : ''}{usd(e.amountCents, currency)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  pill: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, borderWidth: 1, borderRadius: radius.pill },
  list: { borderWidth: 1, borderRadius: radius.md },
  entry: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm },
  amount: { fontVariant: ['tabular-nums'] },
  note: { borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
});
