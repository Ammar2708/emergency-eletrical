import { useRef, useState } from 'react';
import { Platform, type GestureResponderEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

// RefreshControl provides native pull-to-refresh. React Native Web needs touch
// handling for the same gesture on iPhone Safari; a refresh button also remains.
export function usePullRefresh(onRefresh: () => void, refreshing: boolean) {
  const scrollY = useRef(0);
  const startY = useRef<number | null>(null);
  const distance = useRef(0);
  const [pullDistance, setPullDistance] = useState(0);
  const touchY = (event: GestureResponderEvent) => event.nativeEvent.touches?.[0]?.pageY
    ?? event.nativeEvent.changedTouches?.[0]?.pageY ?? event.nativeEvent.pageY;
  const reset = () => { startY.current = null; distance.current = 0; setPullDistance(0); };
  const touchProps = Platform.OS === 'web' ? {
    onTouchStart: (event: GestureResponderEvent) => {
      if (scrollY.current <= 0 && !refreshing) startY.current = touchY(event);
    },
    onTouchMove: (event: GestureResponderEvent) => {
      if (startY.current === null || scrollY.current > 0 || refreshing) return;
      distance.current = Math.max(0, Math.min(110, touchY(event) - startY.current));
      setPullDistance(distance.current);
    },
    onTouchEnd: () => { const shouldRefresh = distance.current >= 70; reset(); if (shouldRefresh && !refreshing) onRefresh(); },
    onTouchCancel: reset,
  } : {};
  return {
    pullDistance, touchProps,
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => { scrollY.current = event.nativeEvent.contentOffset.y; },
  };
}
