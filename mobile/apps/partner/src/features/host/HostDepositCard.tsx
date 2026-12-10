import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, PauseCircle, ShieldCheck } from 'lucide-react-native';
import { Button, Card, Text, space, useConfirm, useTheme, useToast } from '@catodrive/ui';
import { depositsApi } from '@catodrive/core/web/features/payments/deposits-api';
import { ApiError } from '@catodrive/core/web/lib/api/types';
import { formatDateTime, formatMoney } from '@catodrive/core/web/lib/utils/format';

/** The guest's security deposit as the host sees it: held or not, when it frees itself, and a stop for damage. */
export function HostDepositCard({ bookingId, finished = false }: { bookingId: string; finished?: boolean }) {
  const { c } = useTheme();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const toast = useToast();
  const q = useQuery({ queryKey: ['deposit', bookingId], queryFn: () => depositsApi.get(bookingId), retry: false });
  const done = () => void qc.invalidateQueries({ queryKey: ['deposit', bookingId] });
  const fail = (e: unknown) => toast({ tone: 'error', title: e instanceof ApiError && e.status !== 500 ? e.message : 'That didn’t go through. Try again.' });
  const hold = useMutation({
    mutationFn: (reason: string) => depositsApi.hold(bookingId, reason),
    onSuccess: () => { toast({ tone: 'success', title: 'Deposit release stopped. File a damage claim from this trip.' }); done(); },
    onError: fail,
  });
  const resume = useMutation({
    mutationFn: () => depositsApi.resume(bookingId),
    onSuccess: () => { toast({ tone: 'success', title: 'Automatic release is back on' }); done(); },
    onError: fail,
  });
  const d = q.data;
  if (!d || d.enabled === false || !d.amount || d.amount.amount <= 0) return null;

  const onStop = async () => {
    const { ok, reason } = await confirm({
      title: 'Stop the deposit release?',
      description: 'The deposit stays on the guest’s card instead of being released automatically. Use this when the car came back damaged or something is missing, then file a claim with photos. Card holds expire about 7 days after they are placed, so act quickly.',
      confirmLabel: 'Stop release',
      reason: { label: 'What happened (the guest sees this)', placeholder: 'e.g. New scratch on the rear bumper', required: true },
    });
    if (ok) hold.mutate(reason);
  };

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        {d.onHold ? <PauseCircle size={18} color={c.warning} /> : d.held ? <ShieldCheck size={18} color={c.success} /> : <Lock size={18} color={c.mutedForeground} />}
        <Text variant="heading">Security deposit {formatMoney(d.amount)}</Text>
      </View>
      <Text variant="caption" tone="muted" style={{ marginTop: space.sm }}>
        {d.onHold
          ? `Release stopped ${d.onHold.byHost ? 'by you' : 'by CatoDrive'} on ${formatDateTime(d.onHold.at)}: ${d.onHold.reason}`
          : d.held && finished
            ? `Held on the guest’s card. Released automatically${d.releasesAt ? ` on ${formatDateTime(d.releasesAt)}` : ' after the trip'} unless you stop it.`
            : d.held
              ? 'Held on the guest’s card. You can start the trip.'
              : 'Not held yet. With a saved card it is held automatically when you start the trip; otherwise the guest places it from their booking, and is alerted if you try to start without it.'}
      </Text>
      {d.held && finished ? (
        <View style={{ marginTop: space.sm, alignItems: 'flex-start' }}>
          {d.onHold
            ? <Button title="Resume release" variant="outline" size="sm" full={false} loading={resume.isPending} onPress={() => resume.mutate()} />
            : <Button title="Stop release" variant="outline" size="sm" full={false} loading={hold.isPending} onPress={() => void onStop()} />}
        </View>
      ) : null}
    </Card>
  );
}
