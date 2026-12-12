import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gift } from 'lucide-react-native';
import { Text, useTheme, radius, space } from '@catodrive/ui';
import { HOLIDAY_SALE, holidaySaleActive, holidaySaleTimeLeft } from '@catodrive/core/web/features/promo/holiday-sale';

/** Christmas sale strip with a live countdown, like the website; renders nothing outside the sale dates. */
export function HolidayBanner() {
  const { c } = useTheme();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!holidaySaleActive(now)) return null;
  return (
    <View accessibilityRole="summary" style={[styles.wrap, { backgroundColor: c.card, borderColor: c.destructive }]}>
      <View style={[styles.icon, { backgroundColor: c.destructive }]}>
        <Gift size={18} color="#fff" />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="label">🎄 {HOLIDAY_SALE.name}: {HOLIDAY_SALE.pct}% off</Text>
        <Text variant="caption" tone="muted">Taken off automatically at checkout (code {HOLIDAY_SALE.code}). Ends {HOLIDAY_SALE.endsLabel}.</Text>
      </View>
      <View style={[styles.pill, { backgroundColor: c.success }]}>
        <Text variant="small" style={{ color: '#fff', fontWeight: '700' }}>{holidaySaleTimeLeft(now)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderWidth: 1.5, borderRadius: radius.lg, padding: space.sm, marginTop: space.md },
  icon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
});
