import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Input, Text, space, useConfirm, useToast } from '@catodrive/ui';
import { vehicleApi } from '@catodrive/core/web/features/vehicles/api';
import type { Vehicle } from '@catodrive/core/web/features/vehicles/types';
import { MARKET_LABEL } from '@catodrive/core/web/features/promo/market-price';
import { ApiError } from '@catodrive/core/web/lib/api/types';
import { formatDate, formatMoney } from '@catodrive/core/web/lib/utils/format';

/** The website's Dallas-area price card: guests see the saving, never the note on where the number came from. */
export function MarketPriceCard({ vehicle }: { vehicle: Vehicle }) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const saved = vehicle.marketPrice;
  const [dollars, setDollars] = useState(saved ? String(saved.dailyPrice / 100) : '');
  const [source, setSource] = useState(saved?.source ?? '');
  const own = vehicle.pricing.dailyPrice;
  const cents = Math.round(Number(dollars) * 100);
  const money = (amount: number) => formatMoney({ amount, currency: vehicle.pricing.currency });

  const save = useMutation({
    meta: { silentError: true },
    mutationFn: (body: { dailyPrice: number | null; source?: string }) => vehicleApi.setMarketPrice(vehicle._id, body),
    onSuccess: async (_v, body) => {
      await qc.invalidateQueries({ queryKey: ['vehicle', vehicle._id] });
      if (body.dailyPrice === null) {
        setDollars('');
        setSource('');
      }
      toast({ tone: 'success', title: body.dailyPrice === null ? 'Comparison removed' : 'Dallas-area price saved', body: body.dailyPrice === null ? 'Guests no longer see it.' : 'Guests now see what they save on this car.' });
    },
    onError: (e) => toast({ tone: 'error', title: 'Could not save', body: e instanceof ApiError ? e.message : 'Please try again.' }),
  });

  const error =
    !dollars ? undefined
    : !(cents > 0) ? 'Enter a price in dollars.'
    : cents <= own ? `Must be higher than your ${money(own)}/day.`
    : cents > Math.round(own * 1.5) ? `Can be at most ${money(Math.round(own * 1.5))} (1.5× your price). Check the number.`
    : undefined;
  const sourceError = dollars && source.trim().length < 10 ? 'Say where the number came from (at least 10 characters).' : undefined;

  return (
    <Card>
      <View style={{ gap: space.md }}>
        <View style={{ gap: 4 }}>
          <Text variant="label">{MARKET_LABEL}</Text>
          <Text variant="caption" tone="muted">What similar cars really rent for around Dallas. Guests see "Save $X/day" next to your price. It never changes what they pay.</Text>
        </View>
        {saved ? (
          <Text variant="caption" tone={vehicle.marketDaily ? 'success' : 'warning'}>
            {vehicle.marketDaily
              ? `Showing to guests: ${money(saved.dailyPrice)}/day, checked ${formatDate(saved.checkedAt)}. It hides itself 90 days after that, so re-check and save again.`
              : 'Not showing: it is over 90 days old, or no longer above your price or within 1.5× it. Check the number and save again.'}
          </Text>
        ) : null}
        <Input label="Price per day ($)" keyboardType="decimal-pad" value={dollars} onChangeText={(t) => setDollars(t.replace(/[^\d.]/g, ''))} placeholder={String(Math.round((own * 1.15) / 100))} error={error} />
        <Input
          label="Where did this come from?"
          multiline
          maxLength={300}
          value={source}
          onChangeText={setSource}
          placeholder="Checked 3 rental sites for 2023 mid-size SUVs in Dallas on Dec 13"
          error={sourceError}
          hint="Private. Kept as proof if anyone asks, never shown to guests."
        />
        <Button title="Save" loading={save.isPending} disabled={!dollars || !!error || !!sourceError} onPress={() => save.mutate({ dailyPrice: cents, source: source.trim() })} />
        {saved ? (
          <Button
            title="Remove"
            variant="ghost"
            disabled={save.isPending}
            onPress={async () => {
              const { ok } = await confirm({ title: 'Remove the Dallas-area price?', description: 'Guests stop seeing the saving on this car.', confirmLabel: 'Remove', tone: 'destructive' });
              if (ok) save.mutate({ dailyPrice: null });
            }}
          />
        ) : null}
      </View>
    </Card>
  );
}
