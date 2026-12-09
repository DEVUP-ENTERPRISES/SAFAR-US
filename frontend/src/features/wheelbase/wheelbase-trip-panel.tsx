'use client';

import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, FileText, IdCard, Loader2, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api/types';
import { MoneyTimeline } from '@/features/insurance/money-timeline';
import { wheelbaseApi } from './api';
import { closeCheckoutTab, openCheckoutTab } from './checkout-tab';
import { WheelbaseExtend } from './wheelbase-extend';

const WAITING_POLL_MS = 4_000;

// The Wheelbase side of a CatoDrive trip: finishing checkout, then the rental papers, licence check and payments.
export function WheelbaseTripPanel({ bookingId, reservationId, status }: { bookingId: string; reservationId: string; status: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const waiting = status === 'pending_payment';
  const live = useQuery({
    queryKey: ['wb-live', reservationId],
    queryFn: () => wheelbaseApi.live(reservationId),
    refetchInterval: waiting ? WAITING_POLL_MS : false,
    refetchIntervalInBackground: waiting,
    retry: 1,
  });
  const trip = live.data;
  const confirmedOnce = useRef(false);

  // Checkout finished in the other tab: refresh the trip here, close that tab and say so once.
  useEffect(() => {
    if (!waiting || !trip || confirmedOnce.current) return;
    if (trip.state === 'active' || (trip.state === 'pending' && !trip.checkoutOpen)) {
      confirmedOnce.current = true;
      closeCheckoutTab();
      void qc.invalidateQueries({ queryKey: ['booking', bookingId] });
      void qc.invalidateQueries({ queryKey: ['bookings'] });
      void qc.invalidateQueries({ queryKey: ['next-step', bookingId] });
      toast(trip.state === 'active' ? { tone: 'success', title: 'You’re booked', description: 'Your confirmation is on its way by email.' } : { tone: 'info', title: 'Request sent', description: 'The host will answer soon. We’ll email you.' });
    }
  }, [waiting, trip, bookingId, qc, toast]);

  const pay = useMutation({
    mutationFn: async (tab: Window | null) => ({ tab, ...(await wheelbaseApi.payLink(reservationId)) }),
    onSuccess: ({ tab, checkoutUrl }) => {
      if (tab && !tab.closed) tab.location.href = checkoutUrl;
      else window.location.assign(checkoutUrl);
    },
    onError: (e, tab) => {
      tab?.close();
      toast({ tone: 'error', title: e instanceof ApiError ? e.message : 'Wheelbase couldn’t open checkout. Please try again.' });
    },
  });

  if (waiting) {
    return (
      <Card id="pay" className="scroll-mt-20 border-primary/30">
        <CardHeader><CardTitle className="flex items-center gap-2 text-xl"><Lock className="h-5 w-5 text-primary" aria-hidden />Finish checkout on Wheelbase</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Your car is held. On Wheelbase, our booking and insurance partner, choose your protection, pay, sign the rental agreement and confirm your license. This page confirms your trip the moment you finish.
          </p>
          <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm font-medium">
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
            {trip?.checkoutOpen === false ? 'Checkout done. Confirming your trip…' : 'Waiting for checkout to finish…'}
          </p>
          <Button loading={pay.isPending} onClick={() => pay.mutate(openCheckoutTab())}>
            <ExternalLink className="h-4 w-4" aria-hidden />Open Wheelbase checkout
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!['pending_approval', 'paid', 'confirmed', 'in_progress', 'completed'].includes(status)) return null;
  const balance = trip?.money?.balanceCents ?? 0;

  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-xl"><FileText className="h-5 w-5 text-primary" aria-hidden />Rental papers and payments</CardTitle></CardHeader>
      <CardContent className="space-y-6">
        {live.isLoading ? (
          <div className="space-y-2" aria-busy="true"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-1/2" /><Skeleton className="h-16 w-full" /></div>
        ) : live.isError || !trip ? (
          <ErrorState message="We couldn’t reach Wheelbase just now." retry={() => void live.refetch()} />
        ) : (
          <>
            <LicenceLine cleared={trip.licenceCleared} />
            <Papers reservationId={reservationId} />
            {trip.moneyEntries.length > 0 && (
              <section aria-labelledby="wb-money" className="space-y-2">
                <h3 id="wb-money" className="text-sm font-semibold">Payments</h3>
                <MoneyTimeline entries={trip.moneyEntries} currency={trip.currency} />
              </section>
            )}
            {trip.canPay && balance > 0 && (
              <Button variant="outline" loading={pay.isPending} onClick={() => pay.mutate(openCheckoutTab())}>
                Pay the remaining {new Intl.NumberFormat('en-US', { style: 'currency', currency: trip.currency }).format(balance / 100)}
              </Button>
            )}
            {['paid', 'confirmed', 'in_progress'].includes(status) && <WheelbaseExtend bookingId={bookingId} trip={trip} />}
            {trip.datesChanged && (
              <p role="alert" className="rounded-sm bg-warning/10 px-3 py-2 text-sm text-warning">The dates on Wheelbase differ from the ones you picked. Check them above, or message us.</p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function LicenceLine({ cleared }: { cleared: boolean | null }) {
  const text = cleared === true ? 'Driver’s license verified' : cleared === false ? 'License check not finished. Wheelbase emailed you a link to finish it before pickup.' : 'License check starts once the trip is confirmed.';
  return (
    <p className="flex items-start gap-2 text-sm">
      <IdCard className={cleared ? 'mt-0.5 h-4 w-4 shrink-0 text-success' : 'mt-0.5 h-4 w-4 shrink-0 text-warning'} aria-hidden />
      <span>{text}</span>
    </p>
  );
}

function Papers({ reservationId }: { reservationId: string }) {
  const docs = useQuery({ queryKey: ['wb-docs', reservationId], queryFn: () => wheelbaseApi.documents(reservationId), staleTime: 5 * 60_000, retry: 1 });
  if (docs.isLoading) return <Skeleton className="h-10 w-full" />;
  if (docs.isError) return <ErrorState message="Your papers couldn’t load." retry={() => void docs.refetch()} />;
  if (!docs.data?.length) return <p className="text-sm text-muted-foreground">Your receipt and rental agreement appear here once Wheelbase issues them.</p>;
  return (
    <ul className="flex flex-wrap gap-2">
      {docs.data.map((d) => (
        <li key={d.type}>
          <a href={d.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-sm hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <FileText className="h-3.5 w-3.5" aria-hidden />{d.label}
          </a>
        </li>
      ))}
    </ul>
  );
}
