import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { prepareSupabase, readSupabaseConfiguration } from '../src/lib/supabaseSetup';

const url = 'https://workforce-test.supabase.co';
const key = 'sb_publishable_00000000000000000000000000000000';

test('invalid or private configuration fails closed before storage or client creation', async () => {
  for (const [candidateUrl, candidateKey] of [[undefined, key], [url, undefined], ['not-a-url', key], [`${url}/path`, key], ['http://remote.example', key], [url, 'sb_secret_private-canary']]) {
    let calls = 0;
    const result = await prepareSupabase(readSupabaseConfiguration(candidateUrl, candidateKey), async () => { calls++; }, () => { calls++; return {}; });
    expect(calls).toBe(0);
    expect(result.client).toBeNull();
    expect(result.issue?.kind).toBe('configuration');
    expect(JSON.stringify(result)).not.toContain('private-canary');
  }
});

test('storage and SDK failures are recoverable and never expose exception details', async () => {
  const config = readSupabaseConfiguration(url, key);
  let clients = 0;
  const storageFailure = await prepareSupabase(config, async () => { throw new Error('private-storage-canary'); }, () => { clients++; return {}; });
  expect(storageFailure.issue?.kind).toBe('storage');
  expect(clients).toBe(0);
  const sdkFailure = await prepareSupabase(config, async () => null, () => { throw new Error('private-sdk-canary'); });
  expect(sdkFailure.issue?.kind).toBe('startup');
  expect(JSON.stringify([storageFailure, sdkFailure])).not.toContain('canary');
  const client = {};
  expect(await prepareSupabase(config, async () => null, () => client)).toEqual({ client, issue: null });
});

test('native auth lazily uses AsyncStorage, persists sessions and recovers from storage/SDK failures', async () => {
  const source = readFileSync('src/lib/supabase.ts', 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  let nativeCalls = 0, clientCalls = 0;
  let storageAvailable = false, sdkAvailable = false;
  const persisted = new Map<string, string>();
  const storage = {
    getItem: async (key: string) => persisted.get(key) ?? null,
    setItem: async (key: string, value: string) => { persisted.set(key, value); },
    removeItem: async (key: string) => { persisted.delete(key); },
  };
  let auth: { storage: typeof storage; storageKey: string; persistSession: boolean; detectSessionInUrl: boolean } | undefined;
  const exports: Record<string, unknown> = {};
  const client = { auth: {}, realtime: {} };
  runInNewContext(compiled, { exports, __DEV__: false, process: { env: { EXPO_PUBLIC_SUPABASE_URL: url, EXPO_PUBLIC_SUPABASE_ANON_KEY: key } }, require: (name: string) => {
    if (name === 'react-native-url-polyfill/auto') return {};
    if (name === 'react-native') return { Platform: { OS: 'android' } };
    if (name === '@/lib/supabaseSetup') return { prepareSupabase, readSupabaseConfiguration };
    if (name === '@supabase/supabase-js') return { createClient: (_url: string, _key: string, options: { auth: NonNullable<typeof auth> }) => { clientCalls++; if (!sdkAvailable) throw new Error('private-sdk-canary'); auth = options.auth; return client; }, processLock: () => {} };
    if (name === '@react-native-async-storage/async-storage') {
      nativeCalls++;
      if (!storageAvailable) throw new Error('private-native-canary');
      return { __esModule: true, default: storage };
    }
    throw new Error(`Unexpected dependency: ${name}`);
  } });
  expect(nativeCalls).toBe(0); expect(clientCalls).toBe(0); expect(exports.supabase).toBeNull();
  const initialize = exports.initializeSupabase as () => Promise<{ kind: string } | null>;
  expect((await initialize())?.kind).toBe('storage');
  storageAvailable = true;
  expect((await initialize())?.kind).toBe('startup');
  sdkAvailable = true;
  expect(await initialize()).toBeNull();
  expect(exports.supabase).toBe(client);
  expect(auth?.persistSession).toBe(true);
  expect(auth?.detectSessionInUrl).toBe(false);
  expect(auth?.storageKey).toBe('sb-workforce-test-auth-token');
  await auth!.storage.setItem(auth!.storageKey, 'fake-session');
  expect(persisted.get(auth!.storageKey)).toBe('fake-session');
  expect(await auth!.storage.getItem(auth!.storageKey)).toBe('fake-session');
  await auth!.storage.removeItem(auth!.storageKey);
  expect(persisted.size).toBe(0);
});

test('native map entry points retain the no-key fallback without any native Maps imports', () => {
  for (const [file, name, props] of [
    ['src/components/AppMap.tsx', 'default', {}],
    ['src/components/tasks/DestinationPicker.tsx', 'DestinationPicker', { lat: null, lng: null }],
    ['src/components/attendance/AttendanceMap.tsx', 'AttendanceMap', { employees: [] }],
  ] as const) {
    const compiled = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
    const exports: Record<string, (props: object) => unknown> = {};
    runInNewContext(compiled, { exports, require: (dependency: string) => {
      if (dependency === 'react-native') return { Text: 'Text', View: 'View' };
      if (dependency === 'react/jsx-runtime') return { jsx: (type: unknown, props: unknown) => ({ type, props }) };
      if (dependency === '@/components/owner/OwnerPage') return { ownerStyles: {} };
      throw new Error(`Unexpected native import: ${dependency}`);
    } });
    const result = exports[name](props);
    if (name !== 'AttendanceMap') expect(result).toBeNull();
    else expect(result).not.toBeNull(); // List fallback, with no native module loaded.
  }
});

test('missing inlined configuration shows App configuration error without mounting sign-in', async ({ page }) => {
  await page.route('**/*.bundle?**', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replaceAll(url, '');
    await route.fulfill({ response, body });
  });
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'App configuration error' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('public configuration is missing');
  await expect(page.getByRole('textbox', { name: 'Email', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'App configuration error' })).toBeVisible();
});

test('startup storage failure shows a safe error and retry restores sign-in', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { blockSessionStorage: true });
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if ((window as Window & { blockSessionStorage?: boolean }).blockSessionStorage && key.endsWith('-auth-token')) throw new Error('private-storage-canary');
      return getItem.call(this, key);
    };
  });
  await page.goto('/sign-in');
  await expect(page.getByRole('alert')).toContainText('Session storage');
  await expect(page.locator('body')).not.toContainText('private-storage-canary');
  await page.evaluate(() => { Object.assign(window, { blockSessionStorage: false }); });
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Email', exact: true })).toBeVisible();
});

// Uncaught runtime errors are tested against the production export: Expo's
// development overlay intentionally displays raw exceptions in development.
