import { useEffect } from 'react';
import { DEVICE_HEARTBEAT_MS } from '@/config/devices';
import { getDeviceIdentity } from '@/lib/deviceIdentity';
import { supabase } from '@/lib/supabase';
import { useForeground } from '@/lib/useForeground';

function logFailure(action: 'register' | 'sign_out', code: string) {
  if (__DEV__) console.warn('Device presence request failed', { action, code: /^(?:[0-9A-Z]{5}|PGRST\d{3}|device_storage_unavailable|device_platform_unsupported)$/.test(code) ? code : 'request_failed' });
}

export function useDevicePresence(employeeId?: string) {
  const foreground = useForeground();
  useEffect(() => {
    const client = supabase;
    if (!client || !employeeId || !foreground) return;
    const lifecycle = new AbortController();
    let pending = false;
    let request: AbortController | undefined;

    async function report() {
      if (pending || lifecycle.signal.aborted || !client) return;
      pending = true;
      const controller = new AbortController();
      request = controller;
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const device = await getDeviceIdentity();
        if (controller.signal.aborted) return;
        const { error } = await client.rpc('register_device', device).abortSignal(controller.signal);
        if (error && !lifecycle.signal.aborted) logFailure('register', error.code);
      } catch (error) {
        if (!lifecycle.signal.aborted) logFailure('register', error instanceof Error ? error.message : 'request_failed');
      } finally {
        clearTimeout(timeout);
        pending = false;
      }
    }

    void report();
    const timer = setInterval(() => void report(), DEVICE_HEARTBEAT_MS);
    return () => {
      clearInterval(timer);
      lifecycle.abort();
      request?.abort();
    };
  }, [employeeId, foreground]);
}

export async function signOutCurrentDevice() {
  if (!supabase) return;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => { controller.abort(); resolve(null); }, 3000);
    });
    const result = await Promise.race([supabase.rpc('sign_out_current_device').abortSignal(controller.signal), timeout]);
    if (!result) logFailure('sign_out', 'request_failed');
    else if (result.error) logFailure('sign_out', result.error.code);
  } catch {
    logFailure('sign_out', 'request_failed');
  } finally {
    clearTimeout(timer);
  }
}
