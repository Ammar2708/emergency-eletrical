import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { FormField } from '@/components/owner/FormField';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { GoogleMapsAttribution } from '@/components/tasks/AddressAutocomplete';
import { GOOGLE_ROUTING_TRAFFIC } from '@/config/company';
import { colors } from '@/config/theme';
import { getTravelTime, type TravelTimeEmployee } from '@/lib/adminApi';
import { getAssignees } from '@/lib/tasks';
import { useOwnerResource } from '@/lib/useOwnerResource';

type Props = { selected: string; onSelect: (id: string) => void; lat: number | null; lng: number | null; disabled?: boolean };
export function AssigneePicker({ selected, onSelect, lat, lng, disabled = false }: Props) {
  const resource = useOwnerResource('active-assignees', getAssignees);
  const [search, setSearch] = useState('');
  const [travel, setTravel] = useState<TravelTimeEmployee[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let disposed = false;
    const timer = setTimeout(async () => {
      setTravel([]); setError(null);
      if (lat === null || lng === null) { setLoading(false); return; }
      setLoading(true);
      try {
        const result = await getTravelTime({ dest_lat: lat, dest_lng: lng, traffic: GOOGLE_ROUTING_TRAFFIC });
        if (!disposed) setTravel([...result.employees].sort((a,b) => a.duration_seconds - b.duration_seconds));
      } catch {
        if (!disposed) setError('Travel times are unavailable. You can still select an active employee below.');
      } finally { if (!disposed) setLoading(false); }
    }, 600);
    return () => { disposed = true; clearTimeout(timer); };
  }, [lat, lng, attempt]);
  const employees = resource.data ?? [];
  const visible = employees.filter((employee) => (employee.full_name ?? '').toLowerCase().includes(search.toLowerCase()));
  const suggested = travel.filter((entry) => visible.some((employee) => employee.id === entry.employee_id));
  const row = (id: string, name: string | null, route?: TravelTimeEmployee) => <Pressable key={id} accessibilityRole="radio" accessibilityLabel={`Assign ${name ?? 'employee'}`}
    accessibilityState={{ checked: selected === id, disabled }} aria-checked={selected === id} disabled={disabled} onPress={() => onSelect(id)} style={[styles.employee, selected === id && styles.selected]}>
    <Text style={styles.name}>{selected === id ? '● ' : '○ '}{name ?? 'Unnamed employee'}</Text>
    {route && <><Text style={styles.detail}>{Math.max(1, Math.round(route.duration_seconds / 60))} min · {(route.distance_meters / 1000).toFixed(1)} km{route.estimated ? ' · estimated' : ' · driving'}</Text>
      <Text style={styles.detail}>Location {Math.floor(route.location_age_seconds / 60)} min old</Text>
      {route.routing_source === 'google' && <GoogleMapsAttribution />}</>}
  </Pressable>;
  return <View style={{ gap: 12 }}>
    <Text role="heading" style={ownerStyles.sectionTitle}>Assign employee</Text>
    <FormField label="Find an active employee" value={search} onChangeText={setSearch} editable={!disabled} />
    {resource.loading && <ActivityIndicator accessibilityLabel="Loading active employees" color={colors.primary} />}
    {resource.error && <><Text role="alert" style={ownerStyles.error}>{resource.error}</Text><Button compact secondary label="Reload employees" onPress={() => void resource.reload()} /></>}
    {lat !== null && lng !== null && <>
      <Text style={styles.name}>Nearest clocked-in employees</Text>
      <Text style={ownerStyles.subtitle}>Ordered by drive time. Estimates use straight-line distance when routing is unavailable.</Text>
      {loading && <Text role="status" style={ownerStyles.subtitle}>Finding travel times…</Text>}
      {error && <><Text role="alert" style={ownerStyles.error}>{error}</Text><Button compact secondary label="Retry travel times" disabled={loading || disabled} onPress={() => setAttempt((n) => n + 1)} /></>}
      {!loading && !error && !suggested.length && <Text style={ownerStyles.subtitle}>No clocked-in employees with a recorded location are available.</Text>}
      {suggested.map((entry) => row(entry.employee_id, employees.find((employee) => employee.id === entry.employee_id)?.full_name ?? entry.full_name, entry))}
    </>}
    <Text style={styles.name}>All active employees</Text>
    {visible.map((employee) => row(employee.id, employee.full_name))}
    {!resource.loading && !visible.length && <Text style={ownerStyles.subtitle}>No active employees found.</Text>}
  </View>;
}
const styles = StyleSheet.create({
  employee: { minHeight: 58, padding: 14, borderWidth: 1, borderColor: colors.border, borderRadius: 12, gap: 8, backgroundColor: colors.surface },
  selected: { borderColor: colors.primary, backgroundColor: colors.accentSurface, borderWidth: 2 },
  name: { fontSize: 16, color: colors.primary, fontWeight: '700' },
  detail: { fontSize: 14, color: colors.muted, lineHeight: 21 },
});
