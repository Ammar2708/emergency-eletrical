import { Buffer } from 'node:buffer';
import type { Page } from '@playwright/test';
import { attendanceFixtures,EMPLOYEE_ID } from './attendanceFixtures';
import type { AttendanceDay,CompanySettings,EmployeeSummaryReport,OwnerReports,ReportEmployee } from '../../src/types/reports';

export const REPORT_TODAY='2026-11-22';
export const REPORT_COLLEAGUE='40000000-0000-4000-8000-000000000002';
export const REPORT_DISABLED='40000000-0000-4000-8000-000000000003';
export function reportPayload(start='2026-11-21',end=REPORT_TODAY,selected:string|null=EMPLOYEE_ID,expected='08:00:00',grace=10):OwnerReports {
  const employees:ReportEmployee[]=[{id:EMPLOYEE_ID,full_name:'Alex Electrician',phone:'050 123 4567',email:'alex@example.com',active:true},{id:REPORT_COLLEAGUE,full_name:'Sam Technician',phone:'050 999 4567',email:'sam@example.com',active:true},{id:REPORT_DISABLED,full_name:'Cara Disabled',phone:null,email:'cara@example.com',active:false}];
  const inRange=(date:string)=>date>=start && date<=end;
  const first=inRange('2026-11-21');const second=inRange(REPORT_TODAY);
  const summaries:EmployeeSummaryReport[]=employees.map((person)=>({employee_id:person.id,full_name:person.full_name,active:person.active,days_worked:person.id===EMPLOYEE_ID ? Number(first)+Number(second):person.id===REPORT_COLLEAGUE ? Number(first):0,total_seconds:person.id===EMPLOYEE_ID ? (first ? 28800:0)+(second ? 13680:0):person.id===REPORT_COLLEAGUE && first ? 28800:0,late_days:person.id===EMPLOYEE_ID && second ? 1:0,tasks_completed:person.id===EMPLOYEE_ID ? Number(first)+Number(second):person.id===REPORT_COLLEAGUE && first ? 3:0,has_open_shift:person.id===EMPLOYEE_ID && second}));
  const days:AttendanceDay[]=[];
  const dates=new Date(`${start}T00:00Z`);
  while(dates.toISOString().slice(0,10)<=end) {
    const day=dates.toISOString().slice(0,10); const worked=day==='2026-11-21'||day===REPORT_TODAY;
    const open=day===REPORT_TODAY;
    days.push({work_date:day,first_clock_in:worked ? `${day}T${open ? '04:12':'04:00'}:00Z`:null,last_clock_out:worked && !open ? `${day}T13:00:00Z`:null,total_seconds:worked ? open ? 13680:28800:0,has_open_shift:open,shift_count:worked ? open ? 1:2:0,is_late:worked ? open:null,
      shifts:worked ? [{id:`shift-${day}-1`,clock_in_at:`${day}T${open ? '04:12':'04:00'}:00Z`,clock_in_lat:25.2,clock_in_lng:55.3,clock_out_at:open ? null:`${day}T08:00:00Z`,clock_out_lat:open ? null:25.21,clock_out_lng:open ? null:55.31,seconds:open ? 13680:14400,carried_in:false,continues_next_day:false},...(!open ? [{id:`shift-${day}-2`,clock_in_at:`${day}T09:00:00Z`,clock_in_lat:25.2,clock_in_lng:55.3,clock_out_at:`${day}T13:00:00Z`,clock_out_lat:25.22,clock_out_lng:55.32,seconds:14400,carried_in:false,continues_next_day:false}]:[])]:[]});
    dates.setUTCDate(dates.getUTCDate()+1);
  }
  const employee=employees.find((person)=>person.id===selected);
  return {server_time:'2026-11-22T08:00:00Z',time_zone:'Asia/Dubai',start_date:start,end_date:end,settings:{expected_start_time:expected,grace_minutes:grace,updated_at:'2026-11-01T00:00Z'},employees,summaries,employee_report:employee ? {employee,days,totals:summaries.find((row)=>row.employee_id===employee.id)!,completed_tasks:[...(first ? [{before_count:2,after_count:1,photo_paths:[],id:'task-1',title:'Replace distribution board',completed_at:'2026-11-21T10:00:00Z'}]:[]),...(second ? [{before_count:1,after_count:2,photo_paths:[],id:'task-2',title:'Test emergency lighting',completed_at:'2026-11-22T07:00:00Z'}]:[])]}:null};
}
export async function reportFixtures(page:Page,role:'owner'|'employee'='owner') {
  await page.clock.install({time:new Date('2026-11-22T08:00:00Z')});
  const base=await attendanceFixtures(page,role);
  const state={calls:[] as {name:string;body:Record<string,unknown>}[],failure:null as 'report'|'settings'|null,gate:null as Promise<void>|null,
    reportPhoto: null as Buffer | null,
    settings:{id:true,expected_start_time:'08:00:00',grace_minutes:10,updated_at:'2026-11-01T00:00Z',updated_by:null} as CompanySettings};
  await page.route('https://workforce-test.supabase.co/**',async(route)=>{
    const request=route.request(); const url=new URL(request.url());
    if(url.pathname==='/auth/v1/token') {
      const issuedAt=Date.parse('2026-11-22T08:00:00Z')/1000;const encode=(value:object)=>Buffer.from(JSON.stringify(value)).toString('base64url');
      await route.fulfill({json:{access_token:`${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:EMPLOYEE_ID,aud:'authenticated',role:'authenticated',exp:issuedAt+3600,iat:issuedAt})}.fake`,refresh_token:'report-refresh-token',token_type:'bearer',expires_in:3600,expires_at:issuedAt+3600,user:{id:EMPLOYEE_ID,aud:'authenticated',role:'authenticated',email:'alex@example.com',created_at:'2026-11-01T00:00Z',app_metadata:{},user_metadata:{}}}});
    } else if(url.pathname==='/rest/v1/rpc/owner_reports'||url.pathname==='/rest/v1/rpc/my_hours_report') {
      const name=url.pathname.split('/').at(-1)!; const body=request.postDataJSON();state.calls.push({name,body});
      if(state.gate) await state.gate;
      if(state.failure==='report') {await route.fulfill({status:503,json:{code:'08006',message:'Unavailable'}});return;}
      if(name==='owner_reports'&&role!=='owner') {await route.fulfill({status:403,json:{code:'42501',message:'Owner required'}});return;}
      const data=reportPayload(body.p_start_date,body.p_end_date,body.p_employee_id ?? EMPLOYEE_ID,state.settings.expected_start_time,state.settings.grace_minutes);
      if (state.reportPhoto && data.employee_report?.completed_tasks[0]) {
        data.employee_report.completed_tasks[0].photo_paths = Array.from({ length: 4 }, (_, i) => `test-report-photo-${i}.jpg`);
      }
      if(name==='owner_reports') {if(body.p_employee_id===null) data.employee_report=null;await route.fulfill({json:data});}
      else {const detail=data.employee_report!;await route.fulfill({json:{employee_id:EMPLOYEE_ID,server_time:data.server_time,time_zone:data.time_zone,start_date:data.start_date,end_date:data.end_date,days:detail.days.map(({shifts,is_late,...day})=>day),totals:{days_worked:detail.totals.days_worked,total_seconds:detail.totals.total_seconds,has_open_shift:detail.totals.has_open_shift}}});}
    } else if (url.pathname === '/storage/v1/object/sign/task-photos') {
      const { paths } = request.postDataJSON() as { paths: string[] };
      await route.fulfill({ json: paths.map((path) => ({ path, signedURL: `/object/sign/task-photos/${path}` })) });
    } else if (url.pathname.startsWith('/storage/v1/object/sign/task-photos/') && state.reportPhoto) {
      await route.fulfill({ body: state.reportPhoto, contentType: 'image/jpeg' });
    } else if(url.pathname==='/rest/v1/company_settings') {
      if(role!=='owner'||state.failure==='settings') {await route.fulfill({status:403,json:{code:'42501',message:'Denied'}});return;}
      if(request.method()==='PATCH') {const body=request.postDataJSON();state.calls.push({name:'save_settings',body});if(state.gate) await state.gate;Object.assign(state.settings,body,{updated_at:'2026-11-22T08:00:00Z',updated_by:EMPLOYEE_ID});}
      await route.fulfill({json:request.headers().accept?.includes('vnd.pgrst.object') ? state.settings:[state.settings]});
    } else await route.fallback();
  });
  return {state,base,signIn:base.signIn,calls:(name:string)=>state.calls.filter((call)=>call.name===name)};
}
