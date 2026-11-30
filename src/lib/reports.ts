import { SafeError } from '@/lib/SafeError';
import { supabase } from '@/lib/supabase';
import { validateReportRange } from '@/lib/reportDates';
import type { ReportRange } from '@/types/reports';

function client() {
  if (!supabase) throw new SafeError('Reports are not configured. Contact your administrator.');
  return supabase;
}
export function reportError(error: unknown) {
  const code = (error as { code?: string } | null)?.code;
  if (code === '42501') return 'You do not have access to this report. Check your sign-in or contact your administrator.';
  if (code === '22023') return 'Check the employee and date range, then try again.';
  if (error instanceof SafeError && !code) return error.message;
  return 'The report could not be loaded. Check your connection and try again.';
}
export async function getOwnerReports(range: ReportRange, employeeId: string | null, signal?: AbortSignal) {
  validateReportRange(range);
  let request = client().rpc('owner_reports', { p_start_date: range.start, p_end_date: range.end, p_employee_id: employeeId });
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw new SafeError(reportError(error));
  return data;
}
export async function getMyHours(range: ReportRange, signal: AbortSignal) {
  validateReportRange(range);
  const { data, error } = await client().rpc('my_hours_report', { p_start_date: range.start, p_end_date: range.end }).abortSignal(signal);
  if (error) throw new SafeError(reportError(error));
  return data;
}
export async function getReportSettings(signal: AbortSignal) {
  const { data, error } = await client().from('company_settings').select('*').eq('id',true).abortSignal(signal).maybeSingle();
  if (error || !data) throw new SafeError('Attendance settings could not be loaded. Check your access and try again.');
  return data;
}
export function validateReportSettings(start: string, grace: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) throw new SafeError('Enter the expected start time as HH:MM, using the 24-hour clock.');
  if (!/^\d+$/.test(grace.trim()) || Number(grace) > 1440) throw new SafeError('Enter grace minutes as a whole number from 0 to 1440.');
  return { expected_start_time: `${start}:00`, grace_minutes: Number(grace) };
}
export async function saveReportSettings(start: string, grace: string) {
  const values = validateReportSettings(start,grace);
  const { data, error } = await client().from('company_settings').update(values).eq('id',true).select('*').maybeSingle();
  if (error || !data) throw new SafeError('Attendance settings could not be saved. Check your access and try again.');
  return data;
}
