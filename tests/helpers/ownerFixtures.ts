import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { expect, type Page } from '@playwright/test';
import type { EmployeeProfile, EmployeeDevice, Attendance } from '../../src/types/database';

export const OWNER_ID = '10000000-0000-4000-8000-000000000001';
export const ALICE_ID = '10000000-0000-4000-8000-000000000002';
export const BOB_ID = '10000000-0000-4000-8000-000000000003';
export const DISABLED_ID = '10000000-0000-4000-8000-000000000004';
export const DEVICE_ID = '20000000-0000-4000-8000-000000000001';

export async function ownerFixtures(page: Page) {
  const profile = (id: string, full_name: string, email: string, phone: string, active = true): EmployeeProfile => ({
    id, role: 'employee', full_name, email, phone, active, must_change_password:false,created_at: '2026-11-01T09:00:00Z', location_consent_at: null,
  });
  const device = (id: string, employee_id: string, device_name: string, status: EmployeeDevice['status'] = 'active'): EmployeeDevice & { employee_id: string } => ({
    id, employee_id, device_name, platform: 'android', last_seen_minutes: status === 'stale' ? 11 : 3, status,
  });
  const state = {
    profiles: [
      { ...profile(OWNER_ID, 'Owner', 'owner@example.com', '0500000000'), role: 'owner' as const },
      profile(ALICE_ID, 'Alice Rahman', 'alice@example.com', '050 111 2345'),
      profile(BOB_ID, 'Bob Khan', 'bob@example.com', '050 222 2345'),
      profile(DISABLED_ID, 'Cara James', 'cara@example.com', '050 333 2345', false),
    ],
    devices: [
      device(DEVICE_ID, ALICE_ID, 'Samsung phone'),
      device('20000000-0000-4000-8000-000000000002', ALICE_ID, 'Work tablet'),
      device('20000000-0000-4000-8000-000000000003', ALICE_ID, 'Old phone', 'signed_out'),
      device('20000000-0000-4000-8000-000000000004', BOB_ID, 'Bob phone'),
      device('20000000-0000-4000-8000-000000000005', ALICE_ID, 'Laptop', 'stale'),
    ],
    attendance: [
      { id: '30000000-0000-4000-8000-000000000001', employee_id: ALICE_ID, clock_in_at: '2026-11-22T08:00:00Z', clock_out_at: null, clock_in_lat: 25.2, clock_in_lng: 55.3, clock_out_lat: null, clock_out_lng: null },
      { id: '30000000-0000-4000-8000-000000000002', employee_id: BOB_ID, clock_in_at: '2026-11-22T08:00:00Z', clock_out_at: '2026-11-22T09:00:00Z', clock_in_lat: 25.2, clock_in_lng: 55.3, clock_out_lat: null, clock_out_lng: null },
      { id: '30000000-0000-4000-8000-000000000003', employee_id: DISABLED_ID, clock_in_at: '2026-11-22T08:00:00Z', clock_out_at: null, clock_in_lat: 25.2, clock_in_lng: 55.3, clock_out_lat: null, clock_out_lng: null },
    ] as Attendance[],
    requests: [] as { name: string; body: Record<string, unknown> }[],
    failure: null as { name: string; status: number; code: string; message: string } | null,
    profileReadFails: false,
    deviceSchemaMissing: false,
    gates: new Map<string, Promise<void>>(),
  };
  function matches(value: string, filter: string | null): boolean {
    if (!filter) return true;
    if (filter.startsWith('eq.')) return value === filter.slice(3);
    if (filter.startsWith('in.(')) return filter.slice(4, -1).split(',').includes(value);
    return false;
  }
  await page.route('https://workforce-test.supabase.co/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const params = url.searchParams;
    const offset = Number(params.get('offset') ?? 0);
    const limit = Number(params.get('limit') ?? 1000);
    const rows = async (data: unknown[]) => {
      const paged = data.slice(offset, offset + limit);
      await route.fulfill({ json: request.headers().accept?.includes('vnd.pgrst.object') ? paged[0] ?? null : paged });
    };
    if (url.pathname === '/auth/v1/token') {
      const issuedAt = Math.floor(Date.now() / 1000);
      const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
      await route.fulfill({ json: {
        access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: OWNER_ID, aud: 'authenticated', role: 'authenticated', exp: issuedAt + 3600, iat: issuedAt })}.fake-signature`,
        refresh_token: 'test-refresh-token', token_type: 'bearer', expires_in: 3600, expires_at: issuedAt + 3600,
        user: { id: OWNER_ID, aud: 'authenticated', role: 'authenticated', email: 'owner@example.com', created_at: '2026-11-01T09:00:00Z', app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {} },
      } });
    } else if (url.pathname === '/auth/v1/logout') {
      await route.fulfill({ status: 204 });
    } else if(url.pathname==='/rest/v1/rpc/app_session_valid') {await route.fulfill({json:true});
    } else if (url.pathname === '/rest/v1/profiles') {
      if (state.profileReadFails && params.get('role') === 'eq.employee') {
        await route.fulfill({ status: 403, json: { message: 'Permission denied' } });
        return;
      }
      await rows(state.profiles.filter((profile) => matches(profile.id, params.get('id')) && matches(profile.role, params.get('role'))));
    } else if (url.pathname === '/rest/v1/attendance') {
      await rows(state.attendance.filter((row) => matches(row.employee_id, params.get('employee_id')) && (params.get('clock_out_at') !== 'is.null' || row.clock_out_at === null)));
    } else if (url.pathname === '/rest/v1/rpc/owner_employee_devices') {
      if (state.deviceSchemaMissing) {
        await route.fulfill({ status: 404, json: { code: 'PGRST202', message: 'private schema details' } });
        return;
      }
      const { p_employee_ids, p_include_devices } = request.postDataJSON() as { p_employee_ids: string[]; p_include_devices: boolean };
      await route.fulfill({ json: p_employee_ids.map((id) => {
        const devices = state.devices.filter((row) => row.employee_id === id);
        return { employee_id: id, active_device_count: devices.filter((row) => row.status === 'active').length, devices: p_include_devices ? devices : [] };
      }) });
    } else if (url.pathname.startsWith('/functions/v1/')) {
      const name = url.pathname.split('/').at(-1)!;
      const body = request.postDataJSON() as Record<string, unknown>;
      state.requests.push({ name, body });
      const gate = state.gates.get(name);
      if (gate) { state.gates.delete(name); await gate; }
      if (state.failure?.name === name) {
        const failure = state.failure;
        await route.fulfill({ status: failure.status, json: { error: { code: failure.code, message: failure.message } } });
        return;
      }
      if (name === 'create-employee') {
        if (state.profiles.some((profile) => profile.email === body.email)) {
          await route.fulfill({ status: 409, json: { error: { code: 'employee_creation_failed', message: 'Employee could not be created.' } } });
          return;
        }
        const id = randomUUID();
        state.profiles.push(profile(id, body.full_name as string, body.email as string, body.phone as string));
        await route.fulfill({ status: 201, json: { employee_id: id } });
      } else if (name === 'signout-device') {
        const device = state.devices.find((row) => row.id === body.device_id)!;
        state.devices.filter((row) => row.employee_id === device.employee_id).forEach((row) => { row.status = 'signed_out'; });
        await route.fulfill({ json: { device_id: device.id, employee_id: device.employee_id, revoked_sessions: 2, scope: 'employee_all_sessions' } });
      } else if (name === 'reset-employee-password') {
        state.devices.filter((row) => row.employee_id === body.employee_id).forEach((row) => { row.status = 'signed_out'; });
        await route.fulfill({ json: { employee_id: body.employee_id, revoked_sessions: 2 } });
      } else if (name === 'remove-employee') {
        const employee = state.profiles.find((row) => row.id === body.employee_id)!;
        employee.active = false;
        state.devices.filter((row) => row.employee_id === employee.id).forEach((row) => { row.status = 'signed_out'; });
        await route.fulfill({ json: { employee_id: employee.id, active: false, revoked_sessions: 2 } });
      } else {
        throw new Error(`Unexpected function ${name}`);
      }
    } else {
      throw new Error(`Unexpected request ${url.pathname}`);
    }
  });
  const signIn = async () => {
    await page.goto('/sign-in');
    await page.getByRole('textbox', { name: 'Email', exact: true }).fill('owner@example.com');
    await page.getByLabel('Password', { exact: true }).fill('owner-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Employees', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'View employee Alice Rahman' })).toBeVisible();
  };
  const defer = (name: string) => {
    let release!: () => void;
    state.gates.set(name, new Promise<void>((resolve) => { release = resolve; }));
    return release;
  };
  return { state, signIn, defer };
}
