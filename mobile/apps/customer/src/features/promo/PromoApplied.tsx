import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import { BadgePercent, PartyPopper } from 'lucide-react-native';
import { Text, useTheme, radius, space } from '@catodrive/ui';
import { formatMoney } from '@catodrive/core/web/lib/utils/format';

type Money = { amount: number; currency: string };

const SPARKS = Array.from({ length: 14 }, (_, i) => {
  const angle = (i / 14) * Math.PI * 2;
  const dist = 70 + (i % 3) * 22;
  return { dx: Math.cos(angle) * dist, dy: Math.sin(angle) * dist * 0.6, tone: i % 3 };
});

/** The moment a promo code lands: the ticket pops in with a burst, the saving in big type, then the new total. */
export function PromoApplied({ code, saved, before, after, label }: { code: string; saved: Money; before?: Money; after?: Money; label?: string }) {
  const { c } = useTheme();
  const pop = useRef(new Animated.Value(0)).current;
  const burst = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let live = true;
    pop.setValue(0);
    burst.setValue(0);
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!live) return;
      if (reduce) { pop.setValue(1); burst.setValue(1); return; }
      Animated.parallel([
        Animated.spring(pop, { toValue: 1, friction: 5, tension: 120, useNativeDriver: true }),
        Animated.timing(burst, { toValue: 1, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      ]).start();
    });
    AccessibilityInfo.announceForAccessibility(`Code ${code} applied. You saved ${formatMoney(saved)}.`);
    return () => { live = false; };
  }, [code, saved.amount, pop, burst, saved]);

  const sparkColor = [c.success, c.primary, c.warning];
  return (
    <Animated.View style={{ opacity: pop, transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }] }}>
      <View pointerEvents="none" style={styles.sparks}>
        {SPARKS.map((s, i) => (
          <Animated.View
            key={i}
            style={[styles.spark, {
              backgroundColor: sparkColor[s.tone],
              opacity: burst.interpolate({ inputRange: [0, 0.1, 1], outputRange: [0, 1, 0] }),
              transform: [
                { translateX: burst.interpolate({ inputRange: [0, 1], outputRange: [0, s.dx] }) },
                { translateY: burst.interpolate({ inputRange: [0, 1], outputRange: [0, s.dy] }) },
              ],
            }]}
          />
        ))}
      </View>
      <View style={[styles.ticket, { borderColor: c.success, backgroundColor: c.successSoft }]}>
        <View style={[styles.notch, { left: -11, borderColor: c.success, backgroundColor: c.background }]} />
        <View style={[styles.notch, { right: -11, borderColor: c.success, backgroundColor: c.background }]} />
        <View style={styles.row}>
          <View style={[styles.chip, { backgroundColor: c.success }]}>
            <BadgePercent size={14} color="#fff" />
            <Text variant="small" style={{ color: '#fff', fontWeight: '700', letterSpacing: 0.5 }}>{code}</Text>
          </View>
          <PartyPopper size={20} color={c.success} />
        </View>
        <Text variant="label" style={{ color: c.success, marginTop: space.sm }}>Code applied. You just saved</Text>
        <Text variant="display" style={{ color: c.success, fontVariant: ['tabular-nums'] }}>{formatMoney(saved)}</Text>
        {label ? <Text variant="caption" tone="muted">{label}</Text> : null}
        {before && after && before.amount > after.amount ? (
          <View style={[styles.total, { borderColor: c.success }]}>
            <Text variant="caption" tone="muted">New total</Text>
            <Text variant="caption" tone="muted" style={{ textDecorationLine: 'line-through' }}>{formatMoney(before)}</Text>
            <Text variant="heading" style={{ marginLeft: 'auto', fontVariant: ['tabular-nums'] }}>{formatMoney(after)}</Text>
          </View>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sparks: { position: 'absolute', left: '50%', top: '50%', zIndex: -1 },
  spark: { position: 'absolute', width: 8, height: 8, borderRadius: 4 },
  ticket: { borderWidth: 2, borderStyle: 'dashed', borderRadius: radius.lg, paddingHorizontal: space.lg, paddingVertical: space.md, overflow: 'visible' },
  notch: { position: 'absolute', top: '50%', marginTop: -10, width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderStyle: 'dashed' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  total: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm, borderTopWidth: 1, borderStyle: 'dashed', marginTop: space.sm, paddingTop: space.sm },
});
