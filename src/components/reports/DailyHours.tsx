import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feedback } from '@/components/owner/Feedback';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { colors } from '@/config/theme';
import { reportClock, reportDate, reportHours } from '@/lib/reportDates';
import { routeDistance } from '@/lib/locationTrail';
import type { AttendanceDay, HoursDay } from '@/types/reports';

export function DailyHours({ days, locations=false }: { days: (AttendanceDay | HoursDay)[]; locations?: boolean }) {
  const [error,setError]=useState<string|null>(null);
  const openMap=(lat:number,lng:number) => { setError(null); void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`).catch(() => setError('Could not open Google Maps. Please try again.')); };
  return <View style={{gap:16}}>
    {error && <Feedback message={error} />}
    {days.map((day) => <View key={day.work_date} style={ownerStyles.card}>
      <View style={ownerStyles.row}><Text role="heading" style={ownerStyles.sectionTitle}>{reportDate(day.work_date)}</Text>
        {'is_late' in day && <Text style={[styles.badge,day.is_late && styles.late]}>{day.is_late===null ? 'No attendance' : day.is_late ? 'Late' : 'On time'}</Text>}
      </View>
      <View style={ownerStyles.row}><Text style={ownerStyles.subtitle}>First clock-in</Text><Text style={styles.value}>{reportClock(day.first_clock_in,day.work_date)}</Text></View>
      <View style={ownerStyles.row}><Text style={ownerStyles.subtitle}>Last clock-out</Text><Text style={styles.value}>{day.last_clock_out ? reportClock(day.last_clock_out,day.work_date) : day.has_open_shift ? 'Still clocked in' : '—'}</Text></View>
      <View style={ownerStyles.row}><Text style={ownerStyles.subtitle}>Hours worked</Text><Text style={styles.value}>{reportHours(day.total_seconds)} h</Text></View>
      {day.has_open_shift && <Text style={styles.open}>Includes an open shift. Hours are provisional.</Text>}
      {day.shift_count > 1 && <Text style={ownerStyles.subtitle}>{day.shift_count} shifts contributed to this day.</Text>}
      {locations && 'shifts' in day && day.shifts.map((shift,index) => <View key={shift.id} style={styles.shift}>
        <Text style={styles.value}>Shift {index+1}{shift.carried_in ? ' · continued from a previous day' : ''}</Text>
        <Pressable accessibilityRole="link" accessibilityLabel={`Clock-in location ${day.work_date} shift ${index+1}`} onPress={() => openMap(shift.clock_in_lat,shift.clock_in_lng)} style={styles.link}>
          <Text style={styles.linkText}>Clock-in {reportClock(shift.clock_in_at,day.work_date)} ↗ Google Maps</Text>
        </Pressable>
        {shift.clock_out_at && shift.clock_out_lat!==null && shift.clock_out_lng!==null ? <Pressable accessibilityRole="link" accessibilityLabel={`Clock-out location ${day.work_date} shift ${index+1}`} onPress={() => openMap(shift.clock_out_lat!,shift.clock_out_lng!)} style={styles.link}>
          <Text style={styles.linkText}>Clock-out {reportClock(shift.clock_out_at,day.work_date)} ↗ Google Maps</Text>
        </Pressable> : <Text style={ownerStyles.subtitle}>{shift.clock_out_at ? 'No clock-out location recorded.' : 'Clock-out pending.'}</Text>}
        {shift.route_quality && <Text style={ownerStyles.subtitle}>{routeDistance(shift.route_quality)}</Text>}
      </View>)}
    </View>)}
  </View>;
}
const styles=StyleSheet.create({
  value: { fontSize:16,color:colors.primary,fontWeight:'600',lineHeight:24,fontVariant:['tabular-nums'] },
  badge: { color:colors.primary,backgroundColor:colors.mutedSurface,paddingHorizontal:12,paddingVertical:8,borderRadius:16,fontSize:14,fontWeight:'600' },
  late: { color:colors.error,backgroundColor:colors.errorSurface },
  open: { color:colors.primary,backgroundColor:colors.accentSurface,padding:12,borderRadius:10,lineHeight:22,fontSize:14 },
  shift: { borderTopWidth:1,borderTopColor:colors.border,paddingTop:14,gap:8 },
  link: { minHeight:44,justifyContent:'center' },
  linkText: { color:colors.primary,fontSize:15,lineHeight:23,textDecorationLine:'underline' },
});
