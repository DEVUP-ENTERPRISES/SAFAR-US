import { View } from 'react-native';
import { Badge, Text, type TypeVariant } from '@catodrive/ui';
import { formatMoney } from '@catodrive/core/web/lib/utils/format';
import { useMemberDailyPrice } from '@catodrive/core/web/features/subscriptions/hooks';
import { HOLIDAY_SALE, holidaySaleActive, holidaySalePrice } from '@catodrive/core/web/features/promo/holiday-sale';
import { MARKET_SHORT } from '@catodrive/core/web/features/promo/market-price';

/** A car's daily price; members see their own price with the normal one struck through, like the website. */
export function DailyPrice({ amount, currency, variant = 'title', sale, market }: { amount: number; currency: string; variant?: TypeVariant; sale?: boolean; market?: number }) {
  const member = useMemberDailyPrice(amount);
  if (!member && sale && holidaySaleActive()) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
        <Text variant={variant} tone="destructive">{formatMoney({ amount: holidaySalePrice(amount), currency })}</Text>
        <Text variant="caption" tone="muted" style={{ textDecorationLine: 'line-through' }}>{formatMoney({ amount, currency })}</Text>
        <Badge label={`🎄 −${HOLIDAY_SALE.pct}%`} tone="destructive" />
      </View>
    );
  }
  if (!member && market && market > amount) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
        <Text variant={variant} tone="destructive">{formatMoney({ amount, currency })}</Text>
        <Text variant="caption" tone="muted"><Text variant="caption" tone="muted" style={{ textDecorationLine: 'line-through' }}>{formatMoney({ amount: market, currency })}</Text> {MARKET_SHORT}</Text>
        <Badge label={`−${Math.round(((market - amount) / market) * 100)}%`} tone="destructive" />
      </View>
    );
  }
  if (!member) return <Text variant={variant}>{formatMoney({ amount, currency })}</Text>;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
      <Text variant={variant} tone="warning">{formatMoney({ amount: member.price, currency })}</Text>
      <Text variant="caption" tone="muted" style={{ textDecorationLine: 'line-through' }}>{formatMoney({ amount, currency })}</Text>
      <Badge label={`−${(member.discountBps / 100).toFixed(0)}%`} tone="warning" />
    </View>
  );
}
