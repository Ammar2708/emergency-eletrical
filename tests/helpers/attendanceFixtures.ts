import { Buffer } from 'node:buffer';
import { expect, type Page, type WebSocketRoute } from '@playwright/test';
import type { AttendanceContext, EmployeePresence, LocationPoint, RouteQuality } from '../../src/types/attendance';
import type { Attendance } from '../../src/types/database';

export const EMPLOYEE_ID = '40000000-0000-4000-8000-000000000001';
export const SHIFT_ID = '50000000-0000-4000-8000-000000000001';
export async function attendanceFixtures(page: Page, role: 'employee' | 'owner' = 'employee', consent = true) {
  const state = {
    context: {
      server_time: '2026-11-22T08:00:00Z', day_start: '2026-11-21T20:00:00Z', day_end: '2026-11-22T20:00:00Z',
      full_name: 'Alex Electrician', location_consent_at: consent ? '2026-11-01T09:00:00Z' : null,
      location_consent_version: consent ? 2 : 1,
      open_shift: null, first_clock_in_today: null, total_today_seconds: 3600,
    } as AttendanceContext,
    employees: [
      { id: EMPLOYEE_ID, attendance_id: SHIFT_ID, full_name: 'Alex Electrician', clock_in_at: '2026-11-22T08:00:00Z', lat: 25.2, lng: 55.3, location_updated_at: '2026-11-22T08:00:00Z', has_worked_today: true },
      { id: '40000000-0000-4000-8000-000000000002', attendance_id: null, full_name: 'Sam Waiting', clock_in_at: null, lat: null, lng: null, location_updated_at: null, has_worked_today: false },
      { id: '40000000-0000-4000-8000-000000000003', attendance_id: null, full_name: 'Pat Finished', clock_in_at: null, lat: null, lng: null, location_updated_at: null, has_worked_today: true },
    ] as EmployeePresence[],
    calls: [] as { name: string; body: Record<string, unknown> }[],
    past: [] as Attendance[],
    points: [] as LocationPoint[],
    routeQuality: new Map<string, RouteQuality>(),
    failure: null as { name: string; code: string } | null,
    gate: null as Promise<void> | null,
    joins: [] as { socket: WebSocketRoute; join: string; topic: string; filters: { id: number; table: string }[] }[],
  };
  await page.addInitScript(() => {
    let watcher: PositionCallback | null = null;
    const position = (latitude = 25.25, longitude = 55.35): GeolocationPosition =>
      ({ coords: { latitude, longitude, accuracy: geo.accuracy }, timestamp: Date.now() } as GeolocationPosition);
    const geo = { mode: 'success', calls: 0, requests: [] as PositionOptions[], accuracy: 5,
      move: (lat: number, lng: number) => watcher?.(position(lat, lng)) };
    Object.assign(window, { testGeo: geo });
    Object.defineProperty(navigator.geolocation, 'getCurrentPosition', { configurable: true, value: (ok: PositionCallback, fail: PositionErrorCallback, options: PositionOptions) => {
      geo.calls++;
      geo.requests.push(options);
      if (geo.mode === 'success' || (!options.enableHighAccuracy && geo.mode.startsWith('fallback-'))) ok(position());
      else fail({ code: geo.mode === 'denied' ? 1 : geo.mode.endsWith('timeout') ? 3 : 2 } as GeolocationPositionError);
    } });
    Object.defineProperty(navigator.geolocation, 'watchPosition', { configurable: true, value: (ok: PositionCallback) => { watcher = ok; return 1; } });
    Object.defineProperty(navigator.geolocation, 'clearWatch', { configurable: true, value: () => { watcher = null; } });
  });
  await page.routeWebSocket('wss://workforce-test.supabase.co/**', (socket) => {
    socket.onMessage((message) => {
      const [join, ref, topic, event, payload] = JSON.parse(String(message));
      if (event === 'phx_join') {
        const filters = payload.config.postgres_changes.map((filter: object, i: number) => ({ ...filter, id: i + 1 }));
        state.joins.push({ socket, join, topic, filters });
        socket.send(JSON.stringify([join, ref, topic, 'phx_reply', { status: 'ok', response: { postgres_changes: filters } }]));
      } else if (event === 'heartbeat' || event === 'phx_leave') {
        socket.send(JSON.stringify([join, ref, topic, 'phx_reply', { status: 'ok', response: {} }]));
      }
    });
  });
  await page.route('https://workforce-test.supabase.co/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/auth/v1/token') {
      const issuedAt = Math.floor(Date.now() / 1000);
      const expiresIn = 4 * 3600;
      const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
      await route.fulfill({ json: {
        access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: EMPLOYEE_ID, aud: 'authenticated', role: 'authenticated', exp: issuedAt + expiresIn, iat: issuedAt })}.fake`,
        refresh_token: 'test-refresh-token', token_type: 'bearer', expires_in: expiresIn, expires_at: issuedAt + expiresIn,
        user: { id: EMPLOYEE_ID, aud: 'authenticated', role: 'authenticated', email: 'alex@example.com', created_at: '2026-11-01T09:00:00Z', app_metadata: {}, user_metadata: {} },
      } });
    } else if (url.pathname === '/rest/v1/profiles') {
      await route.fulfill({ json: url.searchParams.has('id') ? [{ id: EMPLOYEE_ID, role,active:true,must_change_password:false, full_name: 'Alex Electrician' }] : [] });
    } else if (url.pathname === '/auth/v1/logout') {
      await route.fulfill({ status: 204 });
    } else if (url.pathname === '/rest/v1/attendance') {
      const id = url.searchParams.get('id')?.slice(3);
      const shifts = id ? [state.context.open_shift, ...state.past].filter((shift) => shift?.id === id) : state.past;
      await route.fulfill({ json: shifts });
    } else if (url.pathname === '/rest/v1/employee_location_points') {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        state.calls.push({ name: 'location_point', body });
        await route.fulfill({ status: 201 });
      } else await route.fulfill({ json: state.points.filter((point) => `eq.${point.attendance_id}` === url.searchParams.get('attendance_id')) });
    } else if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const name = url.pathname.split('/').at(-1)!;
      const body = route.request().postDataJSON() ?? {};
      state.calls.push({ name, body });
      if (name === 'clock_in' && state.gate) await state.gate;
      if (state.failure?.name === name) {
        await route.fulfill({ status: 400, json: { code: state.failure.code, message: 'Database error' } }); return;
      }
      if(name==='app_session_valid') {await route.fulfill({json:true});}
      else if (name === 'register_device' || name === 'sign_out_current_device') {
        await route.fulfill({ status: 204 });
      } else if (name === 'owner_employee_devices') {
        await route.fulfill({ json: [] });
      }
      else if (name === 'accept_location_consent') {
        state.context.location_consent_at = state.context.server_time;
        state.context.location_consent_version = 2;
        await route.fulfill({ json: state.context.location_consent_at });
      } else if (name === 'clock_in') {
        state.context.open_shift = { id: SHIFT_ID, employee_id: EMPLOYEE_ID, clock_in_at: state.context.server_time, clock_in_lat: body.p_lat, clock_in_lng: body.p_lng, clock_out_at: null, clock_out_lat: null, clock_out_lng: null };
        state.context.first_clock_in_today = state.context.server_time;
        await route.fulfill({ json: state.context });
      } else if (name === 'clock_out') {
        state.context.open_shift = null;
        await route.fulfill({ json: state.context });
      } else if (name === 'attendance_context') {
        await route.fulfill({ json: state.context });
      } else if (name === 'owner_attendance_context') {
        await route.fulfill({ json: { server_time: state.context.server_time, employees: state.employees } });
      } else if (name === 'shift_location_quality') {
        await route.fulfill({ json: { ...state.routeQuality.get(body.p_attendance_id),
          server_time: state.context.server_time, points: state.points.filter((point) => point.attendance_id === body.p_attendance_id) } });
      } else throw new Error(`Unexpected attendance RPC ${name}`);
    } else throw new Error(`Unexpected request ${url.pathname}`);
  });
  return {
    state,
    calls: (name: string) => state.calls.filter((call) => call.name === name),
    async signIn() {
      await page.goto('/sign-in');
      await page.getByRole('textbox', { name: 'Email', exact: true }).fill('alex@example.com');
      await page.getByLabel('Password', { exact: true }).fill('test-password');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/${role}$`));
      if (role === 'employee') await expect(page.getByRole('button', { name: 'Clock In', exact: true })).toBeVisible();
    },
    emit(table: string, record = { id: EMPLOYEE_ID } as Record<string, unknown>) {
      for (const { socket, topic, join, filters } of state.joins) {
        const ids = filters.filter((filter) => filter.table === table).map((filter) => filter.id);
        if (ids.length) socket.send(JSON.stringify([join, null, topic, 'postgres_changes', { ids, data: { schema: 'public', table, type: 'UPDATE', commit_timestamp: state.context.server_time, columns: [], record, old_record: {}, errors: null } }]));
      }
    },
  };
}
