import { View } from 'react-native';
import { Badge, Card, Text, space, useTheme } from '@catodrive/ui';
import { MARKET_LABEL, marketPerDay, marketTripSaving } from '@catodrive/core/web/features/promo/market-price';
import { formatMoney } from '@catodrive/core/web/lib/utils/format';

type Priced = { marketDaily?: number; pricing: { dailyPrice: number; currency: string } };

/** The website's MarketCompare: a line on cards, a panel on the car page, a total at checkout. */
export function MarketCompare({ v, variant, days, tripCents }: { v: Priced; variant: 'card' | 'page' | 'trip'; days?: number; tripCents?: number }) {
  const { c } = useTheme();
  const m = marketPerDay(v);
  if (!m) return null;
  const money = (amount: number) => formatMoney({ amount, currency: v.pricing.currency });

  if (variant === 'card') {
    return (
      <Text variant="caption" tone="muted">
        {MARKET_LABEL} ~{money(m.market)} · <Text variant="caption" tone="success">save {money(m.perDay)}/day</Text>
      </Text>
    );
  }

  if (variant === 'trip') {
    const saving = days && tripCents !== undefined ? marketTripSaving(v, days, tripCents) : null;
    if (!saving) return null;
    return <Text variant="caption" tone="success">You save {money(saving)} vs the {MARKET_LABEL.toLowerCase()} for {days} {days === 1 ? 'day' : 'days'}</Text>;
  }

  return (
    <Card style={{ backgroundColor: c.successSoft, borderColor: 'transparent' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
        <Text variant="heading" tone="success">Save {money(m.perDay)}/day</Text>
        <Badge label={`${m.pct}% below`} tone="success" />
      </View>
      <Text tone="muted">{money(v.pricing.dailyPrice)}/day here. Similar cars in the Dallas area rent for about {money(m.market)}/day.</Text>
    </Card>
  );
}
