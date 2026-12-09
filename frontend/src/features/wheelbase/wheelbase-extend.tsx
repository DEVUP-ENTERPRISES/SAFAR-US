'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, ExternalLink, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { usePlatformConfig } from '@/features/platform/config';
import { ApiError } from '@/lib/api/types';
import { priceBeforeProtection, wheelbaseApi, type WbTrip } from './api';
import { closeCheckoutTab, goToCheckout, openCheckoutTab } from './checkout-tab';

const POLL_MS = 5_000;
const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

// More days on a confirmed Wheelbase trip: a second Wheelbase booking paid at checkout, or the host's answer when Wheelbase can't book it.
export function WheelbaseExtend({ bookingId, trip }: { bookingId: string; trip: WbTrip }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const ext = trip.extension;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['wb-live', trip.id] });
    void qc.invalidateQueries({ queryKey: ['booking', bookingId] });
    void qc.invalidateQueries({ queryKey: ['next-step', bookingId] });
  };

  const withdraw = useMutation({
    mutationFn: () => wheelbaseApi.withdrawExtension(trip.id),
    onSuccess: () => { refresh(); toast({ tone: 'success', title: 'Extension withdrawn' }); },
    onError: (e) => toast({ tone: 'error', title: errText(e, 'That didn’t go through. Please try again.') }),
  });

  if (ext?.status === 'booked' && ext.bookingId) return <ExtensionCheckout extensionId={ext.bookingId} end={ext.end} onDone={refresh} onWithdraw={() => withdraw.mutate()} withdrawing={withdraw.isPending} />;
  if (ext?.status === 'requested') {
    return (
      <Box>
        <p className="text-sm">You asked to keep the car until <b>{dayText(ext.end)}</b>. The host changes it on Wheelbase, and you pay the difference there. We’ll email you.</p>
        <Button size="sm" variant="ghost" loading={withdraw.isPending} onClick={() => withdraw.mutate()}>Withdraw</Button>
      </Box>
    );
  }
  return (
    <Box>
      {ext?.status === 'done' && <p className="text-sm text-success">Trip extended to {dayText(ext.end)}.</p>}
      {ext?.status === 'declined' && <p className="text-sm text-muted-foreground">Your extension to {dayText(ext.end)} wasn’t possible{ext.note ? `: ${ext.note}` : '.'}</p>}
      {trip.canExtend && (open
        ? <ExtendForm trip={trip} onClose={() => setOpen(false)} onPlaced={() => { setOpen(false); refresh(); }} />
        : <Button size="sm" variant="outline" onClick={() => setOpen(true)}><CalendarPlus className="h-4 w-4" aria-hidden />Extend trip</Button>)}
    </Box>
  );
}

function Box({ children }: { children: React.ReactNode }) {
  return <section aria-label="Extend your trip" className="space-y-2 rounded-lg border border-border p-4">{children}</section>;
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
  const go = useMutation({
    mutationFn: (_tab: Window | null) => wheelbaseApi.extend(trip.id, end, terms?.termsVersion ?? ''),
    onSuccess: (r, tab) => {
      if (r.checkoutUrl) goToCheckout(tab, r.checkoutUrl, '', () => undefined);
      else {
        tab?.close();
        toast({ tone: 'success', title: 'Extension asked', description: 'The host will answer soon. We’ll email you.' });
      }
      onPlaced();
    },
    onError: (e, tab) => { tab?.close(); toast({ tone: 'error', title: errText(e, 'Your extension couldn’t be placed. Please try again.') }); },
  });
  const usd = (c: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: trip.currency || 'USD' }).format(c / 100);

  if (opts.isLoading) return <Skeleton className="h-10 w-full" />;
  if (opts.isError) return <p role="alert" className="text-sm text-destructive">{errText(opts.error, 'The car’s calendar couldn’t be read. Please try again.')}</p>;
  if (!opts.data?.canExtend || !latest) return <p className="text-sm text-muted-foreground">{opts.data?.reason ?? 'This trip can’t be extended.'}</p>;
  const minEnd = new Date(Date.parse(`${current}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid && (agreed || !terms?.termsVersion)) go.mutate(openCheckoutTab()); }}>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="wb-new-end" className="text-sm text-muted-foreground">New return</label>
        <Input id="wb-new-end" type="date" min={minEnd} max={latest} value={end} onChange={(e) => setEnd(e.target.value)} className="h-9 w-44" />
        <span className="text-xs text-muted-foreground">Latest {dayText(latest)}</span>
      </div>
      {valid && (quote.isFetching
        ? <Skeleton className="h-5 w-56" />
        : quote.isError
          ? <p role="alert" className="text-sm text-destructive">{errText(quote.error, 'The price couldn’t be worked out.')}</p>
          : quote.data && <p className="text-sm">Extra days: <span className="font-semibold tabular-nums">{usd(priceBeforeProtection(quote.data))}</span> before protection. You choose protection and pay on Wheelbase, like your first booking.</p>)}
      {terms?.termsVersion && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>I agree to the CatoDrive <a href={terms.termsUrl} target="_blank" rel="noreferrer" className="underline">Terms &amp; Conditions</a>.</span>
        </label>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={go.isPending} disabled={!valid || (!!terms?.termsVersion && !agreed) || quote.isFetching}>Extend and pay</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}

function ExtensionCheckout({ extensionId, end, onDone, onWithdraw, withdrawing }: { extensionId: string; end: string; onDone: () => void; onWithdraw: () => void; withdrawing: boolean }) {
  const toast = useToast();
  const doneOnce = useRef(false);
  const live = useQuery({
    queryKey: ['wb-live', extensionId],
    queryFn: () => wheelbaseApi.live(extensionId),
    refetchInterval: (q) => (q.state.data?.state === 'active' || q.state.data?.state === 'cancelled' ? false : POLL_MS),
    refetchIntervalInBackground: true,
  });
  const state = live.data?.state;
  useEffect(() => {
    if (doneOnce.current || (state !== 'active' && state !== 'cancelled')) return;
    doneOnce.current = true;
    closeCheckoutTab();
    onDone();
    toast(state === 'active' ? { tone: 'success', title: 'Trip extended', description: `Your new return is ${dayText(end)}.` } : { tone: 'info', title: 'The extension was closed on Wheelbase' });
  }, [state, end, onDone, toast]);
  const reopen = useMutation({
    mutationFn: async (tab: Window | null) => ({ tab, ...(await wheelbaseApi.payLink(extensionId)) }),
    onSuccess: ({ tab, checkoutUrl }) => goToCheckout(tab, checkoutUrl, '', () => undefined),
    onError: (e, tab) => { tab?.close(); toast({ tone: 'error', title: errText(e, 'Wheelbase couldn’t open checkout. Please try again.') }); },
  });
  return (
    <Box>
      <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm font-medium">
        <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
        {live.data && !live.data.checkoutOpen ? 'Checkout done. Confirming your extra days…' : `Finish checkout on Wheelbase to keep the car until ${dayText(end)}.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" loading={reopen.isPending} onClick={() => reopen.mutate(openCheckoutTab())}><ExternalLink className="h-4 w-4" aria-hidden />Open checkout</Button>
        <Button size="sm" variant="ghost" loading={withdrawing} onClick={onWithdraw}>Withdraw</Button>
      </div>
    </Box>
  );
}
