'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Landmark, PauseCircle } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api/types';
import { formatDateTime, formatMoney } from '@/lib/utils/format';
import { depositsApi } from './deposits-api';

/** The guest's deposit for the host or CatoDrive: when it frees itself, and a stop for a car that came back damaged. */
export function DepositHoldControl({ bookingId, viewer }: { bookingId: string; viewer: 'host' | 'staff' }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const toast = useToast();
  const q = useQuery({ queryKey: ['deposit', bookingId], queryFn: () => depositsApi.get(bookingId), retry: false });
  const done = () => void qc.invalidateQueries({ queryKey: ['deposit', bookingId] });
  const fail = (e: unknown) => toast({ tone: 'error', title: e instanceof ApiError && e.status !== 500 ? e.message : 'That didn’t go through. Try again.' });
  const hold = useMutation({
    meta: { silentError: true },
    mutationFn: (reason: string) => depositsApi.hold(bookingId, reason),
    onSuccess: () => { toast({ tone: 'success', title: 'Deposit release stopped', description: viewer === 'host' ? 'It stays on the guest’s card. File a damage claim from this trip so CatoDrive can assess it.' : 'It stays on the guest’s card until you resume or settle it.' }); done(); },
    onError: fail,
  });
  const resume = useMutation({
    meta: { silentError: true },
    mutationFn: () => depositsApi.resume(bookingId),
    onSuccess: () => { toast({ tone: 'success', title: 'Automatic release is back on' }); done(); },
    onError: fail,
  });

  if (q.isLoading) return <Skeleton className="h-24 w-full" />;
  const d = q.data;
  if (q.isError || !d || !d.held || !d.amount) return null;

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
      <CardContent className="flex flex-wrap items-start justify-between gap-3 py-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-semibold">
            {d.onHold ? <PauseCircle className="h-5 w-5 text-warning" aria-hidden /> : <Landmark className="h-5 w-5 text-primary" aria-hidden />}
            Security deposit <span className="tabular-nums">{formatMoney(d.amount)}</span>
          </p>
          {d.onHold ? (
            <p className="mt-1 text-sm text-muted-foreground">
              Release stopped {d.onHold.byHost ? 'by the host' : 'by CatoDrive'} on {formatDateTime(d.onHold.at)}: {d.onHold.reason}
            </p>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">
              Held on the guest’s card. Released automatically{d.releasesAt ? ` on ${formatDateTime(d.releasesAt)}` : ' after the trip'} unless you stop it.
            </p>
          )}
        </div>
        {d.onHold ? (
          <Button size="sm" variant="outline" loading={resume.isPending} onClick={() => resume.mutate()}>Resume release</Button>
        ) : (
          <Button size="sm" variant="outline" loading={hold.isPending} onClick={() => void onStop()}>Stop release</Button>
        )}
      </CardContent>
    </Card>
  );
}
