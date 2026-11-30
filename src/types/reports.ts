import type { Attendance } from './database';
import type { RouteQuality } from './attendance';

export type CompanySettings = { id: boolean; expected_start_time: string; grace_minutes: number; updated_at: string; updated_by: string | null };
export type ReportEmployee = { id: string; full_name: string | null; phone: string | null; email: string | null; active: boolean };
export type ReportSettings = Pick<CompanySettings, 'expected_start_time' | 'grace_minutes' | 'updated_at'>;
export type HoursDay = { work_date: string; first_clock_in: string | null; last_clock_out: string | null; total_seconds: number; has_open_shift: boolean; shift_count: number };
export type ReportShift = Omit<Attendance, 'employee_id'> & { seconds: number; carried_in: boolean; continues_next_day: boolean; route_quality?: RouteQuality };
export type AttendanceDay = HoursDay & { is_late: boolean | null; shifts: ReportShift[] };
export type HoursTotals = { days_worked: number; total_seconds: number; has_open_shift: boolean };
export type EmployeeSummaryReport = HoursTotals & { employee_id: string; full_name: string | null; active: boolean; late_days: number; tasks_completed: number };
export type CompletedReportTask = {
  id: string; title: string; completed_at: string; before_count: number; after_count: number; photo_paths: string[];
};
export type EmployeeReport = { employee: ReportEmployee; days: AttendanceDay[]; totals: EmployeeSummaryReport; completed_tasks: CompletedReportTask[] };
export type ReportRange = { start: string; end: string };
export type OwnerReports = {
  server_time: string; time_zone: 'Asia/Dubai'; start_date: string; end_date: string; settings: ReportSettings;
  employees: ReportEmployee[]; summaries: EmployeeSummaryReport[]; employee_report: EmployeeReport | null;
};
export type MyHoursReport = { employee_id: string; server_time: string; time_zone: 'Asia/Dubai'; start_date: string; end_date: string; days: HoursDay[]; totals: HoursTotals };
export type ReportSortKey = 'full_name' | 'days_worked' | 'total_seconds' | 'late_days' | 'tasks_completed';
export type ReportSort = { key: ReportSortKey; direction: 'asc' | 'desc' };
