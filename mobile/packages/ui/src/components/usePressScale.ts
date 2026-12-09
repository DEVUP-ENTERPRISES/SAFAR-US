import { useRef } from 'react';
import { Animated } from 'react-native';

// Native-feeling press: a quick spring down to `to` and back, on the UI thread.
export function usePressScale(to = 0.97) {
  const scale = useRef(new Animated.Value(1)).current;
  const spring = (value: number) => Animated.spring(scale, { toValue: value, useNativeDriver: true, speed: 40, bounciness: value === 1 ? 6 : 0 }).start();
  return {
    style: { transform: [{ scale }] },
    onPressIn: () => spring(to),
    onPressOut: () => spring(1),
  };
}
