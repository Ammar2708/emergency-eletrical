import { expect, test, type Page } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { APP_VERSION, COMPANY_NAME } from '../src/config/company';
import { DEVICE_HEARTBEAT_MS } from '../src/config/devices';

const userId = '00000000-0000-4000-8000-000000000001';

async function mockSupabase(page: Page, initialRole: string | null, failProfile = false) {
  const state = { role: initialRole, failProfile,active:true,mustChange:false,validSession:true,consent:true,currentPassword:'test-password',passwordUpdateFails:false,consentCalls:0 };
  const passwordChanges:unknown[]=[];
  const presence = {
    registrations: [] as { p_device_id: string; p_device_name: string; p_platform: string }[],
    failRegistration: false,
    events: [] as string[],
  };
  await page.route('https://workforce-test.supabase.co/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/auth/v1/token') {
      if (route.request().postDataJSON()?.password !== state.currentPassword && url.searchParams.get('grant_type') === 'password') {
        await route.fulfill({ status: 400, json: { code: 'invalid_credentials', message: 'private-auth-canary' } }); return;
      }
      const issuedAt = Math.floor(Date.now() / 1000);
      const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: userId, aud: 'authenticated', role: 'authenticated', exp: issuedAt + 3600, iat: issuedAt })}.fake-signature`;
      await route.fulfill({ json: {
        access_token: token,
        refresh_token: 'test-refresh-token',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: issuedAt + 3600,
        user: {
          id: userId, aud: 'authenticated', role: 'authenticated', email: 'member@example.com',
          created_at: new Date().toISOString(),
          app_metadata: { provider: 'email', providers: ['email'] },
          // A role in editable user metadata must never grant owner access.
          user_metadata: { role: 'owner' },
        },
      } });
    } else if(url.pathname==='/auth/v1/user' && route.request().method()==='PUT') {
      if(state.passwordUpdateFails) {await route.fulfill({status:422,json:{code:'weak_password',message:'private-password-canary'}});return;}
      const body=route.request().postDataJSON();passwordChanges.push(body);state.mustChange=false;state.currentPassword=body.password;
      await route.fulfill({json:{id:userId,aud:'authenticated',role:'authenticated',email:'member@example.com',app_metadata:{},user_metadata:{}}});
    } else if (url.pathname === '/rest/v1/profiles') {
      if (url.searchParams.get('role') === 'eq.employee' && !url.searchParams.has('id')) {
        await route.fulfill({ json: [] });
        return;
      }
      expect(url.searchParams.get('id')).toBe(`eq.${userId}`);
      if (state.failProfile) {
        await route.fulfill({ status: 403, json: { code: '42501', message: 'Permission denied' } });
      } else {
        await route.fulfill({ json: state.role ? [{ id: userId, role: state.role,active:state.active,must_change_password:state.mustChange }] : [] });
      }
    } else if(url.pathname==='/rest/v1/rpc/app_session_valid') {await route.fulfill({json:state.validSession});
    } else if (url.pathname === '/rest/v1/rpc/register_device') {
      presence.registrations.push(route.request().postDataJSON());
      if (presence.failRegistration) {
        await route.fulfill({ status: 404, json: { code: 'PGRST202', message: 'private-device-canary' } });
      } else await route.fulfill({ status: 204 });
    } else if (url.pathname === '/rest/v1/rpc/sign_out_current_device') {
      presence.events.push('deactivate');
      await route.fulfill({ status: 204 });
    } else if (url.pathname === '/rest/v1/rpc/attendance_context') {
      await route.fulfill({ json: { server_time: '2026-11-22T09:00:00Z', day_start: '2026-11-21T20:00:00Z', day_end: '2026-11-22T20:00:00Z', full_name: 'Employee', location_consent_at: state.consent ? '2026-11-01T09:00:00Z' : null, location_consent_version: state.consent ? 2 : 1, open_shift: null, first_clock_in_today: null, total_today_seconds: 0 } });
    } else if (url.pathname === '/rest/v1/rpc/accept_location_consent') {
      state.consent=true;state.consentCalls++;await route.fulfill({json:'2026-11-22T09:00:00Z'});
    } else if (['/rest/v1/attendance', '/rest/v1/devices'].includes(url.pathname)) {
      await route.fulfill({ json: [] });
    } else if (url.pathname === '/auth/v1/logout') {
      presence.events.push('auth_logout');
      await route.fulfill({ status: 204 });
    } else {
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    }
  });
  return Object.assign(state,{passwordChanges, presence});
}

async function signIn(page: Page, password='test-password') {
  await page.goto('/sign-in');
  await expect(page.getByText(`Version ${APP_VERSION}`, { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill('member@example.com');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('employee device registration retries, survives a restored session, and deactivates before Auth logout', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    // Keep normal Auth storage working, but simulate a blocked local device ID.
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'workforce-device-id' && this === localStorage) throw new DOMException('Blocked', 'SecurityError');
      original.call(this, key, value);
    };
  });
  const warnings: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'warning' && message.text().includes('Device presence request failed')) warnings.push(message.text());
  });
  const { presence } = await mockSupabase(page, 'employee');
  presence.failRegistration = true;
  await signIn(page);
  await expect(page).toHaveURL(/\/employee$/);
  await expect.poll(() => warnings.join(' ')).toContain('PGRST202');
  expect(warnings.join(' ')).not.toContain('private-device-canary');
  const [first] = presence.registrations;
  expect(first).toEqual({ p_device_id: expect.stringMatching(/^[0-9a-f-]{36}$/), p_device_name: expect.any(String), p_platform: 'web' });
  expect(await page.evaluate(() => sessionStorage.getItem('workforce-device-id'))).toBe(first.p_device_id);
  presence.failRegistration = false;
  await page.clock.fastForward(DEVICE_HEARTBEAT_MS);
  await expect.poll(() => presence.registrations.length).toBeGreaterThanOrEqual(2);

  const before = presence.registrations.length;
  await page.reload();
  await expect(page).toHaveURL(/\/employee$/);
  await expect.poll(() => presence.registrations.length).toBeGreaterThan(before);
  expect(presence.registrations.every((item) => item.p_device_id === first.p_device_id)).toBe(true);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  expect(presence.events).toEqual(['deactivate', 'auth_logout']);
});

for (const role of ['owner', 'employee'] as const) {
  test(`${role}: redirects, persists, blocks the other role, and clears sign-out`, async ({ page }) => {
    await mockSupabase(page, role);
    await signIn(page);
    await expect(page).toHaveURL(new RegExp(`/${role}$`));
    await expect(page.getByText(`${role.toUpperCase()} WORKSPACE`, { exact: true })).toBeVisible();
    await expect(page.getByText(`Version ${APP_VERSION}`, { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: COMPANY_NAME, exact: true })).toBeVisible();
    await expect(page).toHaveTitle(COMPANY_NAME);

    await page.reload();
    await expect(page.getByText(`${role.toUpperCase()} WORKSPACE`, { exact: true })).toBeVisible();
    await page.goto(role === 'owner' ? '/employee' : '/owner');
    await expect(page).toHaveURL(new RegExp(`/${role}$`));
    if (role === 'employee') {
      for (const path of ['/employees/add', `/employees/${userId}`, '/attendance', '/tasks', '/tasks/new', `/tasks/${userId}`, '/reports', '/settings']) {
        await page.goto(path);
        await expect(page).toHaveURL(/\/employee$/);
      }
    }
    if (role === 'owner') {
      for (const path of ['/my-tasks', `/my-tasks/${userId}`, '/my-hours', '/employee-settings']) {
        await page.goto(path);
        await expect(page).toHaveURL(/\/owner$/);
      }
    }

    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    const sessionKeys = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.endsWith('-auth-token')));
    expect(sessionKeys).toEqual([]);
    await page.goto(`/${role}`);
    await expect(page).toHaveURL(/\/sign-in$/);
  });
}

test('signed-out deep links cannot open either workspace', async ({ page }) => {
  await mockSupabase(page, 'owner');
  for (const path of ['/owner', '/employee', '/employees/add', `/employees/${userId}`, '/attendance', '/tasks/new', `/tasks/${userId}`, '/my-tasks', '/reports', '/settings', '/my-hours', '/employee-settings']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole('heading', { name: COMPANY_NAME, exact: true })).toBeVisible();
    await expect(page.getByText('Staff login', { exact: true })).toBeVisible();
    await expect(page).toHaveTitle(COMPANY_NAME);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/sign-in-mobile.png', fullPage: true });
});

for (const role of [null, 'admin']) {
  test(`missing or unsupported profile role (${role}) grants no access`, async ({ page }) => {
    await mockSupabase(page, role);
    await signIn(page);
    await expect(page).toHaveURL(/\/access$/);
    await expect(page.getByRole('alert')).toContainText('does not have an assigned role');
    for (const path of ['/owner', '/employee']) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/access$/);
    }
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
  });
}

test('failed profile lookup blocks access and retry recovers', async ({ page }) => {
  const state = await mockSupabase(page, 'employee', true);
  await signIn(page);
  await expect(page).toHaveURL(/\/access$/);
  await expect(page.getByRole('alert')).toContainText('access could not be checked');
  state.failProfile = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveURL(/\/employee$/);
});

test('a changed database role is re-read after session restoration', async ({ page }) => {
  const state = await mockSupabase(page, 'owner');
  await signIn(page);
  await expect(page).toHaveURL(/\/owner$/);
  state.role = 'employee';
  await page.reload();
  await expect(page).toHaveURL(/\/employee$/);
  await expect(page.getByText('OWNER WORKSPACE', { exact: true })).toHaveCount(0);
});

test('owner-assigned password opens first-time consent directly and acceptance is remembered',async({page})=>{
  const state=await mockSupabase(page,'employee');state.mustChange=true;state.consent=false;
  await signIn(page);await expect(page).toHaveURL(/\/employee$/);
  await expect(page.getByRole('heading',{name:'Location consent',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Clock In',exact:true})).toBeDisabled();
  await expect(page.getByLabel('New password',{exact:true})).toHaveCount(0);
  expect(state.passwordChanges).toHaveLength(0);
  await page.getByRole('button',{name:'Accept',exact:true}).click();
  await expect(page.getByRole('button',{name:'Clock In',exact:true})).toBeEnabled();
  await page.reload();await expect(page).toHaveURL(/\/employee$/);
  await expect(page.getByRole('heading',{name:'Location consent',exact:true})).toHaveCount(0);
  expect(state.consentCalls).toBe(1);expect(state.passwordChanges).toHaveLength(0);
});

for(const role of ['owner','employee'] as const) test(`${role} access ignores a legacy true password flag`,async({page})=>{
  const state=await mockSupabase(page,role);state.mustChange=true;await signIn(page);
  await expect(page).toHaveURL(new RegExp(`/${role}$`));
  await page.reload();await expect(page).toHaveURL(new RegExp(`/${role}$`));
  await expect(page.getByText('Choose your own password before opening your workspace.',{exact:true})).toHaveCount(0);
  expect(state.passwordChanges).toHaveLength(0);
});

test('employee navigation has attendance, tasks, hours and header sign-out; old settings links go home', async ({ page }) => {
  const state = await mockSupabase(page, 'employee');
  await signIn(page);
  await expect(page).toHaveURL(/\/employee$/);
  for (const path of ['/employee-settings', '/settings', '/employee-settings/change-password']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/employee$/);
    await expect(page.getByRole('tab', { name: 'Attendance', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'My tasks', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'My hours', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Settings', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Change password', exact: true })).toHaveCount(0);
  }
  expect(state.passwordChanges).toHaveLength(0);
});
test('disabled or revoked sessions lose the workspace and local credentials',async({page})=>{
  const state=await mockSupabase(page,'employee');await signIn(page);await expect(page).toHaveURL(/\/employee$/);
  state.active=false;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(page).toHaveURL(/\/sign-in$/);
  expect(await page.evaluate(()=>Object.keys(localStorage).filter((key)=>key.endsWith('-auth-token')))).toEqual([]);
  await signIn(page);await expect(page).toHaveURL(/\/sign-in$/);await expect(page.getByRole('status')).toContainText('no longer available');
});
