'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays, Car, CheckCircle2, Circle, CreditCard, FileText, History, IdCard, ListChecks, User } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { BookingStatusBadge } from '@/features/bookings/components/status-badge';
import { adminApi } from '@/features/admin/api';
import { ApiError } from '@/lib/api/types';
import { formatDateRange, formatDateTime, formatDay, formatMoney } from '@/lib/utils/format';
import { adminPath } from '@/lib/admin-path';
import { cn } from '@/lib/utils/cn';

const STATUS_TONE: Record<string, 'success' | 'warning' | 'destructive' | 'muted'> = {
  active: 'success', restricted: 'warning', under_review: 'warning', suspended: 'destructive', banned: 'destructive', closed: 'muted',
};
const KYC_LABEL: Record<string, { label: string; tone: 'success' | 'warning' | 'destructive' | 'muted' }> = {
  approved: { label: 'Verified', tone: 'success' },
  pending: { label: 'Waiting for review', tone: 'warning' },
  rejected: { label: 'Rejected', tone: 'destructive' },
  not_started: { label: 'Not started', tone: 'muted' },
};
const DOC_LABEL: Record<string, string> = {
  insurance: 'Insurance card', registration: 'Registration', title: 'Title', w9: 'W-9', kyc: 'ID document', claim: 'Claim file',
  recall_receipt: 'Recall receipt', pollution: 'Emissions', fitness: 'Inspection',
};

function Line({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-end font-medium [overflow-wrap:anywhere]">{value || '-'}</span>
    </div>
  );
}

function Section({ icon, title, children, className }: { icon: React.ReactNode; title: string; children: React.ReactNode; className?: string }) {
  return (
    <Card className={cn('min-w-0', className)}>
      <CardHeader className="p-5 pb-2 sm:p-6 sm:pb-2">
        <CardTitle className="flex items-center gap-2 text-base">{icon}{title}</CardTitle>
      </CardHeader>
      <CardContent className="p-5 pt-0 sm:p-6 sm:pt-0">{children}</CardContent>
    </Card>
  );
}

export default function AdminUserProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { data: p, isLoading, isError, error, refetch } = useQuery({ queryKey: ['admin-user', id], queryFn: () => adminApi.user(id) });

  if (isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-5 lg:grid-cols-3">
          <Skeleton className="h-80 w-full rounded-lg lg:col-span-2" />
          <Skeleton className="h-80 w-full rounded-lg" />
        </div>
      </div>
    );
  }
  if (isError || !p) {
    const missing = error instanceof ApiError && error.status === 404;
    return <ErrorState message={missing ? 'This user doesn’t exist.' : 'We couldn’t load this user.'} retry={missing ? undefined : () => void refetch()} />;
  }

  const u = p.user;
  const name = [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email || u.phone || 'Unnamed user';
  const required = p.setup.filter((s) => !s.optional);
  const doneCount = required.filter((s) => s.done).length;
  const kyc = p.kyc ? KYC_LABEL[p.kyc.status] ?? KYC_LABEL.not_started : KYC_LABEL.not_started;

  return (
    <div className="space-y-5">
      <Link href={adminPath('users')} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Users
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold">{name}</h1>
          <p className="text-sm text-muted-foreground">
            {u.roles.join(', ')} · joined {formatDay(u.createdAt)} · {doneCount} of {required.length} setup steps done
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={STATUS_TONE[u.status] ?? 'muted'}>{u.status.replace('_', ' ')}</Badge>
          <Badge tone={p.readiness.eligible ? 'success' : 'warning'}>{p.readiness.eligible ? 'Ready to drive' : 'Not ready to drive'}</Badge>
          <Link href={adminPath(`kyc?user=${u._id}`)}><Button size="sm" variant="outline">ID check history</Button></Link>
        </div>
      </div>

      {(u.statusReason || p.riskFlags.length > 0) && (
        <Card className="border-warning">
          <CardContent className="space-y-1 p-5 text-sm">
            {u.statusReason && <p><span className="font-semibold">Account note:</span> {u.statusReason}{u.statusChangedAt ? ` (${formatDateTime(u.statusChangedAt)})` : ''}</p>}
            {p.riskFlags.length > 0 && <p><span className="font-semibold">Flags:</span> {p.riskFlags.map((f) => f.replace(/_/g, ' ')).join(', ')}</p>}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <Section icon={<ListChecks className="h-4 w-4 text-primary" aria-hidden />} title="Setup progress" className="lg:col-span-2">
          <ol className="divide-y divide-border">
            {p.setup.map((s) => (
              <li key={s.key} className="flex items-start gap-3 py-2.5 text-sm">
                {s.done
                  ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="Done" />
                  : <Circle className={cn('mt-0.5 h-4 w-4 shrink-0', s.optional ? 'text-muted-foreground' : 'text-warning')} aria-label="Not done" />}
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{s.label}{s.optional && <span className="ms-1.5 text-xs font-normal text-muted-foreground">optional</span>}</p>
                  {s.detail && <p className="break-words text-muted-foreground [overflow-wrap:anywhere]">{s.detail}</p>}
                </div>
                {s.at && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatDateTime(s.at)}</span>}
              </li>
            ))}
          </ol>
        </Section>

        <Section icon={<User className="h-4 w-4 text-primary" aria-hidden />} title="Contact and profile">
          <Line label="Email" value={u.email && `${u.email}${u.emailVerified ? ' ✓' : ' (not confirmed)'}`} />
          <Line label="Phone" value={u.phone && `${u.phone}${u.phoneVerified ? ' ✓' : ' (not confirmed)'}`} />
          <Line label="Date of birth" value={u.dateOfBirth} />
          {u.addresses.map((a) => <Line key={a.id} label={a.label || 'Address'} value={`${a.line1 ? `${a.line1}, ` : ''}${a.city}, ${a.state} ${a.zip}`} />)}
          {u.addresses.length === 0 && <Line label="Address" value="Not added" />}
          {u.emergencyContacts.map((c) => <Line key={c.id} label="Emergency contact" value={`${c.name}${c.relation ? ` (${c.relation})` : ''}, ${c.phone}`} />)}
          <Line label="2-step sign-in" value={u.mfaEnabled ? 'On' : 'Off'} />
          <Line label="Time zone" value={u.timezone} />
          <Line label="Last updated" value={formatDateTime(u.updatedAt)} />
        </Section>

        <Section icon={<CheckCircle2 className="h-4 w-4 text-primary" aria-hidden />} title="Can they book a car?">
          {p.readiness.eligible
            ? <p className="text-sm text-success">Yes. Nothing is blocking a booking.</p>
            : (
              <ul className="list-disc space-y-1 ps-5 text-sm">
                {p.readiness.blockers.map((b) => <li key={b.key}>{b.text}</li>)}
              </ul>
            )}
        </Section>

        <Section icon={<IdCard className="h-4 w-4 text-primary" aria-hidden />} title="Driver’s license check">
          <Line label="Status" value={<Badge tone={kyc.tone}>{kyc.label}</Badge>} />
          {p.kyc && (
            <>
              <Line label="Name on license" value={p.kyc.verifiedName} />
              <Line label="Submitted" value={formatDateTime(p.kyc.submittedAt)} />
              <Line label="Decided" value={p.kyc.decisionAt && formatDateTime(p.kyc.decisionAt)} />
              <Line label="License expires" value={p.kyc.licenceExpiry && formatDay(p.kyc.licenceExpiry)} />
              {p.kyc.rejectionReason && <Line label="Reason" value={p.kyc.rejectionReason} />}
            </>
          )}
        </Section>

        <Section icon={<CreditCard className="h-4 w-4 text-primary" aria-hidden />} title="Payment cards">
          {p.cards.length === 0
            ? <p className="text-sm text-muted-foreground">No card saved.</p>
            : p.cards.map((c) => (
              <Line key={`${c.brand}${c.last4}${c.addedAt}`} label={`${c.brand} ending ${c.last4}${c.isDefault ? ' (default)' : ''}`} value={`expires ${String(c.expMonth).padStart(2, '0')}/${c.expYear}`} />
            ))}
        </Section>

        <Section icon={<FileText className="h-4 w-4 text-primary" aria-hidden />} title="Documents">
          {p.documents.length === 0
            ? <p className="text-sm text-muted-foreground">No documents uploaded.</p>
            : p.documents.map((d) => (
              <Line key={d.id} label={`${DOC_LABEL[d.category] ?? d.category}${d.forVehicle ? ' (car)' : ''}`} value={`${d.status ?? 'pending'} · ${formatDay(d.addedAt)}${d.expiresAt ? ` · expires ${formatDay(d.expiresAt)}` : ''}`} />
            ))}
        </Section>

        {p.host && (
          <Section icon={<Car className="h-4 w-4 text-primary" aria-hidden />} title="Host profile">
            <Line label="Name shown" value={p.host.displayName} />
            <Line label="Type" value={p.host.hostType} />
            <Line label="Verification" value={p.host.verificationStatus} />
            <Line label="Cars" value={p.host.vehicles} />
            <Line label="Trips" value={p.host.totalTrips} />
            <Line label="Rating" value={p.host.ratingCount ? `${p.host.ratingAvg.toFixed(1)} (${p.host.ratingCount})` : 'No ratings yet'} />
            <Line label="Payouts" value={p.host.payouts} />
            <Line label="Tax ID" value={p.host.taxId ?? 'Not added'} />
            <Line label="Host since" value={formatDay(p.host.createdAt)} />
          </Section>
        )}

        <Section icon={<CalendarDays className="h-4 w-4 text-primary" aria-hidden />} title="Recent trips" className="lg:col-span-2">
          {p.bookings.length === 0
            ? <p className="text-sm text-muted-foreground">No trips booked yet.</p>
            : (
              <ul className="divide-y divide-border">
                {p.bookings.map((b) => (
                  <li key={b._id}>
                    <Link href={adminPath(`bookings/${b._id}`)} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm hover:text-primary">
                      <span className="font-medium">{b.code}</span>
                      <span className="text-muted-foreground">{formatDateRange(b.period.start, b.period.end)}</span>
                      <span className="tabular-nums">{b.total ? formatMoney(b.total) : '-'}</span>
                      <BookingStatusBadge status={b.status as never} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
        </Section>

        <Section icon={<History className="h-4 w-4 text-primary" aria-hidden />} title="Recent activity">
          {p.activity.length === 0
            ? <p className="text-sm text-muted-foreground">No recorded activity.</p>
            : (
              <ul className="space-y-2 text-sm">
                {p.activity.map((a) => (
                  <li key={a._id} className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 break-words [overflow-wrap:anywhere]">{a.action.replace(/_/g, ' ')}</span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatDateTime(a.at)}</span>
                  </li>
                ))}
              </ul>
            )}
        </Section>
      </div>
    </div>
  );
}
