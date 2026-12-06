'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Chip } from '@/components/ui/chip';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { ApiError } from '@/lib/api/types';
import { formatMoney } from '@/lib/utils/format';
import { hostWheelbaseApi, type Weekday, type WheelbasePriceRule, type WheelbasePriceRuleInput } from '@/features/host/trips.api';

const DAYS: { key: Weekday; label: string }[] = [
  { key: 'mon', label: 'Mon' }, { key: 'tue', label: 'Tue' }, { key: 'wed', label: 'Wed' }, { key: 'thu', label: 'Thu' },
  { key: 'fri', label: 'Fri' }, { key: 'sat', label: 'Sat' }, { key: 'sun', label: 'Sun' },
];
const usd = (cents: number) => formatMoney({ amount: cents, currency: 'USD' });

function describe(r: WheelbasePriceRule): string {
  const what = r.kind === 'min_stay'
    ? `Minimum ${r.minNights} day${r.minNights === 1 ? '' : 's'}`
    : r.mode === 'percent' && r.percent != null
      ? `${r.percent > 0 ? '+' : ''}${r.percent}% on the daily price`
      : r.amountCents != null ? `${usd(r.amountCents)} a day` : 'Price change';
  const when = r.from && r.to ? `${r.from} to ${r.to}` : 'Every date';
  const days = r.days.length && r.days.length < 7 ? ` · ${r.days.map((d) => d.slice(0, 1).toUpperCase() + d.slice(1)).join(', ')}` : '';
  return `${what} · ${when}${days}`;
}

// Wheelbase prices every trip on these cars, so its rules are the ones that count; edits go straight to Wheelbase.
export function WheelbasePriceRules({ vehicleId, dailyPrice }: { vehicleId: string; dailyPrice: number }) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const rules = useQuery({ queryKey: ['wb-price-rules', vehicleId], queryFn: () => hostWheelbaseApi.priceRules(vehicleId), retry: 1 });
  const onDone = (data: WheelbasePriceRule[]) => qc.setQueryData(['wb-price-rules', vehicleId], data);
  const err = (e: unknown) => toast({ tone: 'error', title: e instanceof ApiError ? e.message : 'Wheelbase didn’t take that change. Please try again.' });

  const add = useMutation({ mutationFn: (body: WheelbasePriceRuleInput) => hostWheelbaseApi.addPriceRule(vehicleId, body), onSuccess: (d) => { onDone(d); toast({ tone: 'success', title: 'Rule added on Wheelbase' }); }, onError: err });
  const remove = useMutation({ mutationFn: (ruleId: string) => hostWheelbaseApi.removePriceRule(vehicleId, ruleId), onSuccess: (d) => { onDone(d); toast({ tone: 'success', title: 'Rule removed' }); }, onError: err });

  const onRemove = async (r: WheelbasePriceRule) => {
    const { ok } = await confirm({ title: 'Remove this rule?', description: describe(r), confirmLabel: 'Remove', tone: 'destructive' });
    if (ok) remove.mutate(r.id);
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="space-y-1 py-5">
          <p className="text-sm text-muted-foreground">Daily price</p>
          <p className="text-3xl font-bold tabular-nums">{usd(dailyPrice)}</p>
          <p className="text-sm text-muted-foreground">Set on the Wheelbase listing and copied here on every sync. Wheelbase prices each trip with the rules below on top.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-xl">Price and minimum-stay rules</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {rules.isLoading ? (
            <div className="space-y-2" aria-busy="true"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></div>
          ) : rules.isError ? (
            <ErrorState message="Wheelbase’s rules couldn’t load." retry={() => void rules.refetch()} />
          ) : !rules.data?.length ? (
            <EmptyState title="No rules yet" description="Every date uses the daily price. Add a weekend price, a holiday price or a minimum stay below." />
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {rules.data.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{describe(r)}</p>
                    {r.label && <p className="truncate text-xs text-muted-foreground">{r.label}</p>}
                  </div>
                  <Button size="sm" variant="ghost" aria-label="Remove rule" loading={remove.isPending && remove.variables === r.id} onClick={() => void onRemove(r)}>
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <NewRule saving={add.isPending} onSave={(body) => add.mutate(body)} />
        </CardContent>
      </Card>
    </div>
  );
}

function NewRule({ saving, onSave }: { saving: boolean; onSave: (body: WheelbasePriceRuleInput) => void }) {
  const [kind, setKind] = useState<'price' | 'min_stay'>('price');
  const [mode, setMode] = useState<'set' | 'percent'>('set');
  const [value, setValue] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [days, setDays] = useState<Weekday[]>([]);
  const [label, setLabel] = useState('');
  const n = Number(value);
  const datesOk = (!from && !to) || (!!from && !!to && to >= from);
  const valueOk = value !== '' && Number.isFinite(n) && n !== 0;

  const submit = () => {
    const body: WheelbasePriceRuleInput = { kind, ...(from && to ? { from, to } : {}), ...(days.length ? { days } : {}), ...(label.trim() ? { label: label.trim() } : {}) };
    if (kind === 'min_stay') body.minNights = Math.round(n);
    else if (mode === 'set') Object.assign(body, { mode, amountCents: Math.round(n * 100) });
    else Object.assign(body, { mode, percent: Math.round(n) });
    onSave(body);
  };

  return (
    <div className="space-y-3 rounded-lg bg-subtle p-4">
      <p className="text-sm font-semibold">Add a rule</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Rule">
          <Select value={kind} onChange={(e) => setKind(e.target.value as 'price' | 'min_stay')}>
            <option value="price">Price</option>
            <option value="min_stay">Minimum stay</option>
          </Select>
        </Field>
        {kind === 'price' ? (
          <Field label={mode === 'set' ? 'Daily price ($)' : 'Change (%)'} hint={mode === 'percent' ? 'Negative for a discount, e.g. -15' : undefined}>
            <div className="flex gap-2">
              <Select value={mode} onChange={(e) => setMode(e.target.value as 'set' | 'percent')} className="w-28 shrink-0" aria-label="Price type">
                <option value="set">Set</option>
                <option value="percent">%</option>
              </Select>
              <Input type="number" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
            </div>
          </Field>
        ) : (
          <Field label="Minimum days"><Input type="number" min={1} max={30} value={value} onChange={(e) => setValue(e.target.value)} /></Field>
        )}
        <Field label="From" hint="Leave both dates empty for every date"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To" error={!datesOk ? 'Choose both dates, the end on or after the start' : undefined}><Input type="date" min={from || undefined} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Days of the week">
        {DAYS.map((d) => (
          <Chip key={d.key} active={days.includes(d.key)} onClick={() => setDays((cur) => (cur.includes(d.key) ? cur.filter((x) => x !== d.key) : [...cur, d.key]))}>{d.label}</Chip>
        ))}
      </div>
      <Field label="Note (optional)"><Input value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Weekend price" /></Field>
      <div className="flex justify-end">
        <Button disabled={!valueOk || !datesOk} loading={saving} onClick={submit}>Add on Wheelbase</Button>
      </div>
    </div>
  );
}
