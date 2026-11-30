import 'react-native-url-polyfill/auto';

import { createClient, processLock, type SupabaseClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';

import type { Database } from '@/types/database';
import { prepareSupabase, readSupabaseConfiguration, type StartupIssue } from '@/lib/supabaseSetup';

let storageKey = 'workforce-auth';
const sessionStorage = {
  async getItem(key: string) {
    if (Platform.OS === 'web') {
      // AsyncStorage's web adapter uses localStorage and needs a browser.
      if (typeof window === 'undefined') return null;
    }
    const { default: AsyncStorage } = await import('@react-native-async-storage/async-storage');
    return AsyncStorage.getItem(key);
  },
  async setItem(key: string, value: string) {
    if (Platform.OS === 'web' && typeof window === 'undefined') return;
    const { default: AsyncStorage } = await import('@react-native-async-storage/async-storage');
    await AsyncStorage.setItem(key, value);
  },
  async removeItem(key: string) {
    if (Platform.OS === 'web' && typeof window === 'undefined') return;
    const { default: AsyncStorage } = await import('@react-native-async-storage/async-storage');
    await AsyncStorage.removeItem(key);
  },
};

// No client construction or native module loading at import time. The root
// waits for initialization before mounting auth or authenticated screens.
export let supabase: SupabaseClient<Database> | null = null;
export let supabaseConfigurationError: string | null = null;
let initialization: Promise<StartupIssue | null> | null = null;

export function initializeSupabase(): Promise<StartupIssue | null> {
  if (supabase) return Promise.resolve(null);
  if (initialization) return initialization;
  initialization = (async () => {
    // Expo inlines static EXPO_PUBLIC property access. Do not destructure env.
    const configuration = readSupabaseConfiguration(
      process.env.EXPO_PUBLIC_SUPABASE_URL,
      process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
      __DEV__,
    );
    const result = await prepareSupabase(configuration, sessionStorage.getItem, ({ url, key, storageKey: keyName }) => {
      storageKey = keyName;
      return createClient<Database>(url, key, {
        global: { fetch: (input, init) => fetch(input, { ...init, ...(Platform.OS === 'web' ? { cache: 'no-store' as RequestCache } : {}) }) },
        auth: {
          storage: sessionStorage,
          storageKey,
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: false,
          ...(Platform.OS !== 'web' ? { lock: processLock } : {}),
        },
      });
    });
    supabase = result.client;
    supabaseConfigurationError = result.issue?.kind === 'configuration' ? result.issue.message : null;
    return result.issue;
  })().finally(() => { initialization = null; });
  return initialization;
}

export async function purgeLocalSession() {
  // Local removal still happens if the network logout cannot reach Auth.
  try {await supabase?.auth.signOut({scope:'local'});} catch {/* Purge regardless. */}
  await sessionStorage.removeItem(storageKey);
  await sessionStorage.removeItem(`${storageKey}-code-verifier`);
  supabase?.realtime.disconnect();
}
