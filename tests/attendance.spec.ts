import { expect, test } from '@playwright/test';
import { attendanceFixtures, EMPLOYEE_ID, SHIFT_ID } from './helpers/attendanceFixtures';
import { drainLocationQueue, enqueueLocation, locationDecision, smoothTrail } from '../src/lib/locationTrail';
import { dubaiClock12, dubaiClock24, dubaiDate } from '../src/lib/dubaiTime';
import { reportClock } from '../src/lib/reportDates';

test('consent is required once, stored on the server, with no GPS before acceptance', async ({ page }) => {
  const fixture = await attendanceFixtures(page, 'employee', false);
  fixture.state.context.location_consent_at = '2026-11-01T09:00:00Z';
  await fixture.signIn();
  await expect(page.getByText(/Your location is recorded repeatedly while you are clocked in.*The owner can see/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clock In', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as { testGeo: { calls: number } }).testGeo.calls)).toBe(0);
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Clock In', exact: true })).toBeEnabled();
  expect(fixture.calls('accept_location_consent')).toHaveLength(1);
  expect(fixture.calls('accept_location_consent')[0].body).toEqual({});
  await page.reload();
  await expect(page.getByRole('button', { name: 'Clock In', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
});

for (const [mode, message, attempts] of [
  ['denied', 'Location permission is required', [true]],
  ['failed', 'Could not get your GPS location', [true, false]],
  ['timeout', 'GPS timed out', [true, false]],
] as const) {
  test(`GPS ${mode} stays clocked out until a valid Retry Location`, async ({ page }) => {
    const fixture = await attendanceFixtures(page);
    await fixture.signIn();
    await page.evaluate((value) => { (window as unknown as { testGeo: { mode: string } }).testGeo.mode = value; }, mode);
    await page.getByRole('button', { name: 'Clock In', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(message);
    if (mode === 'denied') await expect(page.getByRole('alert')).toContainText('Safari');
    expect(fixture.calls('clock_in')).toHaveLength(0);
    expect(await page.evaluate(() => (window as unknown as { testGeo: { requests: PositionOptions[] } }).testGeo.requests))
      .toEqual(attempts.map((enableHighAccuracy) => ({ enableHighAccuracy, maximumAge: 0, timeout: 10_000 })));
    await page.evaluate(() => { (window as unknown as { testGeo: { mode: string } }).testGeo.mode = 'success'; });
    await page.getByRole('button', { name: 'Retry Location', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Clock Out', exact: true })).toBeEnabled();
    expect(fixture.calls('clock_in')).toHaveLength(1);
    await expect(page.getByRole('button', { name: 'Retry Location', exact: true })).toHaveCount(0);
  });
}

test('clock taps request GPS synchronously without querying permission and fall back to a fresh standard fix', async ({ page }) => {
  const fixture = await attendanceFixtures(page);
  await page.clock.install();
  await fixture.signIn();
  await page.evaluate(() => {
    const geo = (window as unknown as { testGeo: { mode: string; permissionReads: number } }).testGeo;
    geo.mode = 'fallback-unavailable';
    geo.permissionReads = 0;
    Object.defineProperty(navigator, 'permissions', { configurable: true, get() {
      geo.permissionReads++;
      return { query: async () => ({ state: 'denied' }) };
    } });
  });
  const clickBeforeReturning = (kind: 'In' | 'Out') =>
    page.getByRole('button', { name: `Clock ${kind}`, exact: true }).evaluate((button) => {
      const geo = (window as unknown as { testGeo: { calls: number } }).testGeo;
      const before = geo.calls;
      (button as HTMLElement).click();
      return geo.calls - before;
    });
  expect(await clickBeforeReturning('In')).toBe(1);
  await expect(page.getByRole('button', { name: 'Clock Out', exact: true })).toBeEnabled();
  expect(fixture.calls('clock_in')).toHaveLength(1);
  expect(fixture.calls('clock_in')[0].body).toMatchObject({ p_lat: 25.25, p_lng: 55.35, p_accuracy_m: 5, p_captured_at: expect.any(String) });

  await page.evaluate(() => { (window as unknown as { testGeo: { mode: string } }).testGeo.mode = 'success'; });
  await page.clock.fastForward(61_000);
  await expect.poll(() => fixture.calls('location_point').length).toBe(1);
  await page.evaluate(() => { (window as unknown as { testGeo: { mode: string } }).testGeo.mode = 'fallback-timeout'; });
  expect(await clickBeforeReturning('Out')).toBe(1);
  await expect(page.getByRole('button', { name: 'Clock In', exact: true })).toBeEnabled();
  expect(fixture.calls('clock_out')).toHaveLength(1);
  expect(fixture.calls('clock_out')[0].body).toMatchObject({ p_attendance_id: SHIFT_ID, p_lat: 25.25, p_lng: 55.35 });
  expect(await page.evaluate(() => {
    const geo = (window as unknown as { testGeo: { permissionReads: number; requests: PositionOptions[] } }).testGeo;
    return { permissionReads: geo.permissionReads, maximumAges: geo.requests.map(r => r.maximumAge),
      highAccuracy: geo.requests.map(r => r.enableHighAccuracy) };
  })).toEqual({ permissionReads: 0, maximumAges: [0, 0, 0, 0, 0], highAccuracy: [true, false, true, true, false] });
});

test('clock-in/out sends a GPS sample, blocks double taps, and uses a running server-time timer', async ({ page }) => {
  // Install before mounting so existing performance.now anchors are preserved.
  await page.clock.install();
  const fixture = await attendanceFixtures(page);
  await fixture.signIn();
  let release!: () => void;
  fixture.state.gate = new Promise<void>((resolve) => { release = resolve; });
  const button = page.getByRole('button', { name: 'Clock In', exact: true });
  await button.click();
  await expect(button).toBeDisabled();
  await button.dispatchEvent('click');
  await expect.poll(() => fixture.calls('clock_in').length).toBe(1);
  release();
  await expect(page.getByRole('button', { name: 'Clock Out', exact: true })).toBeEnabled();
  expect(fixture.calls('clock_in')[0].body).toEqual({ p_lat: 25.25, p_lng: 55.35, p_accuracy_m: 5, p_captured_at: expect.any(String), p_source: 'web', p_device_type: 'browser' });
  await expect(page.getByText('Clocked in at 12:00 PM', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Current shift duration')).toHaveText('00:00:00');
  await page.clock.fastForward(5000);
  await expect(page.getByLabel('Current shift duration')).toHaveText(/00:00:0[5-9]/);
  await expect(page.getByLabel('Total hours worked today')).toHaveText(/01:00:0[5-9]/);
  const phoneTimeBeforeChange = await page.evaluate(() => Date.now());
  await page.clock.setFixedTime(new Date('2099-01-01T00:00:00Z'));
  await expect(page.getByLabel('Current shift duration')).toHaveText(/00:00:0[5-9]/);
  // Keep Auth token expiry independent of this server-anchored timer check.
  await page.clock.setFixedTime(new Date(phoneTimeBeforeChange));
  await page.screenshot({ path: 'test-results/employee-attendance-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'Clock Out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Clock In', exact: true })).toBeEnabled();
  expect(fixture.calls('clock_out')[0].body).toEqual({ p_attendance_id: SHIFT_ID, p_lat: 25.25, p_lng: 55.35, p_accuracy_m: 5, p_captured_at: expect.any(String), p_source: 'web', p_device_type: 'browser' });
  await expect(page.getByLabel('Current shift duration')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('web records each minute, pauses when hidden or offline, marks gaps, and stops at clock-out', async ({ page }) => {
  const fixture = await attendanceFixtures(page);
  await fixture.signIn();
  await page.clock.install();
  await page.getByRole('button', { name: 'Clock In', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Clock Out', exact: true })).toBeEnabled();
  await expect(page.getByText('Keep the app open while you are clocked in.')).toBeVisible();
  await page.clock.fastForward(59_000);
  expect(fixture.calls('location_point')).toHaveLength(0);
  await page.clock.fastForward(1001);
  await expect.poll(() => fixture.calls('location_point').length).toBe(1);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.fastForward(240000);
  expect(fixture.calls('location_point')).toHaveLength(1);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => fixture.calls('location_point').length).toBe(2);
  expect(fixture.calls('location_point')[1].body.gap_before).toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    window.dispatchEvent(new Event('offline'));
  });
  await page.clock.fastForward(240000);
  expect(fixture.calls('location_point')).toHaveLength(2);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    window.dispatchEvent(new Event('online'));
  });
  await expect.poll(() => fixture.calls('location_point').length).toBe(3);
  expect(fixture.calls('location_point')[2].body.gap_before).toBe(true);
  await page.getByRole('button', { name: 'Clock Out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Clock In', exact: true })).toBeEnabled();
  await page.clock.fastForward(240000);
  expect(fixture.calls('location_point')).toHaveLength(3);
});

for (const stop of ['remote clock-out', 'sign-out'] as const) {
  test(`location records movement and stops on ${stop}`, async ({ page }) => {
    const fixture = await attendanceFixtures(page);
    await fixture.signIn();
    await page.clock.install();
    await page.getByRole('button', { name: 'Clock In', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Clock Out', exact: true })).toBeEnabled();
    await page.clock.fastForward(11_000);
    const move = () => page.evaluate(() => {
      (window as unknown as { testGeo: { move: (lat: number, lng: number) => void } }).testGeo.move(25.2506, 55.35);
    });
    await move();
    await expect.poll(() => fixture.calls('location_point').length).toBe(1);
    if (stop === 'sign-out') {
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await expect(page).toHaveURL(/\/sign-in$/);
    } else {
      fixture.state.context.open_shift = null;
      fixture.emit('attendance', { id: SHIFT_ID, clock_out_at: fixture.state.context.server_time });
      await expect(page.getByRole('button', { name: 'Clock In', exact: true })).toBeEnabled();
    }
    await page.clock.fastForward(240000);
    await move();
    expect(fixture.calls('location_point')).toHaveLength(1);
  });
}

test('offline native buffer is bounded and retries in capture order with original times', async () => {
  let queue: { lat: number; lng: number; accuracy_m: number; captured_at: string }[] = [];
  for (let i = 0; i < 202; i++) {
    queue = enqueueLocation(queue, { lat: 25, lng: 55, accuracy_m: 3, captured_at: new Date(i * 60_000).toISOString() });
  }
  const expected = Array.from({ length: 200 }, (_, i) => (i + 2) * 60_000);
  expect(queue.map((point) => Date.parse(point.captured_at))).toEqual(expected);
  const saved: number[] = [];
  const persist = async () => {};
  expect(await drainLocationQueue(queue, async () => 'retry', persist, () => true)).toMatchObject({ result: 'retry' });
  expect(queue).toHaveLength(200);
  await drainLocationQueue(queue, async (point) => { saved.push(Date.parse(point.captured_at)); return 'saved'; }, persist, () => true);
  expect(saved).toEqual(expected);
  expect(queue).toHaveLength(0);
});

test('owner opens live and past routes with distance, map attribution and signal gaps', async ({ page }) => {
  const fixture = await attendanceFixtures(page, 'owner');
  const pastId = '50000000-0000-4000-8000-000000000002';
  const start = '2026-11-22T07:45:00Z';
  const shift = { id: SHIFT_ID, employee_id: EMPLOYEE_ID, clock_in_at: start, clock_in_lat: 25.2, clock_in_lng: 55.3,
    clock_out_at: null, clock_out_lat: null, clock_out_lng: null };
  fixture.state.context.open_shift = shift;
  fixture.state.past.push({ ...shift, id: pastId, clock_out_at: '2026-11-22T07:58:00Z', clock_out_lat: 25.3, clock_out_lng: 55.3 });
  for (const attendance_id of [SHIFT_ID, pastId]) {
    fixture.state.routeQuality.set(attendance_id, { distance_meters: 1111, low_accuracy_count: 3,
      point_count: 5, average_accuracy_m: 315, device_types: ['browser'] });
    for (const [i, captured_at] of [start, '2026-11-22T07:46:00Z', '2026-11-22T07:55:00Z'].entries()) {
      fixture.state.points.push({ id: `${attendance_id}-${i}`, attendance_id, employee_id: EMPLOYEE_ID, captured_at, recorded_at: captured_at,
        lat: 25.2 + i * 0.01, lng: 55.3, accuracy_m: i === 2 ? 600 : 5, source: 'web', gap_before: i === 2,
        point_kind: 'legacy', accepted: i !== 2, low_accuracy: i === 2, address: i === 1 ? 'Al Wasl Road, Dubai' : null });
    }
    for (const i of [3, 4]) fixture.state.points.push({ id: `${attendance_id}-${i}`, attendance_id, employee_id: EMPLOYEE_ID,
      captured_at: '2026-11-22T07:56:00Z', recorded_at: '2026-11-22T07:56:00Z',
      lat: 25.2 + i * 0.01, lng: 55.3, accuracy_m: 900, source: 'web', gap_before: false, accepted: false, low_accuracy: true });
  }
  fixture.state.employees[0].location_updated_at = '2026-11-22T07:50:00Z';
  await page.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({ status: 204 }));
  await fixture.signIn();
  await page.getByRole('tab', { name: 'Attendance', exact: true }).click();
  await expect(page.getByText('Last updated 10 minutes ago')).toBeVisible();
  await expect(page.getByText('Location signal is older than 5 minutes.')).toBeVisible();
  await page.getByRole('button', { name: 'View shift route for Alex Electrician' }).click();
  await expect(page).toHaveURL(new RegExp(`/shift/${SHIFT_ID}$`));
  await expect(page.getByRole('heading', { name: 'Timeline', exact: true })).toBeVisible();
  await expect(page.getByText('Al Wasl Road, Dubai', { exact: true })).toBeVisible();
  await expect(page.getByText('Distance (approximate) 1.11 km · 3 low-accuracy points excluded')).toBeVisible();
  await expect(page.getByText('Device type: Web browser')).toBeVisible();
  await expect(page.getByText('Average accuracy: 315 m')).toBeVisible();
  await expect(page.getByText('Accuracy: 600 m · Low accuracy')).toBeVisible();
  await expect(page.getByText(/This device reports an approximate location/)).toBeVisible();
  await expect(page.getByText(/Clock-in · .*11:45:00/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Map of shift locations' })).toBeVisible();
  await expect(page.locator('.leaflet-overlay-pane path[fill="#697384"]')).toHaveCount(0);
  await page.getByRole('switch', { name: 'Show low-accuracy points', exact: true }).click();
  await expect(page.locator('.leaflet-overlay-pane path[fill="#697384"]')).toHaveCount(3);
  await expect(page.getByRole('link', { name: 'OpenStreetMap' })).toBeVisible();
  await expect(page.getByText('No signal', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Back to attendance', exact: true }).click();
  await page.getByRole('link', { name: /Alex Electrician.*11:45 AM to 11:58 AM/ }).click();
  await expect(page).toHaveURL(new RegExp(`/shift/${pastId}$`));
  await expect(page.getByText(/^Clock-out ·/)).toBeVisible();
});

test('laptop-like readings are filtered and confirmed jumps are kept separate from walking', () => {
  const point = (seconds: number, lat = 25, accuracy_m = 5) => ({ lat, lng: 55, accuracy_m,
    captured_at: new Date(seconds * 1000).toISOString() });
  const last = point(0);
  expect(locationDecision(last, point(11, 25.5, 1200)).point).toBeUndefined();
  expect(locationDecision(last, point(9, 25.0005)).point).toBeUndefined();
  expect(locationDecision(last, point(11, 25.0005, 40)).point).toBeUndefined();
  const walking = point(11, 25.0005);
  expect(locationDecision(last, walking).point).toEqual(walking);
  expect(locationDecision(last, point(60, 25.0001)).point?.lat).toBe(last.lat);
  const spike = point(11, 25.5);
  expect(locationDecision(last, spike)).toEqual({ suspect: spike });
  expect(locationDecision(last, point(22, 25.0005), spike).confirmation).toBeUndefined();
  expect(locationDecision(last, point(22, 25.50001), spike).confirmation).toEqual(spike);
  expect(smoothTrail([last, walking, spike]).at(0)).toEqual(last);
  expect(smoothTrail([last, walking, spike]).at(-1)).toEqual(spike);
});

test('Dubai clocks handle noon, midnight and an overnight shift regardless of the browser timezone', () => {
  expect(dubaiClock12('2026-11-22T08:00:00Z')).toBe('12:00 PM');
  expect(dubaiClock12('2026-11-22T20:00:00Z')).toBe('12:00 AM');
  expect(dubaiClock24('2026-11-22T20:00:00Z', { seconds: true })).toBe('00:00:00');
  expect(dubaiClock24('2026-11-22T12:40:31Z', { seconds: true })).toBe('16:40:31');
  const start = '2026-11-22T19:55:00Z';
  const finish = '2026-11-22T20:06:00Z';
  expect([dubaiDate(start), dubaiDate(finish)]).toEqual(['2026-11-22', '2026-11-23']);
  expect(reportClock(start, '2026-11-22')).toBe('23:55');
  expect(reportClock(finish, '2026-11-22')).toMatch(/23 Nov 2026.*00:06/);
});

test('poor browser accuracy warns the employee and still clocks in without appending trail points', async ({ page }) => {
  const fixture = await attendanceFixtures(page);
  await page.clock.install();
  await fixture.signIn();
  await page.evaluate(() => { (window as unknown as { testGeo: { accuracy: number } }).testGeo.accuracy = 650; });
  await page.getByRole('button', { name: 'Clock In', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Turn on high-accuracy location / GPS' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clock Out', exact: true })).toBeEnabled();
  expect(fixture.calls('clock_in')[0].body.p_accuracy_m).toBe(650);
  await page.clock.fastForward(61_000);
  expect(fixture.calls('location_point')).toHaveLength(0);
});

test('GPS failure at clock-out leaves the open shift intact; unique conflict refreshes status', async ({ page }) => {
  const fixture = await attendanceFixtures(page);
  await fixture.signIn();
  fixture.state.failure = { name: 'clock_in', code: '23505' };
  await page.getByRole('button', { name: 'Clock In', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('already clocked in');
  fixture.state.failure = null;
  await page.getByRole('button', { name: 'Clock In', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Clock Out', exact: true })).toBeEnabled();
  await page.evaluate(() => { (window as unknown as { testGeo: { mode: string } }).testGeo.mode = 'denied'; });
  await page.getByRole('button', { name: 'Clock Out', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Location permission is required');
  expect(fixture.calls('clock_out')).toHaveLength(0);
  await expect(page.getByRole('button', { name: 'Clock Out', exact: true })).toBeEnabled();
  await page.evaluate(() => { (window as unknown as { testGeo: { mode: string } }).testGeo.mode = 'success'; });
  await page.getByRole('button', { name: 'Retry Location', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Clock In', exact: true })).toBeEnabled();
  expect(fixture.calls('clock_out')).toHaveLength(1);
  expect(fixture.calls('clock_out')[0].body.p_attendance_id).toBe(SHIFT_ID);
});

test('owner live attendance updates from Realtime with web map links and a distinct not-yet list', async ({ page }) => {
  const renderErrors: string[] = [];
  page.on('console', (message) => { if (message.text().includes('Unexpected text node')) renderErrors.push(message.text()); });
  const fixture = await attendanceFixtures(page, 'owner');
  await fixture.signIn();
  await page.getByRole('tab', { name: 'Attendance', exact: true }).click();
  await expect(page.getByText('● Live updates connected')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Clocked in now (1)', exact: true })).toBeVisible();
  await expect(page.getByText('25.20000, 55.30000', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Alex Electrician in Google Maps' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today · Not clocked in yet (1)', exact: true })).toBeVisible();
  await expect(page.getByText('Sam Waiting', { exact: true })).toBeVisible();
  await expect(page.getByText('Pat Finished', { exact: true })).toHaveCount(0);
  fixture.state.employees[0].lat = 25.5;
  fixture.emit('employee_locations');
  await expect(page.getByText('25.50000, 55.30000', { exact: true })).toBeVisible();
  fixture.state.employees[1] = { ...fixture.state.employees[1], clock_in_at: '2026-11-22T08:00:00Z', lat: 25.3, lng: 55.4, location_updated_at: '2026-11-22T08:00:00Z', has_worked_today: true };
  fixture.emit('attendance');
  await expect(page.getByRole('heading', { name: 'Clocked in now (2)', exact: true })).toBeVisible();
  await expect(page.getByText('Everyone has clocked in today.')).toBeVisible();
  fixture.state.employees[0].clock_in_at = null;
  fixture.emit('attendance');
  await expect(page.getByRole('heading', { name: 'Clocked in now (1)', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Alex Electrician', exact: true })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/owner-attendance-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: 'test-results/owner-attendance-desktop.png', fullPage: true });
  expect(renderErrors).toEqual([]);
});
