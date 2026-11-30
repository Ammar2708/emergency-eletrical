import { StyleSheet, Text, View } from 'react-native';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { colors } from '@/config/theme';
import { reportHours } from '@/lib/reportDates';
import type { EmployeeSummaryReport, HoursTotals } from '@/types/reports';

export function ReportTotals({ totals }: { totals: HoursTotals | EmployeeSummaryReport }) {
  const items = [{ label:'Days worked', value:String(totals.days_worked) },{ label:'Total hours', value:reportHours(totals.total_seconds) },
    ...('late_days' in totals ? [{ label:'Late days', value:String(totals.late_days) },{ label:'Tasks completed', value:String(totals.tasks_completed) }] : [])];
  return <View style={styles.grid}>
    {items.map(({label,value}) => <View key={label} style={[ownerStyles.card,styles.metric]}>
      <Text style={ownerStyles.subtitle}>{label}</Text><Text accessibilityLabel={`${label}: ${value}`} style={styles.value}>{value}</Text>
    </View>)}
  </View>;
}
const styles=StyleSheet.create({
  grid: { flexDirection:'row',flexWrap:'wrap',gap:12 },
  metric: { flexGrow:1,flexBasis:'44%',minWidth:130,gap:8,padding:18 },
  value: { fontSize:28,fontWeight:'700',color:colors.primary,fontVariant:['tabular-nums'] },
});
