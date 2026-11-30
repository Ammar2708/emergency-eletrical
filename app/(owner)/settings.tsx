import { useRef,useState } from 'react';
import { router,type Href } from 'expo-router';
import { ActivityIndicator,Text,View } from 'react-native';
import { Button } from '@/components/Button';
import { Feedback } from '@/components/owner/Feedback';
import { FormField } from '@/components/owner/FormField';
import { OwnerPage,ownerStyles } from '@/components/owner/OwnerPage';
import { colors } from '@/config/theme';
import { getReportSettings,reportError,saveReportSettings } from '@/lib/reports';
import { useOwnerResource } from '@/lib/useOwnerResource';
import type { CompanySettings } from '@/types/reports';

function SettingsForm({ settings,onSaved }: {settings:CompanySettings;onSaved:(settings:CompanySettings)=>void}) {
  const [start,setStart]=useState(settings.expected_start_time.slice(0,5)); const [grace,setGrace]=useState(String(settings.grace_minutes));
  const [busy,setBusy]=useState(false); const [error,setError]=useState<string|null>(null); const [success,setSuccess]=useState(false); const lock=useRef(false);
  async function save() {
    if(lock.current) return;
    lock.current=true;setBusy(true);setError(null);setSuccess(false);
    try {const saved=await saveReportSettings(start.trim(),grace);onSaved(saved);setSuccess(true);}
    catch(error) {setError(reportError(error));}
    finally {lock.current=false;setBusy(false);}
  }
  return <View style={ownerStyles.card}>
    <Text role="heading" style={ownerStyles.sectionTitle}>Attendance schedule</Text>
    <Text style={ownerStyles.subtitle}>Times use Asia/Dubai. A first clock-in exactly on the expected time plus grace is on time. Later clock-ins are late.</Text>
    <FormField label="Expected start time (HH:MM)" value={start} onChangeText={setStart} placeholder="08:00" maxLength={5} autoCapitalize="none" editable={!busy} />
    <FormField label="Grace minutes" value={grace} onChangeText={setGrace} keyboardType="number-pad" inputMode="numeric" editable={!busy} />
    <Text style={ownerStyles.subtitle}>Use a 24-hour start time and 0–1440 grace minutes. Current settings recalculate lateness for all report dates. Overnight carry-in counts as on time.</Text>
    {error && <Feedback message={error} />}{success && <Feedback success message="Attendance settings saved." />}
    <Button label="Save settings" loading={busy} loadingLabel="Saving settings…" onPress={()=>void save()} />
  </View>;
}
export default function ReportSettingsScreen() {
  const resource=useOwnerResource('report-settings',getReportSettings);
  return <OwnerPage title="Attendance settings" subtitle="Owner settings for report lateness" onBack={()=>router.replace('/reports' as Href)} backLabel="Reports">
    {resource.loading && <ActivityIndicator accessibilityLabel="Loading attendance settings" color={colors.primary} />}
    {resource.error && <><Feedback message={resource.error}/><Button secondary label="Retry settings" onPress={()=>void resource.reload()} /></>}
    {resource.data && <SettingsForm settings={resource.data} onSaved={(saved)=>resource.update(()=>saved)} />}
  </OwnerPage>;
}
