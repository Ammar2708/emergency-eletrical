import { SafeError } from '@/lib/SafeError';
import { COMPANY_NAME, COMPANY_TIME_ZONE } from '@/config/company';
import { COMPANY_LOGO_DATA_URI } from '@/config/companyLogoData';
import { colors } from '@/config/theme';
import { reportClock, reportDate, reportDateTime, reportHours, sortSummaries } from '@/lib/reportDates';
import { routeDistance } from '@/lib/locationTrail';
import type { OwnerReports, ReportSort } from '@/types/reports';
import type { ReportPhotoRow } from '@/lib/reportPhotos';

export function escapeHtml(value: string | number | null | undefined) {
  return String(value ?? '').replace(/[&<>"']/g,(character) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]!));
}
function documentHtml(title:string,report:OwnerReports,content:string) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(COMPANY_NAME)} — ${escapeHtml(title)}</title>
  <style>@page{size:A4;margin:16mm 12mm}*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:${colors.primary};font-size:11px;line-height:1.5;margin:0}h1{font-size:23px;margin:0 0 7px}h2{font-size:17px;margin:24px 0 10px}.brand{border-bottom:4px solid ${colors.accent};padding-bottom:14px;margin-bottom:18px}p{margin:5px 0}.muted{color:${colors.muted}}table{border-collapse:collapse;width:100%;table-layout:fixed;margin:10px 0 18px}th,td{text-align:left;vertical-align:top;padding:8px 6px;border-bottom:1px solid ${colors.border};overflow-wrap:anywhere}th{background:${colors.primary};color:white}thead{display:table-header-group}tr{break-inside:avoid}a{color:${colors.primary};text-decoration:underline}.totals{background:${colors.accentSurface};padding:12px;margin:12px 0}.note{padding:10px;border-left:3px solid ${colors.accent};background:${colors.background}}.late{color:${colors.error};font-weight:bold}.print-controls{margin:16px 0;padding:12px;background:${colors.accentSurface}}.print-controls button{font-size:16px;padding:12px 20px;cursor:pointer}@media print{.print-controls{display:none}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body>
  <div class="brand" style="display:flex;align-items:center;gap:12px">
    <img src="${COMPANY_LOGO_DATA_URI}" width="54" height="54" alt="">
    <div><h1>${escapeHtml(COMPANY_NAME)}</h1><p>${escapeHtml(title)}</p></div>
  </div>
  <p><strong>Period:</strong> ${escapeHtml(reportDate(report.start_date))} – ${escapeHtml(reportDate(report.end_date))} (inclusive)</p>
  <p><strong>Generated:</strong> ${escapeHtml(reportDateTime(report.server_time))} · ${escapeHtml(COMPANY_TIME_ZONE)}</p>
  <p class="muted">Expected start ${escapeHtml(report.settings.expected_start_time.slice(0,5))}; grace ${report.settings.grace_minutes} minutes. Current settings apply to all dates.</p>
  ${content}
  <p class="note">All dates and times use ${escapeHtml(COMPANY_TIME_ZONE)}. Overnight hours are split at midnight. Open shifts are provisional and counted only up to the generated time. Daily hours are shown to two decimals; totals use unrounded seconds. No attendance does not imply a late day.</p>
  </body></html>`;
}
export function employeeReportHtml(report:OwnerReports, photos = new Map<string, ReportPhotoRow>()) {
  const detail=report.employee_report;
  if (!detail) throw new SafeError('Choose an employee before exporting their PDF.');
  const name=detail.employee.full_name || detail.employee.email || 'Unnamed employee';
  const daily=detail.days.map((day) => {
    const links=day.shifts.map((shift,index) => {
      const clockIn=`https://www.google.com/maps/search/?api=1&query=${shift.clock_in_lat},${shift.clock_in_lng}`;
      const clockOut=shift.clock_out_lat!==null && shift.clock_out_lng!==null && shift.clock_out_at ? `https://www.google.com/maps/search/?api=1&query=${shift.clock_out_lat},${shift.clock_out_lng}` : null;
      return `<div>Shift ${index+1}: <a href="${escapeHtml(clockIn)}">IN</a>${clockOut ? ` / <a href="${escapeHtml(clockOut)}">OUT</a>`:shift.clock_out_at ? ' / no OUT location':' / open'}${shift.route_quality ? `<br>${escapeHtml(routeDistance(shift.route_quality))}` : ''}</div>`;
    }).join('');
    return `<tr><td>${escapeHtml(reportDate(day.work_date))}</td><td>${escapeHtml(reportClock(day.first_clock_in,day.work_date))}</td><td>${escapeHtml(day.last_clock_out ? reportClock(day.last_clock_out,day.work_date) : day.has_open_shift ? 'Open':'—')}</td><td>${reportHours(day.total_seconds)}${day.has_open_shift ? '*':''}</td><td${day.is_late ? ' class="late"':''}>${day.is_late===null ? 'No attendance':day.is_late ? 'Late':'On time'}</td><td>${links || '—'}</td></tr>`;
  }).join('');
  const completed=detail.completed_tasks.map((task) => {
    const gallery = photos.get(task.id);
    const thumbnails = gallery?.thumbnails.map((src) => `<img src="${escapeHtml(src)}" alt="Task photo" style="width:54px;height:42px;object-fit:contain;margin:3px">`).join('') ?? '';
    return `<tr><td>${escapeHtml(task.title)}</td><td>${escapeHtml(reportDateTime(task.completed_at))}</td>
      <td><div>Before ${task.before_count ?? 0} · After ${task.after_count ?? 0}</div>
      ${gallery ? `<a href="${escapeHtml(gallery.link)}">View task photos</a>` : ''}<div>${thumbnails}</div></td></tr>`;
  }).join('');
  return documentHtml('Employee attendance report',report,`
    <h2>${escapeHtml(name)}${detail.employee.active ? '':' (Disabled)'}</h2><p><strong>Phone:</strong> ${escapeHtml(detail.employee.phone || 'Not provided')}</p>
    <div class="totals"><strong>Days worked:</strong> ${detail.totals.days_worked} &nbsp; <strong>Total hours:</strong> ${reportHours(detail.totals.total_seconds)} &nbsp; <strong>Late days:</strong> ${detail.totals.late_days} &nbsp; <strong>Tasks completed:</strong> ${detail.totals.tasks_completed}</div>
    <h2>Daily attendance</h2><table><thead><tr><th>Date</th><th>First clock-in</th><th>Last clock-out</th><th>Hours</th><th>Attendance</th><th>Locations</th></tr></thead><tbody>${daily}</tbody></table>
    ${detail.totals.has_open_shift ? '<p>* Includes an open shift. Hours are provisional; a recorded clock-out may belong to an earlier shift.</p>':''}
    <h2>Completed tasks</h2>${completed ? `<table><thead><tr><th>Task</th><th>Completed (${escapeHtml(COMPANY_TIME_ZONE)})</th><th>Task photos</th></tr></thead><tbody>${completed}</tbody></table>`:'<p>No tasks completed in this period.</p>'}`);
}
export function allEmployeesReportHtml(report:OwnerReports,sort:ReportSort) {
  const rows=sortSummaries(report.summaries,sort);
  const totals=rows.reduce((sum,row) => ({days:sum.days+row.days_worked,seconds:sum.seconds+row.total_seconds,late:sum.late+row.late_days,tasks:sum.tasks+row.tasks_completed}),{days:0,seconds:0,late:0,tasks:0});
  return documentHtml('All employees summary',report,`
    <h2>All employees</h2><p>${rows.length} employees, including disabled staff. Sorted by ${escapeHtml(sort.key==='total_seconds' ? 'total hours':sort.key.replace(/_/g,' '))}, ${sort.direction==='asc' ? 'ascending':'descending'}.</p>
    <table><thead><tr><th style="width:32%">Name</th><th>Days worked</th><th>Total hours</th><th>Late days</th><th>Tasks completed</th></tr></thead><tbody>
    ${rows.map((row) => `<tr><td>${escapeHtml(row.full_name || 'Unnamed employee')}${row.active ? '':' (Disabled)'}</td><td>${row.days_worked}</td><td>${reportHours(row.total_seconds)}${row.has_open_shift ? '*':''}</td><td>${row.late_days}</td><td>${row.tasks_completed}</td></tr>`).join('') || '<tr><td colspan="5">No employees found.</td></tr>'}
    </tbody></table><div class="totals"><strong>Employee-days worked:</strong> ${totals.days} &nbsp; <strong>Total hours:</strong> ${reportHours(totals.seconds)} &nbsp; <strong>Late days:</strong> ${totals.late} &nbsp; <strong>Tasks completed:</strong> ${totals.tasks}</div>
    ${rows.some((row) => row.has_open_shift) ? '<p>* Includes open shifts. Hours are provisional.</p>':''}`);
}
