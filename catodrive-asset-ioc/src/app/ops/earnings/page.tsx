'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TrendingUp, CalendarClock, Landmark, RotateCcw } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/ui/page-header';
import { StatTile } from '@/components/ui/stat-tile';
import { BarChart } from '@/components/ui/charts';
import { ErrorState } from '@/components/ui/states';
import { DataTable, type Column } from '@/features/admin/components/data-table';
import { formatMoney, formatDate } from '@/lib/utils/format';
import { hostWheelbaseApi, type WheelbaseEarnings } from '@/features/host/trips.api';

type TripRow = WheelbaseEarnings['trips'][number] & { _id: string };

const STATUS: Record<TripRow['status'], { label: string; tone: 'success' | 'default' | 'muted' }> = {
  completed: { label: 'Completed', tone: 'success' },
  on_trip: { label: 'On trip', tone: 'default' },
  upcoming: { label: 'Upcoming', tone: 'muted' },
};

export default function EarningsPage() {
  const q = useQuery({ queryKey: ['wb-earnings'], queryFn: () => hostWheelbaseApi.earnings() });
  const e = q.data;
  const currency = e?.currency ?? 'USD';
  const money = (cents: number) => formatMoney({ amount: cents, currency });

  const rows = useMemo<TripRow[] | undefined>(() => e?.trips.map((t) => ({ ...t, _id: t.reservationId })), [e]);
  const columns = useMemo<Column<TripRow>[]>(() => {
    const money = (cents: number) => formatMoney({ amount: cents, currency });
    return [
      { header: 'Car', cell: (t) => <span className="font-medium">{t.car}</span> },
      { header: 'Dates', cell: (t) => `${formatDate(t.start)} – ${formatDate(t.end)}`, sortValue: (t) => t.start },
      { header: 'Status', cell: (t) => <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>, hideOnMobile: true },
      { header: 'Earned', numeric: true, cell: (t) => money(t.earnedCents), sortValue: (t) => t.earnedCents },
      { header: 'Paid out', numeric: true, cell: (t) => (t.paidOutCents ? money(t.paidOutCents) : '—'), sortValue: (t) => t.paidOutCents, hideOnMobile: true },
    ];
  }, [currency]);

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Operations"
        title="Earnings"
        description="Every trip is booked and paid on Wheelbase. Wheelbase charges the guest and pays the fleet’s bank directly."
      />

      {q.isError && !e ? (
        <ErrorState message="We couldn’t load your Wheelbase earnings." retry={() => void q.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {q.isLoading || !e ? (
              [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28 w-full rounded-lg" />)
            ) : (
              <>
                <StatTile tone="primary" icon={<TrendingUp className="h-5 w-5" />} label="Earned" value={money(e.earnedCents)} sub={`${e.completedTrips} completed trip${e.completedTrips === 1 ? '' : 's'}`} />
                <StatTile icon={<CalendarClock className="h-5 w-5" />} label="Booked ahead" value={money(e.aheadCents)} sub={`${e.aheadTrips} trip${e.aheadTrips === 1 ? '' : 's'} paid, not yet driven`} />
                <StatTile tone="success" icon={<Landmark className="h-5 w-5" />} label="Paid out by Wheelbase" value={money(e.paidOutCents)} />
                <StatTile icon={<RotateCcw className="h-5 w-5" />} label="Refunded to guests" value={money(e.refundedCents)} />
              </>
            )}
          </div>

          <Card>
            <CardHeader><CardTitle>What the fleet earned each month, last 12 months</CardTitle></CardHeader>
            <CardContent>
              {q.isLoading || !e ? (
                <Skeleton className="h-52 w-full" />
              ) : (
                <BarChart data={e.monthly.map((m) => ({ label: m.month.slice(5), value: m.cents }))} currency={e.currency} />
              )}
            </CardContent>
          </Card>

          <section className="space-y-3">
            <h2 className="text-xl font-bold">Recent Wheelbase trips</h2>
            <DataTable
              columns={columns}
              rows={rows}
              isLoading={q.isLoading}
              isError={q.isError}
              onRetry={() => void q.refetch()}
              emptyTitle="No Wheelbase trips yet"
              emptyDescription="Trips appear here once a guest pays on Wheelbase."
              caption={rows?.length ? `Latest ${rows.length} trips. Earned is the car’s share: rental, delivery and extras, without tax or protection.` : undefined}
            />
          </section>
        </>
      )}
    </div>
  );
}
