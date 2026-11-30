import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { expect, type Page } from '@playwright/test';
import { attendanceFixtures, EMPLOYEE_ID } from './attendanceFixtures';
import type { PhotoCaptureContext, TaskPhoto, TaskRecord, TaskStatus } from '../../src/types/tasks';
import type { AddressSearchSuggestion, GeocoderProvider } from '../../src/types/adminApi';

export const TASK_ID = '60000000-0000-4000-8000-000000000001';
export const OTHER_EMPLOYEE_ID = '40000000-0000-4000-8000-000000000002';
export const photoDefaults = { position: 1, deleted_at: null, deleted_by: null, deleted_by_name: null, capture_time_estimated: false };
const SERVER_TIME = '2026-11-25T12:34:56Z';
export async function taskFixtures(page: Page, role: 'owner' | 'employee' = 'owner') {
  const attendance = await attendanceFixtures(page, role);
  const employee = { id: EMPLOYEE_ID, full_name: 'Alex Electrician', active: true, role: 'employee' };
  const colleague = { id: OTHER_EMPLOYEE_ID, full_name: 'Sam Technician', active: true, role: 'employee' };
  const task = (id: string, title: string, status: TaskStatus, assigned_to = EMPLOYEE_ID): TaskRecord => ({
    id, title, description: 'Replace and test the electrical panel.', assigned_to, created_by: '70000000-0000-4000-8000-000000000001',
    dest_address: 'Al Wasl Road, Dubai', dest_lat: 25.2, dest_lng: 55.3, status, created_at: '2026-11-22T07:00:00Z', assigned_at: '2026-11-22T07:00:00Z',
    started_at: status === 'in_progress' || status === 'completed' ? '2026-11-22T08:00:00Z' : null, completed_at: status === 'completed' ? '2026-11-22T09:00:00Z' : null,
    cancelled_at: null, assignee: assigned_to === EMPLOYEE_ID ? employee : colleague,
  });
  const state = {
    tasks: [task(TASK_ID,'Replace panel','pending'), task('60000000-0000-4000-8000-000000000002','Inspect lighting','in_progress'), task('60000000-0000-4000-8000-000000000003','Finished repair','completed'), task('60000000-0000-4000-8000-000000000004','Other employee job','pending',OTHER_EMPLOYEE_ID)],
    photos: [] as TaskPhoto[],
    omitSavedPhotosFromList: false,
    photoListReads: 0,
    objects: new Map<string, Buffer>(),
    captures: new Map<string, PhotoCaptureContext>(),
    captureFailure: false,
    captureOffline: false,
    photoLimit: 10,
    calls: [] as { name: string; body: Record<string, unknown>; headers: Record<string, string> }[],
    failure: null as 'upload' | 'upload_missing' | 'upload_lost' | 'upload_config' | 'ticket_expired' | 'metadata' | 'metadata_schema' | 'signed' | 'update' | 'read' | 'travel' | null,
    gate: null as Promise<void> | null,
    addressFailure: null as 'network' | 'rate' | 'server' | 'missing' | 'configuration' | 'provider_key_missing' | 'provider_access_denied' | 'bad_request' | 'unauthorized' | 'forbidden' | 'unknown' | null,
    addressGate: null as Promise<void> | null,
    addressProvider: 'photon' as GeocoderProvider,
    addressSuggestions: [
      { label: 'Jumeirah, Dubai', lat: 25.21, lng: 55.31 },
      { label: 'Al Wasl Road, Dubai', lat: 25.2, lng: 55.3 },
    ] as AddressSearchSuggestion[],
  };
  await page.route('https://workforce-test.supabase.co/**', async (route) => {
    const request = route.request(); const url = new URL(request.url()); const params = url.searchParams;
    const responseRows = async (rows: unknown[]) => route.fulfill({ json: request.headers().accept?.includes('vnd.pgrst.object') ? rows[0] ?? null : rows.slice(Number(params.get('offset') ?? 0), Number(params.get('offset') ?? 0) + Number(params.get('limit') ?? 1000)) });
    if (url.pathname === '/rest/v1/profiles' && params.get('role') === 'eq.employee' && params.has('active')) {
      expect(params.get('active')).toBe('eq.true');
      await responseRows([employee, colleague]);
    } else if (url.pathname === '/rest/v1/tasks') {
      if (request.method() === 'POST') {
        const body = request.postDataJSON(); state.calls.push({ name: 'create', body, headers: request.headers() });
        if (state.gate) await state.gate;
        const next = { ...task(randomUUID(),body.title,'pending',body.assigned_to), ...body };
        state.tasks.unshift(next); await responseRows([next]);
      } else if (request.method() === 'PATCH') {
        const body = request.postDataJSON(); state.calls.push({ name: 'update', body, headers: request.headers() });
        if (state.gate) await state.gate;
        if (state.failure === 'update') { await route.fulfill({ status: 403, json: { code: '42501', message: 'Denied' } }); return; }
        const target = state.tasks.find((row) => `eq.${row.id}` === params.get('id') && `eq.${row.status}` === params.get('status'));
        if (!target) { await responseRows([]); return; }
        Object.assign(target, body);
        if (body.assigned_to) { target.assignee = body.assigned_to === EMPLOYEE_ID ? employee : colleague; target.assigned_at = '2026-11-22T10:00:00Z'; }
        if (body.status === 'in_progress') target.started_at = '2026-11-22T10:00:00Z';
        if (body.status === 'completed') target.completed_at = '2026-11-22T11:00:00Z';
        if (body.status === 'cancelled') target.cancelled_at = '2026-11-22T11:00:00Z';
        await responseRows([target]);
      } else {
        if (state.failure === 'read') { await route.fulfill({ status: 500, json: { message: 'Failed' } }); return; }
        await responseRows(state.tasks.filter((row) => (!params.has('id') || `eq.${row.id}` === params.get('id')) && (role === 'owner' || row.assigned_to === EMPLOYEE_ID)));
      }
    } else if (url.pathname === '/rest/v1/task_photos') {
      if (!params.has('capture_id')) {
        state.photoListReads++;
        if (state.omitSavedPhotosFromList) { await responseRows([]); return; }
      }
      await responseRows(state.photos.filter((photo) => `eq.${photo.task_id}` === params.get('task_id') &&
        (!params.has('capture_id') || `eq.${photo.capture_id}` === params.get('capture_id')) && (role === 'owner' || !photo.deleted_at)));
    } else if (url.pathname === '/rest/v1/rpc/task_photo_settings') {
      await route.fulfill({ json: { max_before: state.photoLimit, max_after: state.photoLimit, max_bytes: 3 * 1024 * 1024,
        mime_types: ['image/jpeg', 'image/webp'], clock_id: '60000000-0000-4000-8000-000000000015',
        server_at: SERVER_TIME, employee_name: employee.full_name } });
    } else if (url.pathname === '/rest/v1/rpc/remove_task_photo') {
      const body = request.postDataJSON(); state.calls.push({ name: 'remove', body, headers: request.headers() });
      const photo = state.photos.find((photo) => photo.id === body.p_photo_id);
      if (!photo || state.tasks.find((task) => task.id === body.p_task_id)?.status !== 'in_progress') {
        await route.fulfill({ status: 403, json: { code: '42501' } }); return;
      }
      photo.deleted_at = '2026-11-25T15:00:00Z'; photo.deleted_by = EMPLOYEE_ID; photo.deleted_by_name = employee.full_name;
      await route.fulfill({ status: 204 });
    } else if (url.pathname === '/functions/v1/search-address') {
      const body = request.postDataJSON(); state.calls.push({ name: 'address', body, headers: request.headers() });
      const results = [...state.addressSuggestions];
      const provider = state.addressProvider;
      const failure = state.addressFailure;
      const gate = state.addressGate;
      if (gate) await gate;
      if (failure === 'network') { await route.abort('failed'); return; }
      if (failure === 'missing') { await route.fulfill({ status: 404, json: { code: 'NOT_FOUND', message: 'private-provider-canary' } }); return; }
      if (failure === 'configuration') { await route.fulfill({ status: 503, json: { error: { code: 'not_configured', message: 'private-provider-canary' } } }); return; }
      if (failure === 'provider_key_missing' || failure === 'provider_access_denied') {
        await route.fulfill({ status: 503, json: { error: { code: 'not_configured', reason: failure, message: 'private-provider-canary' } } }); return;
      }
      if (failure === 'bad_request') { await route.fulfill({ status: 400, json: { error: { code: failure, message: 'private-provider-canary' } } }); return; }
      if (failure === 'rate') { await route.fulfill({ status: 429, json: { error: { code: 'rate_limited' } } }); return; }
      if (failure === 'server') { await route.fulfill({ status: 503, json: { error: { code: 'provider_down', message: 'private-provider-canary' } } }); return; }
      if (failure === 'unauthorized' || failure === 'forbidden') { await route.fulfill({ status: failure === 'forbidden' ? 403 : 401, json: { error: { code: 'unauthorized' } } }); return; }
      if (failure === 'unknown') { await route.fulfill({ status: 500, json: { error: { code: 'internal_error' } } }); return; }
      await route.fulfill({ json: { suggestions: results, provider } });
    } else if (url.pathname === '/functions/v1/get-travel-time') {
      const body = request.postDataJSON(); state.calls.push({ name: 'travel', body, headers: request.headers() });
      if (state.failure === 'travel') { await route.fulfill({ status: 500, json: { error: { message: 'Routing unavailable' } } }); return; }
      await route.fulfill({ json: { destination: { lat: body.dest_lat, lng: body.dest_lng }, generated_at: '2026-11-22T10:00:00Z', employees: [
        { employee_id: OTHER_EMPLOYEE_ID, full_name: colleague.full_name, duration_seconds: 900, distance_meters: 6000, location_age_seconds: 120, estimated: false },
        { employee_id: EMPLOYEE_ID, full_name: employee.full_name, duration_seconds: 300, distance_meters: 2000, location_age_seconds: 60, estimated: true },
      ] } });
    } else if (url.pathname === '/functions/v1/upload-task-photo') {
      if (request.method() === 'GET') {
        expect(url.search).toBe('');
        expect(Boolean(request.headers().authorization)).toBe(false);
        expect(Boolean(request.headers().apikey)).toBe(false);
        await route.fulfill(state.failure === 'upload_missing'
          ? { status: 404, json: { code: 'NOT_FOUND' } } : { status: 401 });
        return;
      }
      const path = state.captures.get(params.get('capture_id') ?? '')!.storage_path;
      const bytes = request.postDataBuffer()!;
      state.calls.push({ name: 'upload', body: { path, size: bytes.length }, headers: request.headers() });
      if (state.gate) await state.gate;
      if (state.failure === 'upload') { await route.fulfill({ status: 500, json: { message: 'Upload failed' } }); return; }
      if (state.failure === 'ticket_expired') { await route.fulfill({ status: 410, json: { error: { code: 'TICKET_EXPIRED' } } }); return; }
      if (state.failure === 'upload_config') {
        await route.fulfill({ status: 503, json: { error: { code: 'configuration_error', message: 'private-upload-diagnostic' } } });
        return;
      }
      if (state.failure === 'upload_missing') { await route.abort('failed'); return; }
      if (state.objects.has(path)) { await route.fulfill({ json: { uploaded: true } }); return; }
      state.objects.set(path, bytes);
      if (state.failure === 'upload_lost') { await route.fulfill({ status: 500, json: { message: 'Response lost after saving file' } }); return; }
      await route.fulfill({ json: { uploaded: true } });
    } else if (url.pathname === '/rest/v1/rpc/issue_task_photo_capture') {
      const body = request.postDataJSON(); state.calls.push({ name: 'capture', body, headers: request.headers() });
      expect(body.p_mime_type).toBe('image/jpeg');
      if (state.captureOffline) { await route.abort('internetdisconnected'); return; }
      if (state.captureFailure) { await route.fulfill({ status: 404, json: { code: 'PGRST202', message: 'Capture RPC unavailable' } }); return; }
      const capture_id: string = body.p_capture_id ?? randomUUID();
      const captured_at = body.p_clock_id ? new Date(Date.parse(SERVER_TIME) + body.p_elapsed_ms).toISOString() : SERVER_TIME;
      const capture = { capture_id, captured_at, employee_name: employee.full_name,
        storage_path: `${EMPLOYEE_ID}/${body.p_task_id}/${body.p_type}-${capture_id}.jpg` };
      state.captures.set(capture_id, capture);
      await route.fulfill({ json: capture });
    } else if (url.pathname === '/rest/v1/rpc/renew_task_photo_capture') {
      const body = request.postDataJSON(); state.calls.push({ name: 'renew', body, headers: request.headers() });
      const capture = state.captures.get(body.p_capture_id)!;
      state.failure = null;
      await route.fulfill({ json: capture });
    } else if (url.pathname === '/rest/v1/rpc/cancel_task_photo_capture') {
      const body = request.postDataJSON(); state.calls.push({ name: 'cancelPhoto', body, headers: request.headers() });
      state.captures.delete(body.p_capture_id);
      await route.fulfill({ json: null });
    } else if (url.pathname === '/rest/v1/rpc/register_task_photo') {
      expect(request.headers().accept).toContain('application/vnd.pgrst.object+json');
      const body = request.postDataJSON(); state.calls.push({ name: 'metadata', body, headers: request.headers() });
      if (state.failure === 'metadata') { await route.fulfill({ status: 500, json: { message: 'Metadata failed' } }); return; }
      if (state.failure === 'metadata_schema') { await route.fulfill({ status: 400, json: { code: '42703' } }); return; }
      expect(state.objects.has(body.p_storage_path)).toBe(true);
      const capture = state.captures.get(body.p_capture_id)!;
      expect(capture.storage_path).toBe(body.p_storage_path);
      const positions = state.photos.filter((row) => row.task_id === body.p_task_id && row.type === body.p_type).map((photo) => photo.position);
      const photo: TaskPhoto = state.photos.find((row) => row.storage_path === body.p_storage_path) ?? { ...photoDefaults,
        position: 1 + Math.max(0, ...positions), capture_time_estimated: state.calls.some((call) => call.name === 'capture' && call.body.p_capture_id === capture.capture_id),
        id: randomUUID(), task_id: body.p_task_id, type: body.p_type, storage_path: body.p_storage_path, uploaded_at: '2026-11-25T12:35:00Z',
        captured_at: capture.captured_at, capture_id: capture.capture_id, source: 'camera' as const,
        capture_lat: body.p_capture_lat, capture_lng: body.p_capture_lng, location_missing: body.p_capture_lat === null };
      if (!state.photos.includes(photo)) state.photos.push(photo);
      await route.fulfill({ json: photo });
    } else if (url.pathname === '/storage/v1/object/sign/task-photos') {
      const body = request.postDataJSON(); state.calls.push({ name: 'sign', body, headers: request.headers() });
      if (state.failure === 'signed') { await route.fulfill({ status: 500, json: { message: 'Signing failed' } }); return; }
      await route.fulfill({ json: body.paths.map((path: string) => ({ path, error: null, signedURL: `/object/sign/task-photos/${path}?token=test-private-token` })) });
    } else if (url.pathname.startsWith('/storage/v1/object/sign/task-photos/')) {
      const path = decodeURIComponent(url.pathname.slice('/storage/v1/object/sign/task-photos/'.length));
      await route.fulfill({ contentType: 'image/jpeg', body: state.objects.get(path) ?? Buffer.from('') });
    } else await route.fallback();
  });
  return { state, attendance, calls: (name: string) => state.calls.filter((row) => row.name === name), signIn: attendance.signIn };
}
