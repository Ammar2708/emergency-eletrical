import { useCallback,useState } from 'react';
import { ActivityIndicator,Text } from 'react-native';
import { Button } from '@/components/Button';
import { Feedback } from '@/components/owner/Feedback';
import { OwnerPage,ownerStyles } from '@/components/owner/OwnerPage';
import { DailyHours } from '@/components/reports/DailyHours';
import { ReportRangePicker } from '@/components/reports/ReportRangePicker';
import { ReportTotals } from '@/components/reports/ReportTotals';
import { colors } from '@/config/theme';
import { dubaiDate,presetRange,reportDateTime } from '@/lib/reportDates';
import { getMyHours } from '@/lib/reports';
import { useOwnerResource } from '@/lib/useOwnerResource';
import type { ReportRange } from '@/types/reports';

export default function MyHours() {
  const [range,setRange]=useState<ReportRange>(()=>presetRange('today'));
  const loader=useCallback((signal:AbortSignal)=>getMyHours(range,signal),[range]);
  const resource=useOwnerResource(`my-hours-${range.start}-${range.end}`,loader);
  const data=resource.data;
  return <OwnerPage title="My hours" subtitle="Your attendance summary · Read only · Asia/Dubai" refreshing={resource.refreshing} onRefresh={()=>void resource.reload(true)}>
    <ReportRangePicker range={range} today={dubaiDate(data?.server_time ?? new Date())} disabled={resource.loading||resource.refreshing} onChange={setRange} />
    <Button compact secondary label="Refresh hours" loading={resource.refreshing} onPress={()=>void resource.reload(true)} />
    {resource.loading && <ActivityIndicator accessibilityLabel="Loading your hours" color={colors.primary} />}
    {resource.error && <Feedback message={resource.error} />}
    {data && <>
      <Text style={ownerStyles.subtitle}>As of {reportDateTime(data.server_time)} Dubai time. Daily hours are shown to two decimals; totals use unrounded seconds.</Text>
      <ReportTotals totals={data.totals} />
      {data.totals.has_open_shift && <Text style={ownerStyles.subtitle}>Includes open shifts. Hours are provisional up to the report time.</Text>}
      <Text role="heading" style={ownerStyles.sectionTitle}>Daily hours</Text>
      <DailyHours days={data.days} />
    </>}
  </OwnerPage>;
}
