'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { AuthGuard } from '@/components/layout/auth-guard';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { ApiError } from '@/lib/api/types';
import { BookingStatusBadge } from '@/features/bookings/components/status-badge';
import { CANCELLABLE, HOST_STARTS, NEXT_STEP, POLICY_LABEL } from '@/features/bookings/status';
import { useMyBookings, useCancelBooking } from '@/features/bookings/hooks';
import { bookingApi } from '@/features/bookings/api';
import { tripApi } from '@/features/trips/api';
import { usePlatformConfig } from '@/features/platform/config';
import { formatMoney, formatDateTime } from '@/lib/utils/format';
import { tripTime } from '@/lib/utils/us-time';

/** What the guest should do or expect next, per status - the "what happens now" of each trip. */

function BookingsList() {
  const router = useRouter();
  const confirm = useConfirm();
  const { data, isLoading, isError, refetch } = useMyBookings('guest');
  const cancel = useCancelBooking();
  // Only a loaded config that says host-only hides the guest's own start.
  const hostOnlyStart = usePlatformConfig().data?.handover?.hostOnlyStart === true;
  const [previewing, setPreviewing] = useState<string | null>(null);
  const startTrip = useMutation({
    mutationFn: (bookingId: string) => tripApi.start(bookingId),
    onSuccess: (trip) => router.push(`/trips/${trip._id}`),
    // Pickup photos are taken from the booking page, so send them there instead of leaving a bare error.
    onError: (err, bookingId) => {
      if (err instanceof ApiError && err.code === 'PRE_PHOTOS_REQUIRED') router.push(`/bookings/${bookingId}`);
    },
  });

  if (isLoading)
    return (
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-24 w-full" />
        ))}
      </div>
    );
  if (isError) return <ErrorState message="Couldn't load your trips." retry={() => refetch()} />;
  if (!data || data.length === 0)
    return <EmptyState title="No trips yet" description="Book a vehicle to see it here." />;


  return (
    <div className="space-y-3">
      {data.map((b) => (
        <Card key={b._id}>
          <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
            <button onClick={() => router.push(`/bookings/${b._id}`)} className="min-w-0 text-start">
              <div className="flex items-center gap-2">
                <span className="font-semibold hover:text-primary hover:underline">{b.code}</span>
                <BookingStatusBadge status={b.status} />
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Pick-up {formatDateTime(b.period.start)} → Return {formatDateTime(b.period.end)}
              </p>
              {NEXT_STEP[b.status] && (
                <p className="mt-1 text-sm font-medium text-primary">{NEXT_STEP[b.status]}</p>
              )}
              {b.status === 'paid' && (hostOnlyStart || (startTrip.error instanceof ApiError && startTrip.error.code === 'HOST_ONLY_START')) && (
                <p className="mt-1 text-sm text-muted-foreground">{HOST_STARTS}</p>
              )}
              {b.status === 'paid' && startTrip.variables === b._id && startTrip.error instanceof ApiError && startTrip.error.code !== 'HOST_ONLY_START' && startTrip.error.code !== 'PRE_PHOTOS_REQUIRED' && (
                <p className="mt-1 text-sm text-destructive">{startTrip.error.message}</p>
              )}
            </button>
            <div className="flex flex-col items-end gap-1">
              <button
                onClick={() => router.push(`/bookings/${b._id}/receipt`)}
                className="font-semibold hover:text-primary hover:underline"
                title="View receipt"
              >
                {formatMoney(b.priceBreakdown.total)}
              </button>
              <div className="flex items-center gap-1">
                {b.status === 'pending_payment' && b.paymentProvider !== 'wheelbase' && (
                  <Button size="sm" onClick={() => router.push(`/bookings/${b._id}#pay`)}>
                    Complete payment
                  </Button>
                )}
                {b.status === 'paid' && !hostOnlyStart && (
                  <Button size="sm" loading={startTrip.isPending} onClick={() => startTrip.mutate(b._id)}>
                    Start trip
                  </Button>
                )}
                {b.status === 'in_progress' && b.tripId && (
                  <Button size="sm" onClick={() => router.push(`/trips/${b.tripId}`)}>
                    Open trip
                  </Button>
                )}
                {['completed', 'cancelled'].includes(b.status) && (
                  <Button size="sm" variant="outline" onClick={() => router.push(`/vehicles/${b.vehicleId}`)}>
                    Book again
                  </Button>
                )}
                {CANCELLABLE.includes(b.status) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    loading={cancel.isPending || previewing === b._id}
                    onClick={async () => {
                      // Fetch the exact refund first, the way Turo does - a
                      // guest deciding whether to eat a loss deserves the real
                      // number, not "it depends on the policy".
                      setPreviewing(b._id);
                      let desc: ReactNode =
                        'This cannot be undone — you would need to rebook.';
                      try {
                        const p = await bookingApi.cancellationPreview(b._id);
                        const policyLabel = POLICY_LABEL[p.policy];
                        desc = (
                          <span className="block space-y-1.5">
                            <span className="block">
                              You paid <b>{formatMoney(p.total)}</b>.{' '}
                              {p.isFullRefund ? (
                                <>You’ll be refunded the <b>full {formatMoney(p.refund)}</b>.</>
                              ) : p.refund.amount > 0 ? (
                                <>You’ll be refunded <b>{formatMoney(p.refund)}</b> — {formatMoney(p.nonRefundable)} is non-refundable under this host’s {policyLabel.toLowerCase()} policy.</>
                              ) : (
                                <>This is <b>non-refundable</b> under this host’s {policyLabel.toLowerCase()} policy.</>
                              )}
                            </span>
                            {p.fullRefundUntil && !p.isFullRefund && (
                              <span className="block text-xs text-muted-foreground">
                                A full refund was available until {tripTime(p.fullRefundUntil)}.
                              </span>
                            )}
                            <span className="block text-xs text-muted-foreground">This cannot be undone — you would need to rebook.</span>
                          </span>
                        );
                      } catch {
                        /* fall back to the generic copy if the preview fails */
                      } finally {
                        setPreviewing(null);
                      }

                      const { ok, reason } = await confirm({
                        title: `Cancel trip ${b.code}?`,
                        description: desc,
                        confirmLabel: 'Cancel trip',
                        tone: 'destructive',
                        reason: { label: 'Reason for canceling', placeholder: 'e.g. Plans changed', required: true },
                      });
                      if (ok) cancel.mutate({ id: b._id, reason });
                    }}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export default function BookingsPage() {
  return (
    <AuthGuard>
      <div className="space-y-6">
        <h1 className="display text-display-sm">Your trips</h1>
        <BookingsList />
      </div>
    </AuthGuard>
  );
}
