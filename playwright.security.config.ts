import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir:'./tests/production',outputDir:'./test-results/security', workers:1,timeout:60000,
  use:{baseURL:'http://127.0.0.1:8088',viewport:{width:390,height:844},channel:process.env.PLAYWRIGHT_CHANNEL,trace:'retain-on-failure'},
  webServer:{command:'node scripts/serve-secure-test.mjs',url:'http://127.0.0.1:8088',reuseExistingServer:false,timeout:30000},
});
