import { Animated, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ReactNode } from 'react';
import { useTheme } from '../theme/theme';
import { radius, space } from '../theme/tokens';
import { usePressScale } from './usePressScale';

export interface CardProps {
  children: ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  accessibilityLabel?: string;
}

export function Card({ children, onPress, style, padded = true, accessibilityLabel }: CardProps) {
  const { c, dark } = useTheme();
  const base = [styles.card, { backgroundColor: c.card, borderColor: c.border, padding: padded ? space.lg : 0 }, !dark && styles.shadow, style];
  const press = usePressScale(0.985);
  if (!onPress) return <View style={base}>{children}</View>;
  const { outer, inner } = splitLayout(StyleSheet.flatten(style) ?? {});
  return (
    <Animated.View style={[outer, press.style]}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      android_ripple={{ color: 'rgba(0,0,0,0.06)' }}
      style={({ pressed }) => [styles.card, { backgroundColor: c.card, borderColor: c.border, padding: padded ? space.lg : 0 }, !dark && styles.shadow, inner, outer.width !== undefined && { width: '100%' }, pressed && { opacity: 0.96 }]}
    >
      {children}
    </Pressable>
    </Animated.View>
  );
}

const LAYOUT = new Set(['flex', 'flexGrow', 'flexShrink', 'flexBasis', 'width', 'minWidth', 'maxWidth', 'alignSelf', 'margin', 'marginTop', 'marginBottom', 'marginLeft', 'marginRight', 'marginHorizontal', 'marginVertical', 'marginStart', 'marginEnd']);

// Sizing and margins belong on the animated wrapper so the scale effect doesn't change layout.
function splitLayout(s: ViewStyle) {
  const outer: ViewStyle = {};
  const inner: ViewStyle = {};
  for (const [k, v] of Object.entries(s)) (LAYOUT.has(k) ? outer : inner)[k as keyof ViewStyle] = v as never;
  return { outer, inner };
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  shadow: { shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
});
