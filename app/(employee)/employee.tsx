import { ActivityIndicator, Linking, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { AppVersion } from '@/components/AppVersion';
import { Feedback } from '@/components/owner/Feedback';
import { OwnerPage, ownerStyles } from '@/components/owner/OwnerPage';
import { colors } from '@/config/theme';
import { formatDuration, formatTime } from '@/lib/attendance';
import { useAttendance } from '@/lib/AttendanceProvider';

export default function EmployeeHome() {
  const attendance = useAttendance();
  const { data, busy, consent } = attendance;
  const open = data?.open_shift;
  const clockDisabled = Boolean(busy) || (!open && !consent);
  return <OwnerPage title="Your attendance" subtitle="Work times are recorded by the server. Times shown in Dubai time."
    onRefresh={() => void attendance.refresh()} busy={Boolean(busy)}>
    {attendance.loading && <ActivityIndicator accessibilityLabel="Loading attendance" color={colors.primary} />}
    {attendance.error && <Feedback message={attendance.error} />}
    {attendance.locationError && <Feedback message={attendance.locationError} />}
    {attendance.clockLocationError && attendance.retryLocation && <>
      <Feedback message={attendance.clockLocationError} />
      <Button secondary label="Retry Location" disabled={clockDisabled} onPress={attendance.retryLocation} />
    </>}
    {attendance.poorAccuracy && <View style={ownerStyles.card}>
      <Text role="heading" style={ownerStyles.sectionTitle}>Turn on high-accuracy location / GPS</Text>
      <Text style={ownerStyles.subtitle}>Android: Open Settings → Location → Location services → Google Location Accuracy. Allow precise location for the app.</Text>
      <Text style={ownerStyles.subtitle}>iPhone: Open Settings → Privacy &amp; Security → Location Services → this app, then turn on Precise Location.</Text>
      {Platform.OS === 'web' && <Text style={ownerStyles.subtitle}>Use a phone with GPS if this browser only reports an approximate location.</Text>}
    </View>}
    {open && consent && attendance.needsBackground && <Button secondary label="Enable background location" onPress={attendance.showPermissionPrompt} />}
    {(attendance.error || attendance.locationError || attendance.clockLocationError) && Platform.OS !== 'web' && <Button secondary label="Open app settings" onPress={() => { void Linking.openSettings(); }} />}
    {attendance.message && <Feedback success message={attendance.message} />}
    {data && !consent && <View style={ownerStyles.card}>
      <Text role="heading" style={ownerStyles.sectionTitle}>Location consent</Text>
      <Text style={styles.body}>Your location is recorded repeatedly while you are clocked in and never after clock-out. The owner can see your location and shift route.</Text>
      <Button label="Accept" loading={busy === 'consent'} loadingLabel="Saving acceptance…" disabled={Boolean(busy)} onPress={() => void attendance.run('consent')} />
    </View>}
    <View style={styles.shift}>
      <Text style={styles.label}>CURRENT STATUS</Text>
      <Text role="status" style={styles.status}>{open ? 'Clocked in' : data ? 'Clocked out' : 'Loading…'}</Text>
      {open && <>
        <Text accessibilityLabel="Current shift duration" style={styles.timer}>{formatDuration(attendance.elapsed)}</Text>
        <Text style={styles.detail}>Clocked in at {formatTime(open.clock_in_at)}</Text>
        {Platform.OS === 'web' && <Text style={styles.detail}>Keep the app open while you are clocked in.</Text>}
      </>}
      <Pressable accessibilityRole="button" accessibilityLabel={open ? 'Clock Out' : 'Clock In'} accessibilityState={{ disabled: clockDisabled, busy: Boolean(busy) }}
        disabled={clockDisabled} onPress={() => void attendance.run(open ? 'out' : 'in')}
        style={({ pressed }) => [styles.clock, (pressed || clockDisabled) && styles.dimmed]}>
        {busy && busy !== 'consent' && <ActivityIndicator color={colors.primary} />}
        <Text style={styles.clockText}>{busy === 'in' || busy === 'out' ? 'Getting GPS & saving…' : open ? 'Clock Out' : 'Clock In'}</Text>
      </Pressable>
      <Text style={styles.detail}>{consent || open ? 'A current GPS location is required.' : 'Accept the location notice to record attendance.'}</Text>
    </View>
    {data && <View style={ownerStyles.card}>
      <Text role="heading" style={ownerStyles.sectionTitle}>Today</Text>
      <View style={ownerStyles.row}><Text style={styles.body}>First clock-in</Text><Text style={styles.value}>{formatTime(data.first_clock_in_today)}</Text></View>
      <View style={ownerStyles.row}><Text style={styles.body}>Total hours worked</Text><Text accessibilityLabel="Total hours worked today" style={styles.value}>{formatDuration(attendance.total)}</Text></View>
      <Text style={ownerStyles.subtitle}>Includes all shifts and any overnight hours worked today.</Text>
    </View>}
    <Button secondary label="Refresh attendance" disabled={Boolean(busy)} onPress={() => void attendance.refresh()} />
    {Platform.OS === 'web' && <AppVersion />}
    <Modal visible={attendance.permissionPrompt} transparent animationType="fade" onRequestClose={attendance.dismissPermissionPrompt}>
      <View style={styles.permission}>
        <View style={ownerStyles.card} accessibilityViewIsModal>
          <Text role="heading" style={ownerStyles.sectionTitle}>Location during your shift</Text>
          <Text style={styles.body}>Choose Allow all the time for location and allow notifications. Your shift route can then be recorded while your phone is locked or you are using another app. A notification shows when recording is active. Recording stops when you clock out or sign out.</Text>
          <Button label="Continue to permissions" onPress={() => void attendance.run('in', true)} />
          <Button secondary label="Cancel" onPress={attendance.dismissPermissionPrompt} />
        </View>
      </View>
    </Modal>
  </OwnerPage>;
}
const styles = StyleSheet.create({
  permission: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#0008' },
  shift: { backgroundColor: colors.primary, borderRadius: 20, padding: 24, gap: 18, alignItems: 'center' },
  label: { color: colors.accent, fontSize: 12, letterSpacing: 1.5, fontWeight: '700' },
  status: { color: colors.onPrimary, fontSize: 28, fontWeight: '700' },
  timer: { fontVariant: ['tabular-nums'], color: colors.onPrimary, fontSize: 42, fontWeight: '700' },
  detail: { color: colors.onPrimary, fontSize: 14, lineHeight: 22, textAlign: 'center' },
  clock: { width: '100%', minHeight: 92, borderRadius: 16, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 16 },
  clockText: { color: colors.primary, fontSize: 25, fontWeight: '700', textAlign: 'center' },
  dimmed: { opacity: 0.6 },
  body: { color: colors.text, fontSize: 16, lineHeight: 25 },
  value: { color: colors.primary, fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
