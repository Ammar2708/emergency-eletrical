import { SafeError } from '@/lib/SafeError';
import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';

export function useOwnerResource<T>(key: string, loader: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<{ key: string; data: T | null; loading: boolean; refreshing: boolean; error: string | null }>({
    key, data: null, loading: true, refreshing: false, error: null,
  });
  const controller = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const load = useCallback(async (refresh = false) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const request = ++sequence.current;
    setState((previous) => ({ key, data: previous.key === key ? previous.data : null, loading: !refresh, refreshing: refresh, error: null }));
    try {
      const data = await loader(current.signal);
      if (!current.signal.aborted && request === sequence.current) setState({ key, data, loading: false, refreshing: false, error: null });
    } catch (error) {
      if (!current.signal.aborted && request === sequence.current) {
        setState((previous) => ({ ...previous, loading: false, refreshing: false, error: error instanceof SafeError ? error.message : 'Could not load employee data. Please try again.' }));
      }
    }
  }, [key, loader]);
  useFocusEffect(useCallback(() => {
    void load();
    return () => { controller.current?.abort(); };
  }, [load]));
  const update = useCallback((updater: (data: T) => T) => {
    setState((previous) => previous.key === key && previous.data !== null
      ? { ...previous, data: updater(previous.data) } : previous);
  }, [key]);
  return {
    data: state.key === key ? state.data : null,
    loading: state.key !== key || state.loading,
    refreshing: state.refreshing,
    error: state.key === key ? state.error : null,
    reload: load,
    update,
  };
}
