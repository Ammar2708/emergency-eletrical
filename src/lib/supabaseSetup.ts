import { isPublicSupabaseKey } from './publicConfig';

export type StartupIssue = { kind: 'configuration' | 'storage' | 'startup'; message: string };
type Configuration = { url: string; key: string; storageKey: string };

// Only authored messages reach the UI; SDK exceptions can contain credentials.
export function readSupabaseConfiguration(url: string | undefined, key: string | undefined, development = false): Configuration | StartupIssue {
  try {
    if (!url?.trim() || !key?.trim()) return { kind: 'configuration', message: 'The Supabase public configuration is missing. Ask your administrator to rebuild the app with both EXPO_PUBLIC_SUPABASE variables.' };
    if (!isPublicSupabaseKey(key.trim())) return { kind: 'configuration', message: 'The Supabase public key is invalid. Ask your administrator to check the build configuration.' };
    const origin = new URL(url.trim());
    if ((origin.protocol !== 'https:' && !(development && origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname))) || origin.username || origin.password || origin.search || origin.hash || (origin.pathname !== '/' && origin.pathname !== '')) {
      return { kind: 'configuration', message: 'The Supabase project URL is invalid. Ask your administrator to check the build configuration.' };
    }
    return { url: url.trim(), key: key.trim(), storageKey: `sb-${origin.hostname.split('.')[0]}-auth-token` };
  } catch {
    return { kind: 'configuration', message: 'The Supabase project URL is invalid. Ask your administrator to check the build configuration.' };
  }
}

export async function prepareSupabase<T>(configuration: Configuration | StartupIssue, checkStorage: (key: string) => Promise<unknown>, create: (configuration: Configuration) => T): Promise<{ client: T; issue: null } | { client: null; issue: StartupIssue }> {
  if ('kind' in configuration) return { client: null, issue: configuration };
  try { await checkStorage(configuration.storageKey); } catch {
    return { client: null, issue: { kind: 'storage', message: 'Session storage could not be opened. Please try again. If this continues, restart the app or check its storage settings.' } };
  }
  try { return { client: create(configuration), issue: null }; } catch {
    return { client: null, issue: { kind: 'startup', message: 'The sign-in service could not start. Please try again.' } };
  }
}
