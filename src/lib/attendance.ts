import { SafeError } from '@/lib/SafeError';
import { Platform } from 'react-native';
import { LOCATION_CONSENT_VERSION } from '@/config/locationTrail';
import { dubaiClock12 } from '@/lib/dubaiTime';
import { supabase } from '@/lib/supabase';
import type { LocationWrite } from '@/lib/locationTrail';
import type { AttendanceContext, LocationDevice, LocationSample, NewLocationPoint, ShiftRoute } from '@/types/attendance';

function client() {
  if (!supabase) throw new SafeError('Supabase is not configured. Contact your administrator.');
  return supabase;
}
export function attendanceError(error: unknown) {
  const code = (error as { code?: string } | null)?.code;
  if (code === '23505') return 'You are already clocked in. Your attendance has been refreshed.';
  if (code === '42501') return 'Your account cannot perform this action. Accept location consent or contact your administrator.';
  if (code === '22023') return 'This shift may already be closed. Refresh your attendance and try again.';
  if (error instanceof SafeError) return error.message;
  return 'Could not save attendance. Check your connection and refresh before trying again.';
}
export function hasLocationConsent(data?: AttendanceContext) {
  return Boolean(data?.location_consent_at && data.location_consent_version === LOCATION_CONSENT_VERSION);
}
export async function getAttendance() {
  const { data, error } = await client().rpc('attendance_context');
  if (error) throw new SafeError(attendanceError(error));
  return data;
}
export async function acceptConsent() {
  const { error } = await client().rpc('accept_location_consent');
  if (error) throw new SafeError(attendanceError(error));
}
function clockLocation(coords: LocationSample) {
  return { p_lat: coords.lat, p_lng: coords.lng, p_accuracy_m: coords.accuracy_m, p_captured_at: coords.captured_at,
    p_source: Platform.OS === 'web' ? 'web' as const : 'native' as const, p_device_type: locationDevice() };
}
export function locationDevice(): LocationDevice {
  if (Platform.OS === 'web') return 'browser';
  if (Platform.OS === 'android') return 'android';
  if (Platform.OS === 'ios') return Platform.isPad ? 'ipad' : 'iphone';
  return 'unknown';
}
export async function clockIn(coords: LocationSample) {
  const { data, error } = await client().rpc('clock_in', clockLocation(coords));
  if (error) throw new SafeError(attendanceError(error));
  return data;
}
export async function clockOut(id: string, coords: LocationSample) {
  const { data, error } = await client().rpc('clock_out', { p_attendance_id: id, ...clockLocation(coords) });
  if (error) throw new SafeError(attendanceError(error));
  return data;
}
export async function submitLocation(point: NewLocationPoint, signal: AbortSignal): Promise<LocationWrite> {
  const { error, status } = await client().from('employee_location_points').insert(point).abortSignal(signal);
  if (!error) return 'saved';
  if (error.code === '23505') return 'duplicate';
  if (error.code === 'PT422') return 'ignored';
  if (status === 401 || status === 403 || ['42501', '23503'].includes(error.code)) return 'closed';
  if (['22023', '23514', '22007'].includes(error.code)) return 'invalid';
  return 'retry';
}
export async function getPastShifts(page: number, signal: AbortSignal) {
  const start = page * 20;
  const { data, error } = await client().from('attendance').select('*, employee:profiles!attendance_employee_id_fkey(full_name)').not('clock_out_at', 'is', null)
    .order('clock_out_at', { ascending: false }).order('id').range(start, start + 20).abortSignal(signal);
  if (error) throw new SafeError('Past shifts could not be loaded. Please try again.');
  return { shifts: data.slice(0, 20), more: data.length > 20 };
}
export async function getShiftRoute(id: string, signal: AbortSignal): Promise<ShiftRoute> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new SafeError('This shift could not be opened.');
  const { data: shift, error } = await client().from('attendance').select('*').eq('id', id).abortSignal(signal).maybeSingle();
  if (error || !shift) throw new SafeError('This shift could not be opened.');
  const { data: employee, error: profileError } = await client().from('profiles').select('full_name').eq('id', shift.employee_id).abortSignal(signal).maybeSingle();
  if (profileError) throw new SafeError('The employee could not be loaded.');
  const { data, error: qualityError } = await client().rpc('shift_location_quality', { p_attendance_id: id }).abortSignal(signal);
  if (qualityError || !data) throw new SafeError('The location trail could not be loaded. Please try again.');
  const { points, server_time, ...quality } = data;
  return { shift, employeeName: employee?.full_name ?? null, points, quality, loadedAt: Date.parse(server_time) };
}
export async function getOwnerAttendance(signal: AbortSignal) {
  const { data, error } = await client().rpc('owner_attendance_context').abortSignal(signal);
  if (error) throw new SafeError('Could not load attendance. Check your connection and try again.');
  return data;
}
export const formatTime = dubaiClock12;
export function formatDuration(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60].map((part) => String(part).padStart(2, '0')).join(':');
}
