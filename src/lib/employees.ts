import { SafeError } from '@/lib/SafeError';
import { supabase } from '@/lib/supabase';
import type { EmployeeDevice, EmployeeDevicePresence, EmployeeProfile } from '@/types/database';

export type EmployeeStatus = 'clocked_in' | 'clocked_out' | 'disabled';
export type EmployeeSummary = EmployeeProfile & { status: EmployeeStatus; active_device_count: number | null; deviceWarning: string | null };
export type EmployeeDetails = { profile: EmployeeSummary; devices: EmployeeDevice[] };
const PAGE_SIZE = 100;
const PROFILE_FIELDS = 'id, role, full_name, phone, email, active, must_change_password, created_at, location_consent_at' as const;

export class EmployeeNotFoundError extends SafeError {}

function client() {
  if (!supabase) throw new SafeError('The app is not configured.');
  return supabase;
}

function summary(profile: EmployeeProfile, clockedIn: Set<string>, presence: EmployeeDevicePresence | undefined, deviceWarning: string | null): EmployeeSummary {
  return {
    ...profile,
    status: !profile.active ? 'disabled' : clockedIn.has(profile.id) ? 'clocked_in' : 'clocked_out',
    active_device_count: deviceWarning ? null : presence?.active_device_count ?? 0,
    deviceWarning,
  };
}

async function openAttendance(ids: string[], signal: AbortSignal) {
  const result: { employee_id: string }[] = [];
  for (let offset = 0;; offset += PAGE_SIZE) {
    const { data, error } = await client().from('attendance').select('employee_id').in('employee_id', ids)
      .is('clock_out_at', null).order('id').range(offset, offset + PAGE_SIZE - 1).abortSignal(signal);
    if (error) throw new SafeError('Employee status could not be loaded. Please refresh and try again.');
    result.push(...data);
    if (data.length < PAGE_SIZE) return result;
  }
}

async function devicePresence(ids: string[], includeDevices: boolean, signal: AbortSignal) {
  const { data, error, status } = await client().rpc('owner_employee_devices', {
    p_employee_ids: ids, p_include_devices: includeDevices,
  }).abortSignal(signal);
  const warning = error
    ? status === 404 || ['PGRST202', '42883', '42703'].includes(error.code)
      ? 'Device counts need database update 016. Ask the administrator to apply it.'
      : 'Employee devices could not be loaded. Please refresh and try again.'
    : null;
  return { rows: new Map((data ?? []).map((row) => [row.employee_id, row])), warning };
}

export async function getEmployees(signal: AbortSignal): Promise<EmployeeSummary[]> {
  const profiles: EmployeeProfile[] = [];
  for (let offset = 0;; offset += PAGE_SIZE) {
    const { data, error } = await client().from('profiles').select(PROFILE_FIELDS).eq('role', 'employee')
      .order('full_name', { nullsFirst: false }).order('id').range(offset, offset + PAGE_SIZE - 1).abortSignal(signal);
    if (error) throw new SafeError('Employees could not be loaded. Check your connection and try again.');
    profiles.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  const result: EmployeeSummary[] = [];
  for (let index = 0; index < profiles.length; index += PAGE_SIZE) {
    const batch = profiles.slice(index, index + PAGE_SIZE);
    const ids = batch.map((profile) => profile.id);
    const [attendance, devices] = await Promise.all([openAttendance(ids, signal), devicePresence(ids, false, signal)]);
    const clockedIn = new Set(attendance.map((row) => row.employee_id));
    result.push(...batch.map((profile) => summary(profile, clockedIn, devices.rows.get(profile.id), devices.warning)));
  }
  return result;
}

export async function getEmployee(id: string, signal: AbortSignal): Promise<EmployeeDetails> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new EmployeeNotFoundError('This employee could not be found.');
  }
  const { data, error } = await client().from('profiles').select(PROFILE_FIELDS).eq('id', id).eq('role', 'employee')
    .abortSignal(signal).maybeSingle();
  if (error) throw new SafeError('The employee could not be loaded. Check your connection and try again.');
  if (!data) throw new EmployeeNotFoundError('This employee could not be found.');
  const [attendance, devices] = await Promise.all([openAttendance([id], signal), devicePresence([id], true, signal)]);
  const presence = devices.rows.get(id);
  return { profile: summary(data, new Set(attendance.map((row) => row.employee_id)), presence, devices.warning), devices: presence?.devices ?? [] };
}
