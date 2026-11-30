import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';

function isForeground() {
  return Platform.OS === 'web' ? document.visibilityState === 'visible' : AppState.currentState === 'active';
}
export function useForeground() {
  const [foreground, setForeground] = useState(isForeground);
  useEffect(() => {
    const update = () => setForeground(isForeground());
    const subscription = AppState.addEventListener('change', update);
    if (Platform.OS === 'web') document.addEventListener('visibilitychange', update);
    return () => {
      subscription.remove();
      if (Platform.OS === 'web') document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return foreground;
}
