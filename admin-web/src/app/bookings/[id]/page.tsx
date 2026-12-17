'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, BadgeCheck, Car, CreditCard, History, IdCard, Lock, Receipt, User } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { DepositHoldControl } from '@/features/payments/deposit-hold-control';
import { TimedViewer } from '@/components/secure/timed-viewer';
import { BookingStatusBadge } from '@/features/bookings/components/status-badge';
import { STATUS_LABEL } from '@/features/bookings/status';
import { adminApi, type AdminBookingOverview, type AdminChargeRequest } from '@/features/admin/api';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api/types';
import { formatDate, formatDateRange, formatDateTime, formatMoney, formatDay } from '@/lib/utils/format';
import { adminPath } from '@/lib/admin-path';
import { saveFile } from '@/lib/utils/save-file';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

const ID_STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'destructive' | 'muted' }> = {
  approved: { label: 'ID verified', tone: 'success' },
  pending: { label: 'ID check pending', tone: 'warning' },
  rejected: { label: 'ID check failed', tone: 'destructive' },
  not_started: { label: 'No ID check', tone: 'muted' },
};
const PAYMENT_TYPE: Record<string, string> = { booking: 'Trip payment', deposit: 'Security deposit', charge: 'Extra charge', topup: 'Wallet top-up' };
const PAYMENT_TONE: Record<string, 'success' | 'warning' | 'destructive' | 'muted' | 'default'> = {
  succeeded: 'success', authorized: 'warning', requires_action: 'warning', pending: 'warning', partially_refunded: 'warning', refunded: 'muted', cancelled: 'muted', failed: 'destructive',
};
const CANCELLED_BY: Record<string, string> = { guest: 'the guest', host: 'the host', admin: 'staff', system: 'CatoDrive (automatic)' };
const statusLabel = (s: string) => (STATUS_LABEL as Record<string, string>)[s] ?? s.replace(/_/g, ' ');

function Line({ label, value, strong }: { label: string; value?: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className={`min-w-0 break-words text-end ${strong ? 'font-semibold' : 'font-medium'} [overflow-wrap:anywhere]`}>{value ?? '-'}</span>
    </div>
  );
}

function Section({ icon, title, children, className }: { icon: React.ReactNode; title: string; children: React.ReactNode; className?: string }) {
  return (
    <Card className={`min-w-0 ${className ?? ''}`}>
      <CardHeader className="p-5 pb-2 sm:p-6 sm:pb-2">
        <CardTitle className="flex items-center gap-2 text-base">{icon}{title}</CardTitle>
      </CardHeader>
      <CardContent className="p-5 pt-0 sm:p-6 sm:pt-0">{children}</CardContent>
    </Card>
  );
}

const money = (m?: { amount: number; currency: string } | null) => (m && m.amount ? formatMoney(m) : undefined);

function MoneyCard({ o }: { o: AdminBookingOverview }) {
  const p = o.price;
  if (!p) return null;
  return (
    <Section icon={<Receipt className="h-4 w-4 text-primary" aria-hidden />} title="Price">
      <Line label={`${p.days} ${p.days === 1 ? 'day' : 'days'}`} value={money(p.base)} />
      {p.discount?.amount ? <Line label="Discount" value={`−${formatMoney(p.discount)}`} /> : null}
      {money(p.cleaningFee) && <Line label="Cleaning" value={money(p.cleaningFee)} />}
      {money(p.delivery) && <Line label="Delivery" value={money(p.delivery)} />}
      {money(p.addOnsTotal) && <Line label="Extras" value={money(p.addOnsTotal)} />}
      {money(p.protection) && <Line label={`Protection${p.protectionPlan ? ` (${p.protectionPlan})` : ''}`} value={money(p.protection)} />}
      {money(p.serviceFee) && <Line label="Service fee" value={money(p.serviceFee)} />}
      {money(p.taxTotal ?? p.tax) && <Line label="Taxes" value={money(p.taxTotal ?? p.tax)} />}
      <div className="mt-1 border-t border-border pt-1">
        <Line label="Guest total" value={money(p.total) ?? formatMoney(p.total)} strong />
        <Line label="Host earns" value={formatMoney(p.hostEarnings)} />
        <Line label="CatoDrive commission" value={formatMoney(p.commission)} />
      </div>
    </Section>
  );
}

const CLAIM_STATUS: Record<string, string> = { reported: 'Reported, not filed yet', filed: 'Filed in Wheelbase', with_guest_insurer: 'With the guest’s insurer', appraised: 'Appraised', repaired: 'Repaired', closed: 'Closed' };

// Wheelbase took the payment and holds the deposit on these trips, so its side replaces the Stripe card.
function WheelbaseCard({ wb, currency }: { wb: NonNullable<AdminBookingOverview['wheelbase']>; currency: string }) {
  const usd = (cents: number) => formatMoney({ amount: cents, currency });
  return (
    <Section icon={<CreditCard className="h-4 w-4 text-primary" aria-hidden />} title="Paid on Wheelbase">
      <Line label="Wheelbase booking" value={<Link className="font-mono text-primary hover:underline" href={adminPath('insurance')}>#{wb.reservationId}</Link>} />
      <Line label="Wheelbase status" value={wb.status ? wb.status.replace(/_/g, ' ') : 'Not read yet'} />
      {wb.money ? (
        <>
          <Line label="Paid" value={usd(wb.money.paidCents)} strong />
          {wb.money.balanceCents > 0 && <Line label="Still owed" value={usd(wb.money.balanceCents)} />}
          {wb.money.refundedCents > 0 && <Line label="Refunded" value={usd(wb.money.refundedCents)} />}
          {wb.money.payoutCents > 0 && <Line label="Paid out to the fleet" value={usd(wb.money.payoutCents)} />}
        </>
      ) : (
        <p className="py-2 text-sm text-muted-foreground">No payment read from Wheelbase yet.</p>
      )}
      <Line label="Deposit" value={wb.deposit ? `${usd(wb.deposit.amountCents)}, ${wb.deposit.status.replace(/_/g, ' ')}${wb.deposit.claimedCents ? ` (${usd(wb.deposit.claimedCents)} claimed)` : ''}` : 'None held'} />
      <Line label="License check" value={wb.licenceCleared === true ? 'Every driver verified' : wb.licenceCleared === false ? 'Not finished' : 'Not read yet'} />
      {wb.claim && <Line label="Damage claim" value={`${CLAIM_STATUS[wb.claim.status] ?? wb.claim.status}${wb.claim.wheelbaseClaimNumber ? ` · #${wb.claim.wheelbaseClaimNumber}` : ''}`} />}
    </Section>
  );
}

function PaymentsCard({ o }: { o: AdminBookingOverview }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const toast = useToast();
  const release = useMutation({
    meta: { silentError: true },
    mutationFn: (reason: string) => adminApi.releaseDeposit(o.booking.id, reason),
    onSuccess: (r) => {
      toast(r.released ? { tone: 'success', title: 'Deposit released', description: 'The hold is canceled; the guest’s bank frees it in a few days.' } : { tone: 'error', title: 'Nothing to release', description: 'The deposit was already released or taken.' });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ tone: 'error', title: e instanceof ApiError ? (e.status === 403 ? 'Your role can’t release deposits.' : e.message) : 'That didn’t go through. Try again.' }),
  });
  const waiver = o.booking.depositWaiver;
  const finished = ['completed', 'cancelled', 'cancelled_guest', 'cancelled_host', 'cancelled_system', 'declined', 'expired'].includes(o.booking.status);
  const waive = useMutation({
    meta: { silentError: true },
    mutationFn: async (reason: string | null): Promise<{ waived: boolean; released?: boolean }> => (reason === null ? adminApi.unwaiveDeposit(o.booking.id) : adminApi.waiveDeposit(o.booking.id, reason)),
    onSuccess: (r) => {
      toast({ tone: 'success', title: r.waived ? 'No deposit for this booking' : 'Deposit needed again', description: r.waived && r.released ? 'The hold already placed was released.' : undefined });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ tone: 'error', title: e instanceof ApiError ? (e.status === 403 ? 'Your role can’t change deposits.' : e.message) : 'That didn’t go through. Try again.' }),
  });
  const onWaive = async () => {
    const { ok, reason } = await confirm({
      title: 'No deposit for this booking?',
      description: 'The trip can start without a security deposit, and any hold already placed is released. Damage or extra charges then go to the guest’s card directly.',
      confirmLabel: 'Set to no deposit',
      reason: { label: 'Reason (recorded)', placeholder: 'e.g. CatoDrive staff booking', required: true },
    });
    if (ok) waive.mutate(reason);
  };
  const onRelease = async () => {
    const { ok, reason } = await confirm({
      title: 'Release the deposit now?',
      description: 'This cancels the hold on the guest’s card straight away instead of waiting for the automatic release. It can’t be undone, so any damage or extra charge can no longer come from the deposit.',
      confirmLabel: 'Release deposit',
      reason: { label: 'Reason (recorded)', placeholder: 'e.g. Returned clean, released after 1 day', required: true },
    });
    if (ok) release.mutate(reason);
  };
  return (
    <Section icon={<CreditCard className="h-4 w-4 text-primary" aria-hidden />} title="Payments">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-subtle p-2.5 text-sm">
        {waiver ? (
          <>
            <span className="min-w-0"><span className="font-medium">No deposit for this booking</span><span className="block text-xs text-muted-foreground">{waiver.reason} · {formatDateTime(waiver.at)}</span></span>
            {!finished && <Button size="sm" variant="ghost" loading={waive.isPending} onClick={() => waive.mutate(null)}>Require deposit</Button>}
          </>
        ) : (
          <>
            <span className="text-muted-foreground">Security deposit applies</span>
            {!finished && <Button size="sm" variant="outline" loading={waive.isPending} onClick={() => void onWaive()}>No deposit</Button>}
          </>
        )}
      </div>
      <div className="mb-2"><DepositHoldControl bookingId={o.booking.id} viewer="staff" /></div>
      {!o.payments.length && <p className="text-sm text-muted-foreground">No payments yet.</p>}
      <ul className="divide-y divide-border">
        {o.payments.map((pay) => (
          <li key={pay.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm">
            <div className="min-w-0">
              <p className="font-medium">{PAYMENT_TYPE[pay.type] ?? pay.type}</p>
              <p className="text-xs text-muted-foreground">{formatDateTime(pay.createdAt)}{pay.releasedReason ? ` · ${pay.releasedReason}` : ''}</p>
            </div>
            <div className="text-end">
              <p className="font-semibold tabular-nums">{formatMoney({ amount: pay.amount, currency: pay.currency })}</p>
              {pay.refunded > 0 && <p className="text-xs text-muted-foreground tabular-nums">{formatMoney({ amount: pay.refunded, currency: pay.currency })} refunded</p>}
              {pay.wallet > 0 && <p className="text-xs text-muted-foreground tabular-nums">{formatMoney({ amount: pay.wallet, currency: pay.currency })} from wallet</p>}
              <Badge tone={PAYMENT_TONE[pay.status] ?? 'muted'}>{pay.status.replace(/_/g, ' ')}</Badge>
              {pay.type === 'deposit' && pay.status === 'authorized' && (
                <Button size="sm" variant="outline" className="mt-2" loading={release.isPending} onClick={() => void onRelease()}>Release now</Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

const CHARGE_LABEL: Record<string, string> = { due: 'Charged once the trip is confirmed', charged: 'Charged to the guest’s card', failed: 'Card charge failed: collect it from the guest', waived: 'Not charged', refunded: 'Refunded to the guest’s card' };

// The guest chose their own insurance: staff open the card and accept or reject it; a rejection charges CatoDrive Insurance.
function OwnInsuranceCard({ o }: { o: AdminBookingOverview }) {
  const own = o.booking.ownInsurance!;
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const usd = (cents: number) => formatMoney({ amount: cents, currency: o.booking.total?.currency ?? 'USD' });
  const open = useMutation({
    mutationFn: () => adminApi.ownInsuranceCard(o.booking.id),
    onSuccess: (r) => window.open(r.url, '_blank', 'noopener,noreferrer'),
    onError: () => toast({ tone: 'error', title: 'The card couldn’t be opened. Try again.' }),
  });
  const review = useMutation({
    mutationFn: ({ decision, reason }: { decision: 'approved' | 'rejected'; reason?: string }) => adminApi.reviewOwnInsurance(o.booking.id, decision, reason),
    onSuccess: (_r, v) => {
      toast({ tone: 'success', title: v.decision === 'approved' ? 'Card accepted. The guest is told.' : 'Card rejected. The guest is told and CatoDrive Insurance is charged.' });
      void qc.invalidateQueries({ queryKey: ['admin-booking', o.booking.id] });
    },
    onError: (e) => toast({ tone: 'error', title: e instanceof ApiError ? e.message : 'That didn’t go through. Try again.' }),
  });
  const onReject = async () => {
    const { ok, reason } = await confirm({
      title: 'Reject this insurance card?',
      description: `The guest is told why and ${usd(own.totalCents)} of CatoDrive Insurance (${usd(own.perDayCents)}/day) is charged to their card, as they agreed at booking.`,
      confirmLabel: 'Reject and charge',
      tone: 'destructive',
      reason: { label: 'Why (the guest sees this)', placeholder: 'e.g. The name on the card doesn’t match yours.', required: true },
    });
    if (ok) review.mutate({ decision: 'rejected', reason });
  };
  const reinstate = useMutation({
    mutationFn: () => adminApi.reinstateOwnInsurance(o.booking.id),
    onSuccess: () => {
      toast({ tone: 'success', title: own.charge === 'charged' ? `Card accepted and ${usd(own.totalCents)} refunded. The guest is told.` : 'Card accepted. The guest is told.' });
      void qc.invalidateQueries({ queryKey: ['admin-booking', o.booking.id] });
    },
    onError: (e) => toast({ tone: 'error', title: e instanceof ApiError ? e.message : 'That didn’t go through. Try again.' }),
  });
  const onReinstate = async () => {
    const { ok } = await confirm({
      title: 'Accept this insurance card?',
      description: own.charge === 'charged'
        ? `The guest is covered by their own insurance and the ${usd(own.totalCents)} CatoDrive Insurance charge is refunded to their card.`
        : 'The guest is covered by their own insurance and is not charged for CatoDrive Insurance.',
      confirmLabel: own.charge === 'charged' ? 'Accept and refund' : 'Accept',
    });
    if (ok) reinstate.mutate();
  };
  const state = own.status === 'pending' ? 'Waiting for a check' : own.status === 'approved' ? 'Accepted' : 'Rejected';
  return (
    <Section icon={<BadgeCheck className="h-4 w-4 text-primary" aria-hidden />} title="Guest’s own insurance">
      <Line label="Card" value={state} strong />
      <Line label="Policy ends" value={formatDay(own.expiresOn)} />
      <Line label="If rejected" value={`CatoDrive Insurance ${usd(own.totalCents)} (${usd(own.perDayCents)}/day)`} />
      {own.reason && <Line label="Reason" value={own.reason} />}
      {own.reviewedAt && <Line label="Checked" value={`${formatDateTime(own.reviewedAt)}${own.reviewedBy === 'system' ? ' · deadline passed' : ''}`} />}
      {own.charge && <Line label="Charge" value={CHARGE_LABEL[own.charge]} />}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" loading={open.isPending} onClick={() => open.mutate()}>Open card</Button>
        {own.status === 'pending' && (
          <>
            <Button size="sm" loading={review.isPending && review.variables?.decision === 'approved'} disabled={review.isPending} onClick={() => review.mutate({ decision: 'approved' })}>Accept</Button>
            <Button size="sm" variant="destructive" loading={review.isPending && review.variables?.decision === 'rejected'} disabled={review.isPending} onClick={() => void onReject()}>Reject</Button>
          </>
        )}
        {own.status === 'rejected' && (
          <Button size="sm" loading={reinstate.isPending} onClick={() => void onReinstate()}>{own.charge === 'charged' ? 'Accept and refund' : 'Accept card'}</Button>
        )}
      </div>
    </Section>
  );
}

const REQUEST_STATE: Record<AdminChargeRequest['status'], string> = {
  open: 'Waiting for the guest to pay',
  charging: 'Charging the card or deposit',
  paid: 'Paid by the guest',
  charged: 'Charged automatically',
  failed: 'Unpaid: card and deposit failed',
  cancelled: 'Withdrawn',
};

function ChargeRequestsCard({ o }: { o: AdminBookingOverview }) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const currency = o.booking.total?.currency ?? 'USD';
  const usd = (cents: number) => formatMoney({ amount: cents, currency });
  const [title, setTitle] = useState('');
  const [dollars, setDollars] = useState('');
  const [note, setNote] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin-booking', o.booking.id] });
  const onError = (e: unknown) => toast({ tone: 'error', title: e instanceof ApiError ? e.message : 'That didn’t go through. Try again.' });
  const send = useMutation({
    mutationFn: () => adminApi.requestPayment(o.booking.id, { type: 'other', title: title.trim(), amount: Math.round(Number(dollars) * 100), note: note.trim() }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'Payment link emailed to the guest. Admin and operations are alerted.' });
      setTitle(''); setDollars(''); setNote('');
      refresh();
    },
    onError,
  });
  const withdraw = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => adminApi.cancelChargeRequest(o.booking.id, id, reason),
    onSuccess: () => { toast({ tone: 'success', title: 'Request withdrawn. The guest is told.' }); refresh(); },
    onError,
  });
  const resend = useMutation({
    mutationFn: (id: string) => adminApi.resendChargeRequest(o.booking.id, id),
    onSuccess: () => { toast({ tone: 'success', title: 'A new payment link was emailed to the guest.' }); refresh(); },
    onError,
  });
  const onResend = async (id: string, amount: number) => {
    const { ok } = await confirm({
      title: `Email the ${usd(amount)} payment link again?`,
      description: 'The guest gets a new secure link with a new deadline. Paying it settles this same request.',
      confirmLabel: 'Send again',
    });
    if (ok) resend.mutate(id);
  };
  const cents = Math.round(Number(dollars) * 100);
  const ready = title.trim().length >= 3 && note.trim().length >= 10 && cents >= 100;
  const onSend = async () => {
    const { ok } = await confirm({
      title: `Email a ${usd(cents)} payment link?`,
      description: 'The guest gets a secure Stripe link. If it is not paid in time, the card on their account or their deposit is charged.',
      confirmLabel: 'Send link',
    });
    if (ok) send.mutate();
  };
  const onWithdraw = async (id: string) => {
    const { ok, reason } = await confirm({
      title: 'Withdraw this payment request?',
      description: 'The link stops working and the guest is told they no longer need to pay.',
      confirmLabel: 'Withdraw',
      tone: 'destructive',
      reason: { label: 'Why (kept in the audit log)', required: true },
    });
    if (ok && reason) withdraw.mutate({ id, reason });
  };
  const requests = o.booking.chargeRequests ?? [];
  return (
    <Section icon={<Receipt className="h-4 w-4 text-primary" aria-hidden />} title="Post-trip payment requests">
      {requests.map((r) => (
        <div key={r._id} className="flex flex-col gap-1 border-b border-border py-2 text-sm last:border-0">
          <Line label={r.title} value={usd(r.amount)} strong />
          <p className="text-muted-foreground">{REQUEST_STATE[r.status]}{r.status === 'open' ? ` · due ${formatDateTime(r.dueAt)}` : r.settledAt ? ` · ${formatDateTime(r.settledAt)}` : ''}</p>
          {r.status === 'open' && (
            <Button size="sm" variant="outline" className="self-start" loading={withdraw.isPending && withdraw.variables?.id === r._id} onClick={() => void onWithdraw(r._id)}>Withdraw</Button>
          )}
          {r.status === 'failed' && (
            <Button size="sm" variant="outline" className="self-start" loading={resend.isPending && resend.variables === r._id} onClick={() => void onResend(r._id, r.amount)}>Send link again</Button>
          )}
        </div>
      ))}
      {o.booking.status === 'completed' && !o.wheelbase ? (
        <div className="mt-3 flex flex-col gap-3">
          <Field label="What it is for (the guest sees this)" htmlFor="cr-title">
            <Input id="cr-title" value={title} maxLength={80} placeholder="e.g. DFW Airport parking" onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label="Amount (USD)" htmlFor="cr-amount">
            <Input id="cr-amount" type="number" inputMode="decimal" min={1} step="0.01" value={dollars} onChange={(e) => setDollars(e.target.value)} />
          </Field>
          <Field label="Details (the guest sees this)" htmlFor="cr-note" hint="Dates, times and receipt details, so the charge is clear.">
            <Textarea id="cr-note" value={note} maxLength={300} rows={3} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <Button className="self-end" disabled={!ready} loading={send.isPending} onClick={() => void onSend()}>Email payment link</Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{o.wheelbase ? 'Wheelbase holds the payment for this trip; send extra costs to Wheelbase as a claim.' : 'Payment requests can be sent once the trip is completed.'}</p>
      )}
    </Section>
  );
}

function EvidenceCard({ bookingId }: { bookingId: string }) {
  const toast = useToast();
  const dl = useMutation({
    meta: { silentError: true },
    mutationFn: () => adminApi.tripEvidence(bookingId),
    onSuccess: ({ blob, filename }) => saveFile(blob, filename ?? 'trip-evidence.pdf'),
    onError: (e) => toast({ tone: 'error', title: e instanceof ApiError ? (e.status === 403 ? 'Your role can’t download evidence files.' : e.message) : 'The file couldn’t be built. Try again.' }),
  });
  return (
    <Section icon={<Receipt className="h-4 w-4 text-primary" aria-hidden />} title="Trip evidence file">
      <p className="text-sm text-muted-foreground">One PDF for an insurer or adjuster: driver and ID check, car, every timestamp and reading, extensions, charges, claims, and all pickup and return photos with time, GPS and fingerprint. Each download is logged.</p>
      <Button size="sm" className="mt-3" loading={dl.isPending} onClick={() => dl.mutate()}>Download evidence PDF</Button>
    </Section>
  );
}

function CancellationCard({ o }: { o: AdminBookingOverview }) {
  const c = o.cancellation;
  if (!c) return null;
  return (
    <Section icon={<AlertTriangle className="h-4 w-4 text-warning" aria-hidden />} title="Cancellation">
      <Line label="Canceled by" value={CANCELLED_BY[c.role ?? ''] ?? c.role} />
      <Line label="When" value={formatDateTime(c.at)} />
      {c.reason && <Line label="Reason" value={c.reason} />}
      <Line label="Refunded" value={formatMoney(c.refund)} />
      {c.charged && <Line label="Kept" value={formatMoney(c.charged)} />}
    </Section>
  );
}

function HistoryCard({ o }: { o: AdminBookingOverview }) {
  if (!o.history.length) return null;
  return (
    <Section icon={<History className="h-4 w-4 text-primary" aria-hidden />} title="What happened">
      <ol className="space-y-2.5 border-s border-border ps-4">
        {o.history.map((h, i) => (
          <li key={i} className="text-sm">
            <p className="font-medium">{h.from ? `${statusLabel(h.from)} → ${statusLabel(h.to)}` : statusLabel(h.to)}</p>
            <p className="text-xs text-muted-foreground">{formatDateTime(h.at)}{h.reason ? ` · ${h.reason}` : ''}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

export default function AdminBookingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const toast = useToast();
  const [view, setView] = useState<{ token: string; viewSeconds: number; items: { id: string; label: string }[] } | null>(null);

  const { data: o, isLoading, isError, refetch } = useQuery({ queryKey: ['admin-booking', id], queryFn: () => adminApi.bookingOverview(id) });

  const openId = useMutation({
    mutationFn: (reason: string) => adminApi.openGuestId(id, reason),
    onSuccess: setView,
    onError: (e) => toast({ tone: 'error', title: errorText(e) }),
  });
  const clear = useMutation({
    mutationFn: (reason: string) => adminApi.clearIdentityCheck(id, reason),
    onSuccess: () => { toast({ tone: 'success', title: 'Cleared. The host can start the trip.' }); void qc.invalidateQueries({ queryKey: ['admin-booking', id] }); },
    onError: (e) => toast({ tone: 'error', title: errorText(e) }),
  });

  if (isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-5 lg:grid-cols-3">
          <Skeleton className="h-72 w-full rounded-lg lg:col-span-2" />
          <Skeleton className="h-72 w-full rounded-lg" />
        </div>
      </div>
    );
  }
  if (isError || !o) return <ErrorState message="Booking not found." retry={() => refetch()} />;

  const g = o.guest;
  const idStatus = ID_STATUS[g.identity.status] ?? ID_STATUS.not_started;
  const check = o.booking.identityCheck;
  const openMismatch = check?.result === 'mismatch' && !check.clearedAt;

  const viewId = async () => {
    const { ok, reason } = await confirm({
      title: `View ${g.name}'s ID?`,
      description: 'The driver’s license and selfie open for a few minutes, stamped with your name. Your reason and every view are recorded in the audit log.',
      confirmLabel: 'View ID',
      reason: { label: 'Why do you need to see it?', placeholder: 'e.g. Damage claim, police request, host reported a mismatch', required: true },
    });
    if (ok) openId.mutate(reason);
  };

  const clearMismatch = async () => {
    const { ok, reason } = await confirm({
      title: 'Confirm this is the verified guest?',
      description: 'Only clear this after you have checked the guest yourself (for example a video call against their ID). The host can then start the trip.',
      confirmLabel: 'Clear and allow pickup',
      tone: 'destructive',
      reason: { label: 'How did you confirm it?', placeholder: 'e.g. Video call, matched license and selfie', required: true },
    });
    if (ok) clear.mutate(reason);
  };

  return (
    <div className="space-y-5">
      <Link href={adminPath('bookings')} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Bookings
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="display text-2xl">Booking <span className="font-mono">{o.booking.code}</span></h1>
        <BookingStatusBadge status={o.booking.status as never} />
        {o.booking.instantBook && <Badge tone="muted">Instant book</Badge>}
        {o.wheelbase && <Badge tone="muted">Booked through Wheelbase</Badge>}
      </div>

      {openMismatch && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <p className="flex items-start gap-2 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
              <span>
                <strong>Host reported the person at pickup is not the verified guest</strong> ({formatDateTime(check!.at)}).
                {check!.note ? ` "${check!.note}"` : ''} The trip can&apos;t start until this is cleared.
              </span>
            </p>
            <Button variant="outline" className="shrink-0" loading={clear.isPending} onClick={clearMismatch}>Guest confirmed, clear</Button>
          </CardContent>
        </Card>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-3">
        <div className="min-w-0 space-y-5 lg:col-span-2">
          <Section icon={<User className="h-4 w-4 text-primary" aria-hidden />} title="Booked by">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-2">
              <div className="min-w-0">
                <p className="text-xl font-semibold">{g.name}</p>
                {g.identity.verifiedName && <p className="text-sm text-muted-foreground">Name on license: {g.identity.verifiedName}</p>}
              </div>
              <Badge tone={idStatus.tone}>
                {g.identity.status === 'approved' && <BadgeCheck className="me-1 h-3.5 w-3.5" aria-hidden />}{idStatus.label}
              </Badge>
            </div>
            <div className="grid gap-x-8 sm:grid-cols-2">
              <div className="min-w-0">
                <Line label="Email" value={g.email} />
                <Line label="Phone" value={g.phone} />
                <Line label="Member since" value={g.memberSince ? formatDate(g.memberSince) : undefined} />
                <Line label="Trips completed" value={g.tripsCompleted} />
              </div>
              <div className="min-w-0">
                <Line label="Age" value={g.identity.age} />
                <Line label="Date of birth" value={g.identity.dob ? formatDay(g.identity.dob) : undefined} />
                <Line label="License expires" value={g.identity.licenceExpiry ? formatDay(g.identity.licenceExpiry) : undefined} />
                <Line label="ID verified on" value={g.identity.verifiedAt ? formatDate(g.identity.verifiedAt) : undefined} />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border pt-4">
              {g.identity.photos.length > 0 && g.identity.photosReadable ? (
                <Button loading={openId.isPending} onClick={viewId}><IdCard className="me-2 h-4 w-4" aria-hidden /> View license and selfie</Button>
              ) : (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Lock className="h-4 w-4" aria-hidden />
                  {g.identity.photos.length === 0 ? 'No ID photos on file for this guest.' : 'ID photos aren’t available yet: the Stripe read key isn’t set on the server.'}
                </p>
              )}
              <Link className="text-sm text-primary hover:underline" href={adminPath(`kyc?user=${g.id}`)}>ID check history</Link>
            </div>
          </Section>

          <div className="grid gap-5 md:grid-cols-2">
            <MoneyCard o={o} />
            {o.booking.ownInsurance && <OwnInsuranceCard o={o} />}
            {o.wheelbase ? <WheelbaseCard wb={o.wheelbase} currency={o.booking.total?.currency ?? 'USD'} /> : <PaymentsCard o={o} />}
          </div>
          {!o.wheelbase && <ChargeRequestsCard o={o} />}
          <EvidenceCard bookingId={o.booking.id} />
          <HistoryCard o={o} />
        </div>

        <div className="min-w-0 space-y-5">
          <Section icon={<Receipt className="h-4 w-4 text-primary" aria-hidden />} title="Trip">
            <Line label="Dates" value={formatDateRange(o.booking.period.start, o.booking.period.end)} />
            <Line label="Pickup" value={formatDateTime(o.booking.period.start)} />
            <Line label="Return" value={formatDateTime(o.booking.period.end)} />
            <Line label="Booked" value={o.booking.createdAt ? formatDateTime(o.booking.createdAt) : undefined} />
            <Line label="Cancellation policy" value={o.booking.cancellationPolicy} />
            <Line label="Pickup code" value={o.booking.pickupVerifiedAt ? `Verified ${formatDateTime(o.booking.pickupVerifiedAt)}` : 'Not yet'} />
            <Line label="Identity at pickup" value={!check ? 'Not checked' : check.result === 'match' ? 'Host confirmed' : check.clearedAt ? 'Mismatch, cleared by staff' : 'Mismatch reported'} />
            <Line label="Trip" value={o.trip ? `${o.trip.status}${o.trip.startedAt ? `, started ${formatDateTime(o.trip.startedAt)}` : ''}` : 'Not started'} />
            {o.trip?.returnedAt && <Line label="Returned" value={formatDateTime(o.trip.returnedAt)} />}
            {o.booking.extensions > 0 && <Line label="Extensions" value={o.booking.extensions} />}
            {o.booking.delivery && <Line label="Delivery" value={`${o.booking.delivery.mode}: ${o.booking.delivery.address}${o.booking.delivery.flightNumber ? ` · flight ${o.booking.delivery.flightNumber}` : ''}`} />}
            {o.booking.additionalDrivers.length > 0 && <Line label="Extra drivers" value={o.booking.additionalDrivers.join(', ')} />}
          </Section>

          <CancellationCard o={o} />

          <Section icon={<Car className="h-4 w-4 text-primary" aria-hidden />} title="Car and host">
            <Line label="Car" value={o.vehicle ? <Link className="text-primary hover:underline" href={adminPath(`vehicles/${o.vehicle.id}`)}>{o.vehicle.name}</Link> : undefined} />
            <Line label="Plate" value={o.vehicle?.plate} />
            <Line label="Host" value={o.host.name} />
            <Line label="Host phone" value={o.host.phone} />
            <Line label="Host email" value={o.host.email} />
          </Section>
        </div>
      </div>

      {view && (
        <TimedViewer
          title={`${g.name}: ID documents`}
          subtitle="Staff review · stamped with your name · every view is recorded"
          seconds={view.viewSeconds}
          items={view.items}
          load={(kind) => adminApi.guestIdFile(id, view.token, kind)}
          onClose={() => setView(null)}
        />
      )}
    </div>
  );
}
