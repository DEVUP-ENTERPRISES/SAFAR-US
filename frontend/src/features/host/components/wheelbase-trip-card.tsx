'use client';

import { useState } from 'react';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, IdCard, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { SectionLabel, RowGroup, Row } from '@/components/ui/rows';
import { useToast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api/types';
import { hostWheelbaseApi, type HostTrip, type WheelbaseClaimStatus } from '../trips.api';

const CLAIM_LABEL: Record<WheelbaseClaimStatus, string> = {
  reported: 'Reported, not filed in Wheelbase yet',
  filed: 'Filed in Wheelbase',
  with_guest_insurer: 'With the guest’s insurer',
  appraised: 'Appraised',
  repaired: 'Repaired',
  closed: 'Closed',
};
const NEXT_STATUS: Partial<Record<WheelbaseClaimStatus, WheelbaseClaimStatus>> = { filed: 'with_guest_insurer', with_guest_insurer: 'appraised', appraised: 'repaired', repaired: 'closed' };
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
// A Captain without the ability for this car simply doesn't see these parts.
const ownerOnly = (e: unknown) => e instanceof ApiError && e.status === 403;

// The Wheelbase side of a host's trip: licence check, rental papers and damage claims.
export function WheelbaseTripCard({ trip }: { trip: HostTrip & { wheelbase: NonNullable<HostTrip['wheelbase']> } }) {
  const id = trip.wheelbase.reservationId;
  const wentAhead = ['in_progress', 'completed'].includes(trip.status) || !!trip.tripId;
  return (
    <>
      <SectionLabel>Booked through Wheelbase</SectionLabel>
      <p className="mb-2 text-sm text-muted-foreground">
        Wheelbase took the payment and the deposit and checks the guest’s licence. Damage and extra costs go to Wheelbase as a claim.
      </p>
      {trip.wheelbase.extensionRequest && <ExtensionRequest bookingId={trip.bookingId} reservationId={id} end={trip.wheelbase.extensionRequest.end} />}
      <Drivers reservationId={id} cleared={trip.wheelbase.licenceCleared} />
      <Papers reservationId={id} />
      {wentAhead && <Claim bookingId={trip.bookingId} reservationId={id} claim={trip.wheelbase.claim} />}
    </>
  );
}

function Drivers({ reservationId, cleared }: { reservationId: string; cleared: boolean | null }) {
  const q = useQuery({ queryKey: ['wb-host-drivers', reservationId], queryFn: () => hostWheelbaseApi.drivers(reservationId), staleTime: 60_000, retry: 1 });
  const summary = cleared === true ? 'Every driver is verified by Wheelbase' : 'Not verified yet. Wheelbase emailed the guest a link; the trip can’t start until it’s done.';
  return (
    <RowGroup>
      <Row icon={<IdCard className={cleared ? 'h-5 w-5 text-success' : 'h-5 w-5 text-warning'} />} title="Driver’s licence" subtitle={summary} value={cleared ? 'Verified' : undefined} />
      {q.isLoading && <div className="p-4"><Skeleton className="h-4 w-1/2" /></div>}
      {q.isError && !ownerOnly(q.error) && <ErrorState message="Driver checks couldn’t load." retry={() => void q.refetch()} />}
      {q.data?.map((d) => (
        <Row key={d.name + d.isRenter} title={d.name} subtitle={d.isRenter ? 'Renter' : 'Extra driver'} value={<span className={d.cleared ? 'text-success' : 'text-warning'}>{d.label}</span>} />
      ))}
    </RowGroup>
  );
}

function Papers({ reservationId }: { reservationId: string }) {
  const q = useQuery({ queryKey: ['wb-host-docs', reservationId], queryFn: () => hostWheelbaseApi.documents(reservationId), staleTime: 5 * 60_000, retry: 1 });
  if (q.isLoading) return <Skeleton className="mt-2 h-10 w-full" />;
  if (q.isError) return ownerOnly(q.error) ? null : <ErrorState message="Rental papers couldn’t load." retry={() => void q.refetch()} />;
  if (!q.data?.length) return <p className="mt-2 text-sm text-muted-foreground">The rental agreement and receipt appear here once Wheelbase issues them.</p>;
  return (
    <ul className="mt-2 flex flex-wrap gap-2">
      {q.data.map((d) => (
        <li key={d.type}>
          <a href={d.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-sm hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <FileText className="h-3.5 w-3.5" aria-hidden />{d.label}
          </a>
        </li>
      ))}
    </ul>
  );
}

function Claim({ bookingId, reservationId, claim }: { bookingId: string; reservationId: string; claim: NonNullable<HostTrip['wheelbase']>['claim'] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState('');
  const [number, setNumber] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: ['host-trip', bookingId] });

  const report = useMutation({
    mutationFn: () => hostWheelbaseApi.reportClaim(reservationId, text.trim()),
    onSuccess: () => { setText(''); refresh(); toast({ tone: 'success', title: 'Damage reported', description: 'File the claim in the Wheelbase dashboard within 48 hours of the return.' }); },
    onError: (e) => toast({ tone: 'error', title: errText(e, 'The report couldn’t be saved. Please try again.') }),
  });
  const update = useMutation({
    mutationFn: (body: { status?: WheelbaseClaimStatus; wheelbaseClaimNumber?: string }) => hostWheelbaseApi.updateClaim(reservationId, body),
    onSuccess: () => { setNumber(''); refresh(); toast({ tone: 'success', title: 'Claim updated' }); },
    onError: (e) => toast({ tone: 'error', title: errText(e, 'The claim couldn’t be updated. Please try again.') }),
  });

  if (!claim) {
    return (
      <div className="mt-4 rounded-lg border border-border bg-card p-4">
        <p className="flex items-center gap-2 font-semibold"><ShieldAlert className="h-4 w-4 text-destructive" aria-hidden />Report damage or extra costs</p>
        <p className="mt-1 text-sm text-muted-foreground">We log it and remind you; the insurance claim itself is filed in the Wheelbase dashboard within 48 hours of the return.</p>
        <Field label="What happened" className="mt-3">
          <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} rows={3} placeholder="e.g. Scrape on the rear bumper, not in the pickup photos" />
        </Field>
        <Button className="mt-3" variant="destructive" disabled={text.trim().length < 5} loading={report.isPending} onClick={() => report.mutate()}>Report damage</Button>
      </div>
    );
  }

  const next = NEXT_STATUS[claim.status];
  return (
    <div className="mt-4 rounded-lg border border-border bg-card p-4">
      <p className="font-semibold">Damage claim: {CLAIM_LABEL[claim.status]}</p>
      <p className="mt-1 text-sm text-muted-foreground">{claim.description}</p>
      {claim.wheelbaseClaimNumber && <p className="mt-1 text-sm">Wheelbase claim number <span className="font-semibold tabular-nums">{claim.wheelbaseClaimNumber}</span></p>}
      {claim.status === 'reported' && (
        <>
          {claim.deadline && <p role="alert" className="mt-2 text-sm text-warning">File it in Wheelbase by {new Date(claim.deadline).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.</p>}
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <Field label="Wheelbase claim number" className="min-w-0 flex-1">
              <Input value={number} onChange={(e) => setNumber(e.target.value)} maxLength={60} />
            </Field>
            <Button disabled={!number.trim()} loading={update.isPending} onClick={() => update.mutate({ status: 'filed', wheelbaseClaimNumber: number.trim() })}>Mark as filed</Button>
          </div>
        </>
      )}
      {next && (
        <Button className="mt-3" variant="outline" loading={update.isPending} onClick={() => update.mutate({ status: next })}>Move to: {CLAIM_LABEL[next]}</Button>
      )}
    </div>
  );
}

function ExtensionRequest({ bookingId, reservationId, end }: { bookingId: string; reservationId: string; end: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const decide = useMutation({
    mutationFn: ({ action, note }: { action: 'done' | 'decline'; note?: string }) => hostWheelbaseApi.decideExtension(reservationId, action, note),
    onSuccess: (_r, { action }) => {
      void qc.invalidateQueries({ queryKey: ['host-trip', bookingId] });
      toast({ tone: 'success', title: action === 'done' ? 'Extension confirmed' : 'Extension declined', description: action === 'done' ? 'The new return date is on the trip.' : 'The guest has been told.' });
    },
    onError: (e) => toast({ tone: 'error', title: errText(e, 'That didn’t go through. Please try again.') }),
  });
  const until = new Date(end).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const onDecline = async () => {
    const { ok, reason } = await confirm({ title: 'Decline the extension?', description: `The guest keeps their original return date.`, confirmLabel: 'Decline', tone: 'destructive', reason: { label: 'Note for the guest (optional)', placeholder: 'e.g. The car is booked right after' } });
    if (ok) decide.mutate({ action: 'decline', note: reason || undefined });
  };
  return (
    <div className="mb-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
      <p className="font-semibold">The guest wants to keep the car until {until}</p>
      <p className="mt-1 text-sm text-muted-foreground">Change the return date in the Wheelbase dashboard (the guest pays the difference there), then confirm here.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button loading={decide.isPending && decide.variables?.action === 'done'} onClick={() => decide.mutate({ action: 'done' })}>I extended it on Wheelbase</Button>
        <Button variant="outline" loading={decide.isPending && decide.variables?.action === 'decline'} onClick={() => void onDecline()}>Decline</Button>
      </div>
    </div>
  );
}
