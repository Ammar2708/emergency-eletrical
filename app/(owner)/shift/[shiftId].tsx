import { useCallback, useEffect, useMemo, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Linking, Platform, Switch, Text, View } from 'react-native';
import { ShiftRouteMap } from '@/components/attendance/ShiftRouteMap';
import { Button } from '@/components/Button';
import { Feedback } from '@/components/owner/Feedback';
import { OwnerPage, ownerStyles } from '@/components/owner/OwnerPage';
import { LOCATION_GAP_MS } from '@/config/locationTrail';
import { getShiftRoute } from '@/lib/attendance';
import { dubaiClock24 } from '@/lib/dubaiTime';
import { distanceMeters, routeDistance, smoothTrail } from '@/lib/locationTrail';
import { supabase } from '@/lib/supabase';
import { useOwnerResource } from '@/lib/useOwnerResource';
import type { Coordinates, LocationDevice, ShiftRoute } from '@/types/attendance';

type Entry = Coordinates & { key: string; time: string; label?: string; gap?: boolean; address?: string | null;
  accuracy_m: number | null; low_accuracy?: boolean; accepted?: boolean; heartbeat?: boolean };
const DEVICE_LABELS: Record<LocationDevice, string> = {
  unknown: 'Unknown device', browser: 'Web browser', android: 'Android', iphone: 'iPhone', ipad: 'iPad',
};
const NO_POINTS: Coordinates[] = [];

function summarize({ shift, points }: ShiftRoute) {
  const start: Entry = { key: 'start', time: shift.clock_in_at, lat: shift.clock_in_lat, lng: shift.clock_in_lng, label: 'Clock-in', accuracy_m: null };
  const end: Entry | null = shift.clock_out_at && shift.clock_out_lat !== null && shift.clock_out_lng !== null
    ? { key: 'end', time: shift.clock_out_at, lat: shift.clock_out_lat, lng: shift.clock_out_lng, label: 'Clock-out', accuracy_m: null } : null;
  const entries: Entry[] = points.map((point) => ({ ...point, key: point.id, time: point.captured_at, gap: point.gap_before }));
  const first = entries.find((entry, i) => points[i].point_kind === 'clock_in' ||
    (points[i].point_kind === 'legacy' && distanceMeters(entry, start) < 1 && Math.abs(Date.parse(entry.time) - Date.parse(start.time)) <= 30_000));
  if (first) { first.label = start.label; first.time = start.time; }
  else entries.unshift(start);
  if (end) {
    const endPoint = [...points].reverse().find((point) => point.id !== first?.key && (point.point_kind === 'clock_out' ||
      (point.point_kind === 'legacy' && distanceMeters(point, end) < 1 && Math.abs(Date.parse(point.captured_at) - Date.parse(end.time)) <= 30_000)));
    const last = entries.find((entry) => entry.key === endPoint?.id);
    if (last) { last.label = end.label; last.time = end.time; }
    else entries.push(end);
  }
  const segments: Entry[][] = [];
  let newSegment = true;
  let lastAccepted: Entry | undefined;
  for (const entry of entries) {
    if (!entry.accepted) continue;
    lastAccepted = entry;
    newSegment ||= Boolean(entry.gap);
    if (entry.heartbeat) continue;
    if (newSegment) { segments.push([]); newSegment = false; }
    segments.at(-1)!.push(entry);
  }
  const directions = segments.reduce<Entry[]>((longest, segment) => segment.length > longest.length ? segment : longest, []);
  return { start, end, entries, segments: segments.map(smoothTrail), directions,
    lowAccuracy: entries.filter((entry) => entry.low_accuracy), last: lastAccepted };
}

export default function ShiftRouteScreen() {
  const { shiftId } = useLocalSearchParams<{ shiftId: string }>();
  const load = useCallback((signal: AbortSignal) => getShiftRoute(shiftId, signal), [shiftId]);
  const resource = useOwnerResource(shiftId, load);
  const [linkError, setLinkError] = useState(false);
  const [showLowAccuracy, setShowLowAccuracy] = useState(false);
  const reload = resource.reload;
  const open = resource.data?.shift.clock_out_at === null;
  useEffect(() => {
    if (!supabase || !open) return;
    const client = supabase;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => { clearTimeout(timer); timer = setTimeout(() => void reload(true), 300); };
    const channel = client.channel(`owner-shift-${shiftId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'employee_location_points', filter: `attendance_id=eq.${shiftId}` }, refresh)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'attendance', filter: `id=eq.${shiftId}` }, refresh)
      .subscribe();
    const poll = setInterval(refresh, 30_000);
    return () => { clearTimeout(timer); clearInterval(poll); void client.removeChannel(channel); };
  }, [open, reload, shiftId]);
  const route = useMemo(() => resource.data ? summarize(resource.data) : null, [resource.data]);
  function openMaps() {
    if (!route || route.directions.length < 2) return;
    const points = route.directions.slice(1, -1);
    const waypoints = Array.from({ length: Math.min(3, points.length) }, (_, index) => points[Math.floor(index * points.length / Math.min(3, points.length))]);
    const pair = ({ lat, lng }: Coordinates) => `${lat},${lng}`;
    const url = `https://www.google.com/maps/dir/?api=1&origin=${pair(route.directions[0])}&destination=${pair(route.directions.at(-1)!)}` +
      (waypoints.length ? `&waypoints=${encodeURIComponent(waypoints.map(pair).join('|'))}` : '');
    setLinkError(false);
    void Linking.openURL(url).catch(() => setLinkError(true));
  }
  const quality = resource.data?.quality;
  const ongoingGap = Boolean(open && route && resource.data && resource.data.loadedAt - Date.parse((route.last ?? route.start).time) > LOCATION_GAP_MS);
  return <OwnerPage title="Shift route" subtitle={resource.data?.employeeName ? `${resource.data.employeeName} · Dubai time (UTC+4)` : 'Dubai time (UTC+4)'} backLabel="Attendance"
    onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/attendance'); }} refreshing={resource.refreshing} onRefresh={() => void reload(true)}>
    {resource.error && <><Feedback message={resource.error} /><Button secondary label="Retry shift route" onPress={() => void reload(true)} /></>}
    {resource.loading && <ActivityIndicator accessibilityLabel="Loading shift route" />}
    {route && quality && <View style={ownerStyles.card}>
      <Text style={ownerStyles.sectionTitle}>{routeDistance(quality)}</Text>
      <Text style={ownerStyles.subtitle}>Device type: {quality.device_types.map((device) => DEVICE_LABELS[device]).join(', ') || 'Not reported'}</Text>
      <Text style={ownerStyles.subtitle}>Average accuracy: {quality.average_accuracy_m === null ? 'Not reported' : `${Math.round(quality.average_accuracy_m)} m`}</Text>
      {quality.low_accuracy_count > quality.point_count / 2 && <Feedback message="This device reports an approximate location (for example a computer without GPS). The route may be inaccurate. Use a phone for accurate tracking." />}
      {resource.data?.points.length === 0 && <Text style={ownerStyles.subtitle}>No trail points are available for this shift.</Text>}
      <View style={ownerStyles.row}>
        <Text style={ownerStyles.subtitle}>Show low-accuracy points</Text>
        <Switch accessibilityLabel="Show low-accuracy points" value={showLowAccuracy} onValueChange={setShowLowAccuracy} />
      </View>
      <ShiftRouteMap segments={route.segments} lowAccuracy={showLowAccuracy ? route.lowAccuracy : NO_POINTS} start={route.start} end={route.end} />
      {Platform.OS !== 'web' && <Button secondary label="Open route in Google Maps" disabled={route.directions.length < 2} onPress={openMaps} />}
      {linkError && <Feedback message="Could not open Google Maps. Try again." />}
      <Text role="heading" style={ownerStyles.sectionTitle}>Timeline</Text>
      {route.entries.map((entry) => <View key={entry.key} style={{ gap: 4 }}>
        {entry.gap && <Text style={ownerStyles.error}>No signal</Text>}
        <Text style={ownerStyles.subtitle}>{entry.label ? `${entry.label} · ` : ''}{dubaiClock24(entry.time, { date: true, seconds: true })}</Text>
        <Text style={ownerStyles.subtitle}>Accuracy: {entry.accuracy_m === null ? 'Not reported' : `${Math.round(entry.accuracy_m)} m`}
          {entry.low_accuracy ? ' · Low accuracy' : entry.heartbeat ? ' · Heartbeat' : entry.accepted === false ? ' · Excluded from route' : ''}</Text>
        <Text selectable style={ownerStyles.subtitle}>{entry.lat.toFixed(5)}, {entry.lng.toFixed(5)}</Text>
        {entry.address && <Text style={ownerStyles.subtitle}>{entry.address}</Text>}
      </View>)}
      {ongoingGap && <Text style={ownerStyles.error}>No signal</Text>}
    </View>}
  </OwnerPage>;
}
