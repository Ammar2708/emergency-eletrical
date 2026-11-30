import { useCallback,useEffect,useRef,useState } from 'react';
import { router,type Href } from 'expo-router';
import { ActivityIndicator,Pressable,Text,View } from 'react-native';
import { Button } from '@/components/Button';
import { ActionDialog } from '@/components/owner/ActionDialog';
import { Feedback } from '@/components/owner/Feedback';
import { FormField } from '@/components/owner/FormField';
import { OwnerPage,ownerStyles } from '@/components/owner/OwnerPage';
import { DailyHours } from '@/components/reports/DailyHours';
import { ReportRangePicker } from '@/components/reports/ReportRangePicker';
import { ReportTotals } from '@/components/reports/ReportTotals';
import { SummaryTable } from '@/components/reports/SummaryTable';
import { colors } from '@/config/theme';
import { dubaiDate,presetRange,reportDateTime } from '@/lib/reportDates';
import { prepareReportExport } from '@/lib/reportExport';
import type { ReportExport } from '@/lib/reportExport.types';
import { allEmployeesReportHtml,employeeReportHtml } from '@/lib/reportPdf';
import { getOwnerReports,reportError } from '@/lib/reports';
import { useOwnerResource } from '@/lib/useOwnerResource';
import type { ReportRange,ReportSort } from '@/types/reports';

export default function OwnerReportsScreen() {
  const [range,setRange]=useState<ReportRange>(()=>presetRange('today'));
  const [employeeId,setEmployeeId]=useState<string|null>(null);
  const [sort,setSort]=useState<ReportSort>({key:'full_name',direction:'asc'});
  const [choose,setChoose]=useState(false); const [choice,setChoice]=useState<string|null>(null); const [search,setSearch]=useState('');
  const [exporting,setExporting]=useState<'employee'|'all'|null>(null);
  const [error,setError]=useState<string|null>(null); const [message,setMessage]=useState<string|null>(null);
  const lock=useRef(false); const alive=useRef(true); const exportController=useRef<AbortController|null>(null); const output=useRef<ReportExport|null>(null);
  const loader=useCallback((signal:AbortSignal)=>getOwnerReports(range,employeeId,signal),[range,employeeId]);
  const resource=useOwnerResource(`reports-${range.start}-${range.end}-${employeeId ?? 'all'}`,loader);
  const data=resource.data; const detail=data?.employee_report;
  const blocked=Boolean(exporting)||resource.loading||resource.refreshing;
  useEffect(()=>{
    alive.current=true;
    return ()=>{alive.current=false;exportController.current?.abort();output.current?.cancel();};
  },[]);
  async function exportPdf(kind:'employee'|'all') {
    if(lock.current||!data||blocked) return;
    lock.current=true; setExporting(kind); setError(null); setMessage(null);
    let target:ReportExport|null=null;
    try {
      target=prepareReportExport(); output.current=target;
      exportController.current=new AbortController();
      const fresh=await getOwnerReports(range,kind==='employee' ? employeeId:null,exportController.current.signal);
      if(!alive.current) {target.cancel();return;}
      if (kind === 'employee') {
        const { prepareReportPhotos } = await import('@/lib/reportPhotos');
        const photos = await prepareReportPhotos(fresh.employee_report?.completed_tasks ?? [], exportController.current.signal);
        if (!alive.current) { target.cancel(); return; }
        await target.print(employeeReportHtml(fresh, photos));
      } else await target.print(allEmployeesReportHtml(fresh,sort));
      output.current=null;
      if(alive.current) setMessage('Report opened for sharing or printing.');
    } catch(error) {target?.cancel();if(alive.current) setError(reportError(error));}
    finally {lock.current=false;if(alive.current) setExporting(null);}
  }
  const selected=data?.employees.find((employee)=>employee.id===employeeId);
  return <OwnerPage title="Reports" subtitle="Attendance and completed work · Asia/Dubai" busy={Boolean(exporting)} refreshing={resource.refreshing} onRefresh={()=>{if(!exporting) void resource.reload(true);}}>
    <Button compact secondary label="Attendance settings" disabled={Boolean(exporting)} onPress={()=>router.push('/settings' as Href)} />
    <ReportRangePicker range={range} today={dubaiDate(data?.server_time ?? new Date())} disabled={blocked} onChange={(next)=>{setRange(next);setError(null);setMessage(null);}} />
    <View style={ownerStyles.card}>
      <Text style={ownerStyles.sectionTitle}>Employee</Text>
      <Button secondary label={employeeId ? selected?.full_name || selected?.email || 'Selected employee':'All employees'} accessibilityLabel="Choose employee" disabled={blocked} onPress={()=>{setChoice(employeeId);setSearch('');setChoose(true);}} />
      <Text style={ownerStyles.subtitle}>Disabled employees are included so their history stays available.</Text>
    </View>
    {resource.loading && <ActivityIndicator accessibilityLabel="Loading report" color={colors.primary} />}
    {resource.error && <Feedback message={resource.error} />}
    {error && <Feedback message={error} />}
    {message && <Feedback success message={message} />}
    <Button compact secondary label="Refresh report" loading={resource.refreshing} disabled={Boolean(exporting)} onPress={()=>void resource.reload(true)} />
    {data && <>
      <Text style={ownerStyles.subtitle}>As of {reportDateTime(data.server_time)} Dubai time. Hours are shown to two decimals; totals use unrounded seconds.</Text>
      <Text style={ownerStyles.subtitle}>Late means first clock-in after {data.settings.expected_start_time.slice(0,5)} plus {data.settings.grace_minutes} grace minutes. Overnight carry-in is on time. No attendance is not counted as late.</Text>
      {detail ? <>
        <Text role="heading" style={ownerStyles.sectionTitle}>{detail.employee.full_name || detail.employee.email || 'Employee report'}</Text>
        <Text style={ownerStyles.subtitle}>Phone: {detail.employee.phone || 'Not provided'}{detail.employee.active ? '':' · Disabled'}</Text>
        <ReportTotals totals={detail.totals} />
        {detail.totals.has_open_shift && <Text style={ownerStyles.subtitle}>Includes open shifts. Totals are provisional up to the report time.</Text>}
        <Button label="Export PDF" loading={exporting==='employee'} loadingLabel="Preparing PDF…" disabled={blocked} onPress={()=>void exportPdf('employee')} />
        <Text role="heading" style={ownerStyles.sectionTitle}>Daily attendance</Text>
        <DailyHours days={detail.days} locations />
        <View style={ownerStyles.card}><Text role="heading" style={ownerStyles.sectionTitle}>Completed tasks</Text>
          {detail.completed_tasks.length ? detail.completed_tasks.map((task)=><View key={task.id} style={{gap:6}}><Text style={{fontSize:16,fontWeight:'600',color:colors.primary}}>{task.title}</Text><Text style={ownerStyles.subtitle}>{reportDateTime(task.completed_at)}</Text></View>):<Text style={ownerStyles.subtitle}>No tasks completed in this period.</Text>}
        </View>
      </>:<>
        <Text role="heading" style={ownerStyles.sectionTitle}>All employees</Text>
        <SummaryTable rows={data.summaries} sort={sort} onSort={setSort} onEmployee={setEmployeeId} />
      </>}
      <Button label="Export all employees" loading={exporting==='all'} loadingLabel="Preparing PDF…" disabled={blocked} onPress={()=>void exportPdf('all')} />
    </>}
    <ActionDialog visible={choose} title="Choose employee" description="View one employee or the summary for all employees." confirmLabel="View report" onConfirm={()=>{setEmployeeId(choice);setChoose(false);setMessage(null);}} onClose={()=>setChoose(false)}>
      <FormField label="Search employees for reports" value={search} onChangeText={setSearch} />
      {[{id:null,full_name:'All employees',email:null,active:true},...(data?.employees ?? [])].filter((employee)=>employee.id===null || (employee.full_name ?? employee.email ?? '').toLowerCase().includes(search.toLowerCase())).map((employee)=><Pressable key={employee.id ?? 'all'} accessibilityRole="radio" accessibilityLabel={`Report ${employee.full_name || employee.email || 'Unnamed employee'}`} accessibilityState={{checked:choice===employee.id}} aria-checked={choice===employee.id}
        onPress={()=>setChoice(employee.id)} style={{padding:14,minHeight:52,borderWidth:1,borderRadius:12,borderColor:choice===employee.id ? colors.primary:colors.border,backgroundColor:choice===employee.id ? colors.accentSurface:colors.surface}}>
        <Text style={{color:colors.primary,fontSize:16}}>{employee.full_name || employee.email || 'Unnamed employee'}{employee.active ? '':' (Disabled)'}</Text>
      </Pressable>)}
    </ActionDialog>
  </OwnerPage>;
}
