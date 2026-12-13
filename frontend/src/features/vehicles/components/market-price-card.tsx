'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { ApiError } from '@/lib/api/types';
import { formatDate, formatMoney } from '@/lib/utils/format';
import { MARKET_LABEL } from '@/features/promo/market-price';
import { vehicleApi } from '../api';
import type { Vehicle } from '../types';

/** The owner's area price for a car: guests see it next to the car's price, never the note on where it came from. */
export function MarketPriceCard({ vehicle }: { vehicle: Vehicle }) {
  const qc = useQueryClient();
  const notify = useToast();
  const confirm = useConfirm();
  const saved = vehicle.marketPrice;
  const [dollars, setDollars] = useState(saved ? String(saved.dailyPrice / 100) : '');
  const [source, setSource] = useState(saved?.source ?? '');
  const own = vehicle.pricing.dailyPrice;
  const cents = Math.round(Number(dollars) * 100);
  const money = (amount: number) => formatMoney({ amount, currency: vehicle.pricing.currency });

  const save = useMutation({
    mutationFn: (body: { dailyPrice: number | null; source?: string }) => vehicleApi.setMarketPrice(vehicle._id, body),
    onSuccess: async (_v, body) => {
      await qc.invalidateQueries({ queryKey: ['vehicle', vehicle._id] });
      if (body.dailyPrice === null) {
        setDollars('');
        setSource('');
      }
      notify({ tone: 'success', title: body.dailyPrice === null ? 'Comparison removed' : 'Dallas-area price saved', description: body.dailyPrice === null ? 'Guests no longer see it.' : 'Guests now see what they save on this car.' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Could not save', description: e instanceof ApiError ? e.message : 'Please try again.' }),
  });

  const error =
    !dollars ? undefined
    : !(cents > 0) ? 'Enter a price in dollars.'
    : cents <= own ? `Must be higher than your ${money(own)}/day.`
    : cents > Math.round(own * 1.5) ? `Can be at most ${money(Math.round(own * 1.5))} (1.5× your price). Check the number.`
    : undefined;
  const sourceError = dollars && source.trim().length < 10 ? 'Say where the number came from (at least 10 characters).' : undefined;
  const shown = vehicle.marketDaily;

  return (
    <Card>
      <CardContent className="space-y-4 py-5">
        <div>
          <p className="font-semibold">{MARKET_LABEL}</p>
          <p className="text-sm text-muted-foreground">
            What similar cars really rent for around Dallas. Guests see &ldquo;Save $X/day&rdquo; next to your price. It never changes what they pay.
          </p>
        </div>
        {saved && (
          <p className={shown ? 'text-sm text-success' : 'text-sm text-warning'} role="status">
            {shown
              ? `Showing to guests: ${money(saved.dailyPrice)}/day, checked ${formatDate(saved.checkedAt)}. It hides itself 90 days after that, so re-check and save again.`
              : `Not showing: it is over 90 days old, or no longer above your price or within 1.5× it. Check the number and save again.`}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Field label="Price per day ($)" htmlFor="market-price" error={error}>
            <Input id="market-price" inputMode="decimal" value={dollars} onChange={(e) => setDollars(e.target.value.replace(/[^\d.]/g, ''))} placeholder={String(Math.round((own * 1.15) / 100))} />
          </Field>
          <Field label="Where did this come from?" htmlFor="market-source" error={sourceError} hint="Private. Kept as proof if anyone asks, never shown to guests.">
            <Textarea id="market-source" rows={2} maxLength={300} value={source} onChange={(e) => setSource(e.target.value)} placeholder="Checked 3 rental sites for 2023 mid-size SUVs in Dallas on Dec 13" />
          </Field>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {saved && (
            <Button
              variant="ghost"
              disabled={save.isPending}
              onClick={async () => {
                const { ok } = await confirm({ title: 'Remove the Dallas-area price?', description: 'Guests stop seeing the saving on this car.', confirmLabel: 'Remove', tone: 'destructive' });
                if (ok) save.mutate({ dailyPrice: null });
              }}
            >
              Remove
            </Button>
          )}
          <Button loading={save.isPending} disabled={!dollars || !!error || !!sourceError} onClick={() => save.mutate({ dailyPrice: cents, source: source.trim() })}>
            Save
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
