import { defineConfig } from '@playwright/test';

const webUrl = `http://${process.env.PLAYWRIGHT_WEB_HOST ?? '127.0.0.1'}:8087`;

export default defineConfig({
  testDir: './tests',
  testIgnore: '**/production/**',
  fullyParallel: true,
  workers: 2,
  timeout: 60000,
  use: {
    baseURL: webUrl,
    viewport: { width: 390, height: 844 },
    channel: process.env.PLAYWRIGHT_CHANNEL,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run web -- --port 8087 --localhost',
    url: webUrl,
    timeout: 120000,
    reuseExistingServer: false,
    env: {
      CI: '1',
      EXPO_NO_TELEMETRY: '1',
      // Deliberately fake values. Every Supabase request is intercepted by tests.
      EXPO_PUBLIC_SUPABASE_URL: 'https://workforce-test.supabase.co',
      EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_00000000000000000000000000000000',
    },
  },
});
