import { useCallback, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Button } from '@/components/Button';
import { ActionDialog } from '@/components/owner/ActionDialog';
import { EmployeeStatusBadge } from '@/components/owner/EmployeeStatusBadge';
import { Feedback } from '@/components/owner/Feedback';
import { OwnerPage, ownerStyles } from '@/components/owner/OwnerPage';
import { PasswordField } from '@/components/owner/PasswordField';
import { colors } from '@/config/theme';
import { removeEmployee, resetEmployeePassword, signoutDevice } from '@/lib/adminApi';
import { adminErrorMessage } from '@/lib/employeeForms';
import { formatDubai } from '@/lib/dubaiTime';
import { getEmployee } from '@/lib/employees';
import { useOwnerResource } from '@/lib/useOwnerResource';
import type { EmployeeDevice } from '@/types/database';
import {validPassword,PASSWORD_HELP} from '@/lib/passwordPolicy';

type Dialog = { type: 'remove' } | { type: 'reset' } | { type: 'device'; device: EmployeeDevice };
const deviceStatus = { active: 'Active', stale: 'Inactive', signed_out: 'Signed out' };
const devicePlatforms: Record<string, string> = { android: 'Android', ios: 'iOS', web: 'Web' };

export default function EmployeeDetail() {
  const { employeeId } = useLocalSearchParams<{ employeeId: string }>();
  const router = useRouter();
  const load = useCallback((signal: AbortSignal) => getEmployee(employeeId, signal), [employeeId]);
  const resource = useOwnerResource(employeeId, load);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [resetSuccess, setResetSuccess] = useState(false);
  const inFlight = useRef(false);
  const details = resource.data;
  const profile = details?.profile;
  const wide = useWindowDimensions().width >= 760;
  const locked = busy || generating;
  function back() { router.replace({ pathname: '/(owner)/owner', params: { filter: profile?.active === false ? 'disabled' : 'active' } }); }
  function open(value: Dialog) { setDialog(value); setError(null); setPassword(''); setPasswordError(undefined); setResetSuccess(false); }
  function close() { if (!locked) { setDialog(null); setError(null); setPassword(''); setPasswordError(undefined); } }
  async function confirm() {
    if (!dialog || !profile || inFlight.current || generating) return;
    if (dialog.type === 'reset' && !validPassword(password)) {
      setPasswordError(PASSWORD_HELP);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (dialog.type === 'remove') {
        await removeEmployee({ employee_id: profile.id });
        // Keep the confirmed account state if the follow-up read fails.
        resource.update((current) => ({
          profile: { ...current.profile, active: false, status: 'disabled', active_device_count: 0, deviceWarning: null },
          devices: current.devices.map((device) => ({ ...device, status: 'signed_out' })),
        }));
        setNotice('Employee disabled. Their history has been kept, and they remain in the Disabled list.');
      } else if (dialog.type === 'device') {
        await signoutDevice({ device_id: dialog.device.id });
        setNotice('Device signed out. The employee’s existing sessions have been revoked.');
      } else {
        await resetEmployeePassword({ employee_id: profile.id, new_password: password });
        setNotice(`Password reset for ${profile.email ?? 'this employee'}. Share the new password securely.`);
        setResetSuccess(true);
      }
      setDialog(null);
      await resource.reload(true);
    } catch (failure) {
      setError(adminErrorMessage(failure));
      // An interrupted multi-step action may already have changed the profile.
      void resource.reload(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const refresh = () => { if (!locked && !resource.loading && !resource.refreshing) void resource.reload(true); };
  return <OwnerPage title={profile?.full_name || 'Employee details'} subtitle="Profile, device access and account controls." onBack={back} busy={locked} refreshing={resource.refreshing} onRefresh={refresh}>
    {notice && <Feedback success message={notice} />}
    {resource.error && <Feedback message={resource.error} />}
    {resource.loading && !details && <View style={styles.loading}><ActivityIndicator color={colors.primary} /><Text role="status" style={ownerStyles.subtitle}>Loading employee…</Text></View>}
    {!details && !resource.loading && <Button secondary label="Try again" loading={resource.refreshing} onPress={() => void resource.reload(true)} />}
    {profile && details && <>
      <View style={[styles.columns, !wide && styles.stacked]}>
        <View style={[ownerStyles.card, styles.column]}>
          <View style={ownerStyles.row}><Text role="heading" style={ownerStyles.sectionTitle}>Profile</Text><EmployeeStatusBadge status={profile.status} /></View>
          <Info label="Full name" value={profile.full_name || 'Not provided'} />
          <Info label="Phone" value={profile.phone || 'Not provided'} />
          <Info label="Email" value={profile.email || 'Not provided'} />
          <Info label="Joined" value={formatDubai(profile.created_at, { dateStyle: 'medium' })} />
          {!profile.active && <Text style={ownerStyles.subtitle}>This employee is disabled. Their attendance, tasks and other history are kept.</Text>}
        </View>
        <View style={[ownerStyles.card, styles.column]}>
          <Text role="heading" style={ownerStyles.sectionTitle}>Account access</Text>
          <Text style={ownerStyles.subtitle}>Reset their password or disable their account.</Text>
          <Button secondary label="Reset password" disabled={locked || !profile.active} onPress={() => open({ type: 'reset' })} />
          <Button danger label={profile.active ? 'Remove employee' : 'Employee disabled'} loading={busy && dialog?.type === 'remove'} disabled={locked || !profile.active} onPress={() => open({ type: 'remove' })} />
          {resetSuccess && <PasswordField label="New employee password" value={password} onChangeText={() => {}} readOnly disabled={locked} />}
        </View>
      </View>
      <View style={ownerStyles.card}>
        <View style={ownerStyles.row}>
          <Text role="heading" style={ownerStyles.sectionTitle}>{profile.active_device_count === null ? 'Active devices' : `Active devices (${profile.active_device_count})`}</Text>
          <Button compact secondary label="Refresh" accessibilityLabel="Refresh employee" loading={resource.refreshing} disabled={locked || resource.loading} onPress={refresh} />
        </View>
        {profile.deviceWarning && <Feedback message={profile.deviceWarning} />}
        <Text style={ownerStyles.subtitle}>Web devices are identified by browser. Clearing browser data or using a private window can show up as a new device.</Text>
        <Text style={ownerStyles.subtitle}>Signing out a device also revokes the employee’s other sessions. Your owner session stays signed in.</Text>
        {profile.active_device_count === 0 && <Text style={ownerStyles.subtitle}>No device has reported in the last 10 minutes</Text>}
        {details.devices.map((device) => <View key={device.id} style={styles.device}>
          <View style={styles.deviceInfo}>
            <Text style={styles.deviceName}>{device.device_name || 'Unnamed device'}</Text>
            <Text style={ownerStyles.subtitle}>{devicePlatforms[device.platform ?? ''] ?? (device.platform || 'Unknown platform')} · {deviceStatus[device.status]}</Text>
            <Text style={styles.lastSeen}>Last seen {device.last_seen_minutes === 0 ? 'just now' : `${device.last_seen_minutes} ${device.last_seen_minutes === 1 ? 'minute' : 'minutes'} ago`}</Text>
          </View>
          {device.status !== 'signed_out' && <Button compact secondary label="Sign out" accessibilityLabel={`Sign out ${device.device_name || 'device'}`} disabled={locked || resource.refreshing} onPress={() => open({ type: 'device', device })} />}
        </View>)}
      </View>
    </>}
    <ActionDialog visible={dialog !== null} title={dialog?.type === 'remove' ? 'Remove employee?' : dialog?.type === 'device' ? 'Sign out device?' : 'Reset employee password'}
      description={dialog?.type === 'remove' ? `Disable ${profile?.full_name || 'this employee'} and revoke their access? Their history will be kept.` : dialog?.type === 'device' ? `Sign out ${dialog.device.device_name || 'this device'}? The employee will need to sign in again. Their other sessions will also be revoked.` : `Choose a new password for ${profile?.email || 'this employee'}. Their existing sessions will be revoked.`}
      confirmLabel={dialog?.type === 'remove' ? 'Confirm removal' : dialog?.type === 'device' ? 'Confirm sign out' : 'Save new password'}
      onConfirm={() => void confirm()} onClose={close} loading={busy} disabled={generating} destructive={dialog?.type === 'remove'} error={error}>
      {dialog?.type === 'reset' && <PasswordField key="reset-password" label="New password" value={password} onChangeText={(value) => { setPassword(value); setPasswordError(undefined); }} error={passwordError} disabled={busy} onGeneratingChange={setGenerating} />}
    </ActionDialog>
  </OwnerPage>;
}

function Info({ label, value }: { label: string; value: string }) {
  return <View style={styles.info}><Text style={styles.label}>{label}</Text><Text selectable style={styles.value}>{value}</Text></View>;
}
const styles = StyleSheet.create({
  columns: { flexDirection: 'row', gap: 20, alignItems: 'flex-start' },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  column: { flex: 1, width: '100%' },
  info: { gap: 5 },
  label: { color: colors.muted, fontSize: 13 },
  value: { color: colors.text, fontSize: 16, lineHeight: 24 },
  device: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 18, gap: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  deviceInfo: { flex: 1, minWidth: 160, gap: 4 },
  deviceName: { color: colors.text, fontSize: 16, fontWeight: '600' },
  lastSeen: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
