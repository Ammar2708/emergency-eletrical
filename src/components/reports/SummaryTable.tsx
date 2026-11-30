import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { colors } from '@/config/theme';
import { reportHours,sortSummaries } from '@/lib/reportDates';
import type { EmployeeSummaryReport,ReportSort,ReportSortKey } from '@/types/reports';

const columns: {key:ReportSortKey;title:string}[]=[{key:'full_name',title:'Name'},{key:'days_worked',title:'Days worked'},{key:'total_seconds',title:'Total hours'},{key:'late_days',title:'Late days'},{key:'tasks_completed',title:'Tasks completed'}];
export function SummaryTable({ rows,sort,onSort,onEmployee }: { rows:EmployeeSummaryReport[];sort:ReportSort;onSort:(sort:ReportSort)=>void;onEmployee:(id:string)=>void }) {
  const sorted=sortSummaries(rows,sort);
  return <View style={{gap:12}}>
    <Text style={ownerStyles.subtitle}>Tap a column to sort. Swipe across the table on a phone. Tap a name for the daily report.</Text>
    <ScrollView horizontal contentContainerStyle={{flexGrow:1}}>
      <View role="table" accessibilityLabel="All employees summary" style={styles.table}>
        <View role="row" style={styles.header}>
          {columns.map(({key,title}) => <View key={key} role="columnheader" style={[styles.cell,key==='full_name' && styles.name]}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Sort by ${title.toLowerCase()}`} onPress={() => onSort({key,direction:sort.key===key && sort.direction==='asc' ? 'desc':'asc'})} style={styles.sort}>
              <Text style={styles.headText}>{title}{sort.key===key ? sort.direction==='asc' ? ' ▲':' ▼':''}</Text>
            </Pressable>
          </View>)}
        </View>
        {sorted.map((employee) => <View key={employee.employee_id} role="row" style={styles.row}>
          <View role="cell" style={[styles.cell,styles.name]}><Pressable accessibilityRole="button" accessibilityLabel={`View report ${employee.full_name ?? 'employee'}`} onPress={() => onEmployee(employee.employee_id)} style={styles.sort}>
            <Text style={styles.employee}>{employee.full_name ?? 'Unnamed employee'}{employee.active ? '':' (Disabled)'}</Text>
          </Pressable></View>
          {[employee.days_worked,reportHours(employee.total_seconds)+(employee.has_open_shift ? '*':''),employee.late_days,employee.tasks_completed].map((value,index) => <View key={index} role="cell" style={styles.cell}><Text style={styles.value}>{value}</Text></View>)}
        </View>)}
      </View>
    </ScrollView>
    {!rows.length && <Text style={ownerStyles.subtitle}>No employees found.</Text>}
    {rows.some((row) => row.has_open_shift) && <Text style={ownerStyles.subtitle}>* Includes open shifts; hours are provisional.</Text>}
  </View>;
}
const styles=StyleSheet.create({
  table: { minWidth:780,flex:1,borderWidth:1,borderColor:colors.border,borderRadius:12,overflow:'hidden' },
  header: { flexDirection:'row',backgroundColor:colors.primary },
  row: { flexDirection:'row',backgroundColor:colors.surface,borderTopWidth:1,borderTopColor:colors.border },
  cell: { minWidth:135,flexBasis:135,flexGrow:1,paddingHorizontal:12,minHeight:60,justifyContent:'center' },
  name: { minWidth:240,flexBasis:240,flexGrow:2 },
  sort: { minHeight:48,justifyContent:'center' },
  headText: { fontSize:14,fontWeight:'700',color:colors.onPrimary,lineHeight:21 },
  value: { color:colors.text,fontSize:15,fontVariant:['tabular-nums'] },
  employee: { color:colors.primary,fontSize:15,fontWeight:'600',lineHeight:23,textDecorationLine:'underline' },
});
