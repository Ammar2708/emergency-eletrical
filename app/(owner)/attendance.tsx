import { useCallback, useState } from 'react';
import { router, type Href } from 'expo-router';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { AttendanceMap } from '@/components/attendance/AttendanceMap';
import { Button } from '@/components/Button';
import { Feedback } from '@/components/owner/Feedback';
import { OwnerPage, ownerStyles } from '@/components/owner/OwnerPage';
import { colors } from '@/config/theme';
import { formatTime, getPastShifts } from '@/lib/attendance';
import { useOwnerAttendance } from '@/lib/useOwnerAttendance';
import { useOwnerResource } from '@/lib/useOwnerResource';
import { LOCATION_GAP_MS } from '@/config/locationTrail';
import { formatDubai } from '@/lib/dubaiTime';

export default function OwnerAttendance() {
  const resource = useOwnerAttendance();
  const [linkError, setLinkError] = useState<string | null>(null);
  const [historyPage, setHistoryPage] = useState(0);
  const loadHistory = useCallback((signal: AbortSignal) => getPastShifts(historyPage, signal), [historyPage]);
  const history = useOwnerResource(`attendance-history-${historyPage}`, loadHistory);
  const employees = resource.data?.employees ?? [];
  const working = employees.filter((employee) => employee.clock_in_at);
  const notYet = employees.filter((employee) => !employee.clock_in_at && !employee.has_worked_today);
  const openShift = (shiftId: string) => router.push(`/shift/${shiftId}` as Href);
  const refresh = () => { void resource.reload(true); void history.reload(true); };
  return <OwnerPage title="Attendance" subtitle="Your team today · Dubai time" refreshing={resource.refreshing} onRefresh={refresh}>
    <View style={ownerStyles.row}>
      <Text role="status" style={styles.live}>{resource.live ? '● Live updates connected' : 'Refreshing every 30 seconds · connecting live updates'}</Text>
      <Button compact secondary label="Refresh" loading={resource.refreshing} onPress={refresh} />
    </View>
    {resource.loading && !resource.data && <ActivityIndicator accessibilityLabel="Loading attendance" color={colors.primary} />}
    {resource.error && <Feedback message={resource.error} />}
    {linkError && <Feedback message={linkError} />}
    {resource.data && <>
      <Text role="heading" style={ownerStyles.sectionTitle}>Clocked in now ({working.length})</Text>
      <AttendanceMap employees={working} />
      {!working.length && <View style={ownerStyles.empty}><Text style={ownerStyles.subtitle}>No employees are clocked in.</Text></View>}
      {working.map((employee) => {
        const location = employee.lat !== null && employee.lng !== null ? `${employee.lat.toFixed(5)}, ${employee.lng.toFixed(5)}` : null;
        const elapsed = employee.location_updated_at ? Math.max(0, Date.parse(resource.data!.server_time) - Date.parse(employee.location_updated_at)) : null;
        const age = elapsed === null ? null : Math.floor(elapsed / 60_000);
        return <View key={employee.id} style={ownerStyles.card}>
          <Text role="heading" style={ownerStyles.sectionTitle}>{employee.full_name ?? 'Employee'}</Text>
          <Text style={styles.body}>Clocked in at {formatTime(employee.clock_in_at)}</Text>
          <Text style={styles.body}>{location ?? 'Location unavailable'}</Text>
          <Text style={ownerStyles.subtitle}>{age !== null ? `Last updated ${age === 0 ? 'less than a minute' : `${age} ${age === 1 ? 'minute' : 'minutes'}`} ago` : 'No location recorded'}</Text>
          {elapsed !== null && elapsed > LOCATION_GAP_MS && <Text style={ownerStyles.error}>Location signal is older than 5 minutes.</Text>}
          {employee.attendance_id && <Button compact secondary label="View shift route" accessibilityLabel={`View shift route for ${employee.full_name ?? 'employee'}`} onPress={() => openShift(employee.attendance_id!)} />}
          {location && <Pressable accessibilityRole="link" accessibilityLabel={`Open ${employee.full_name ?? 'employee'} in Google Maps`}
            onPress={() => { setLinkError(null); void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${employee.lat},${employee.lng}`).catch(() => setLinkError('Could not open Google Maps. Please try again.')); }} style={styles.link}>
            <Text style={styles.linkText}>Open in Google Maps ↗</Text>
          </Pressable>}
        </View>;
      })}
      <View style={ownerStyles.card}>
        <Text role="heading" style={ownerStyles.sectionTitle}>Today · Not clocked in yet ({notYet.length})</Text>
        <Text style={ownerStyles.subtitle}>Active employees with no hours recorded today. Overnight shifts count as worked today.</Text>
        {notYet.length ? notYet.map((employee) => <Text key={employee.id} style={styles.body}>{employee.full_name ?? 'Employee'}</Text>) : <Text style={ownerStyles.subtitle}>Everyone has clocked in today.</Text>}
      </View>
      <View style={ownerStyles.card}>
        <Text role="heading" style={ownerStyles.sectionTitle}>Past shifts</Text>
        {history.error && <Feedback message={history.error} />}
        {history.loading && <ActivityIndicator accessibilityLabel="Loading past shifts" />}
        {history.data?.shifts.length === 0 && <Text style={ownerStyles.subtitle}>No past shifts.</Text>}
        {history.data?.shifts.map((shift) => {
          const label = shift.employee?.full_name ?? employees.find((employee) => employee.id === shift.employee_id)?.full_name ?? 'Employee';
          const date = formatDubai(shift.clock_in_at, { dateStyle: 'medium' });
          return <Pressable key={shift.id} accessibilityRole="link" onPress={() => openShift(shift.id)} style={styles.link}>
            <Text style={styles.linkText}>{label} · {date} · {formatTime(shift.clock_in_at)} to {formatTime(shift.clock_out_at)}</Text>
          </Pressable>;
        })}
        <View style={ownerStyles.row}>
          {historyPage > 0 && <Button compact secondary label="Newer shifts" onPress={() => setHistoryPage((page) => page - 1)} />}
          {history.data?.more && <Button compact secondary label="Older shifts" onPress={() => setHistoryPage((page) => page + 1)} />}
        </View>
      </View>
    </>}
  </OwnerPage>;
}
const styles = StyleSheet.create({
  live: { color: colors.muted, fontSize: 14, lineHeight: 21, flexShrink: 1 },
  body: { color: colors.text, fontSize: 16, lineHeight: 24 },
  link: { minHeight: 48, justifyContent: 'center' },
  linkText: { color: colors.primary, fontSize: 16, fontWeight: '700', textDecorationLine: 'underline' },
});
