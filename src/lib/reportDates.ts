import { SafeError } from '@/lib/SafeError';
import { dubaiClock24, dubaiDate, formatDubai } from './dubaiTime';
import type { EmployeeSummaryReport, ReportRange, ReportSort } from '@/types/reports';

const DAY_MS = 86400000;
export { dubaiDate };
export function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const stamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === value;
}
export function validateReportRange(range: ReportRange) {
  if (!validDate(range.start) || !validDate(range.end)) throw new SafeError('Enter valid dates in YYYY-MM-DD format.');
  const days = (Date.parse(range.end) - Date.parse(range.start)) / DAY_MS;
  if (days < 0) throw new SafeError('The end date must be on or after the start date.');
  if (days > 365) throw new SafeError('Choose a date range of up to 366 days.');
  return range;
}
export function presetRange(preset: 'today' | 'week' | 'month', today = dubaiDate()): ReportRange {
  if (preset === 'today') return { start: today, end: today };
  if (preset === 'month') return { start: `${today.slice(0,7)}-01`, end: today };
  const date = new Date(`${today}T00:00:00Z`);
  const monday = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY_MS);
  return { start: monday.toISOString().slice(0,10), end: today };
}
export function reportDate(value: string) {
  return formatDubai(`${value}T12:00:00Z`, { day: 'numeric', month: 'short', year: 'numeric' });
}
export function reportDateTime(value: string) {
  return dubaiClock24(value, { date: true });
}
export function reportClock(value: string | null, day: string) {
  if (!value) return '—';
  if (dubaiDate(value) !== day) return reportDateTime(value);
  return dubaiClock24(value);
}
export function reportHours(seconds: number) { return (Number(seconds) / 3600).toFixed(2); }
export function sortSummaries(rows: EmployeeSummaryReport[], sort: ReportSort) {
  return [...rows].sort((a,b) => {
    const comparison = sort.key === 'full_name' ? (a.full_name ?? '').localeCompare(b.full_name ?? '', 'en', { sensitivity: 'base' }) : a[sort.key] - b[sort.key];
    return comparison * (sort.direction === 'asc' ? 1 : -1) || a.employee_id.localeCompare(b.employee_id);
  });
}
