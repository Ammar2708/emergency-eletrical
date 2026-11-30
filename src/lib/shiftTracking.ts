import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import { LOCATION_INTERVAL_MS } from '@/config/locationTrail';
import { hasLocationConsent, locationDevice, submitLocation } from '@/lib/attendance';
import { accurateLocation, drainLocationQueue, enqueueLocation, locationDecision } from '@/lib/locationTrail';
import { initializeSupabase, supabase } from '@/lib/supabase';
import type { LocationSample, NewLocationPoint } from '@/types/attendance';
import type { Attendance } from '@/types/database';

const TASK = 'employee-shift-location';
const STORAGE_KEY = 'employee-shift-location-v2';
const GPS_INTERVAL_MS = 5000;
export const supportsBackgroundTracking = Platform.OS === 'android';

type TrackingState = { attendanceId: string; employeeId: string; last?: LocationSample; suspect?: LocationSample; queue: NewLocationPoint[] };
let serial: Promise<unknown> = Promise.resolve();
let wanted: string | null | undefined;
let report: ((error: string | null) => void) | undefined;
let reportAccuracy: ((poor: boolean) => void) | undefined;
let watching: Location.LocationSubscription | undefined;
let request: AbortController | undefined;
let verifiedAt = 0;
let retryAt = 0;

function serialize<T>(operation: () => Promise<T>) {
  const next = serial.then(operation);
  serial = next.catch(() => {});
  return next;
}

async function readState(): Promise<TrackingState | null> {
  const value = await AsyncStorage.getItem(STORAGE_KEY);
  return value ? JSON.parse(value) : null;
}

async function clearTracking() {
  watching?.remove();
  watching = undefined;
  try {
    await AsyncStorage.removeItem(STORAGE_KEY);
  } finally {
    if (supportsBackgroundTracking && await Location.hasStartedLocationUpdatesAsync(TASK)) {
      await Location.stopLocationUpdatesAsync(TASK);
    }
  }
}

export function stopShiftTracking() {
  wanted = null;
  report = undefined;
  reportAccuracy = undefined;
  request?.abort();
  return serialize(clearTracking);
}

async function withDeadline<T>(fn: (signal: AbortSignal) => PromiseLike<T>) {
  const current = new AbortController();
  request = current;
  const timeout = setTimeout(() => current.abort(), 5000);
  try { return await fn(current.signal); }
  finally { clearTimeout(timeout); if (request === current) request = undefined; }
}

async function verifyShift(state: TrackingState): Promise<'open' | 'closed' | 'offline'> {
  if (await initializeSupabase() || !supabase) return 'offline';
  const client = supabase;
  const { data, error, status } = await withDeadline((signal) => client.rpc('attendance_context').abortSignal(signal));
  if (error) return error.code === '42501' || status === 401 || status === 403 ? 'closed' : 'offline';
  const shift = data?.open_shift;
  return hasLocationConsent(data) && shift?.id === state.attendanceId && shift.employee_id === state.employeeId ? 'open' : 'closed';
}

async function processLocations(locations: Location.LocationObject[], force = false) {
  if (wanted === null || (!supportsBackgroundTracking && AppState.currentState !== 'active')) return;
  const state = await readState();
  if (!state || (wanted !== undefined && wanted !== state.attendanceId)) return;
  const active = () => wanted === undefined || wanted === state.attendanceId;
  const points = locations.map(({ coords, timestamp }) => ({
    lat: coords.latitude, lng: coords.longitude, accuracy_m: coords.accuracy, captured_at: new Date(timestamp).toISOString(),
  })).sort((a, b) => a.captured_at.localeCompare(b.captured_at));
  const now = Date.now();
  let connection: 'open' | 'closed' | 'offline' = 'offline';
  if (force || (now >= retryAt && (state.queue.length > 0 || now - verifiedAt >= LOCATION_INTERVAL_MS))) {
    connection = await verifyShift(state);
    if (!active()) return;
    if (connection === 'closed') {
      wanted = null;
      await clearTracking();
      return;
    }
    if (connection === 'open') verifiedAt = now;
    else retryAt = now + GPS_INTERVAL_MS * 3;
  } else if (now < retryAt) {
    connection = 'offline';
  } else {
    connection = 'open';
  }
  if (!active()) return;
  for (const point of points) {
    reportAccuracy?.(!accurateLocation(point));
    const decision = locationDecision(state.last, point, state.suspect);
    state.suspect = decision.suspect;
    if (!decision.point) continue;
    state.last = decision.point;
    state.queue = enqueueLocation(state.queue, { ...decision.point, id: Crypto.randomUUID(), employee_id: state.employeeId,
      attendance_id: state.attendanceId, source: 'native', device_type: locationDevice(), gap_before: false,
      confirmation: decision.confirmation });
  }
  const persist = () => AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  await persist();
  if (connection !== 'open') {
    if (state.queue.length) report?.('Location updates are waiting for a connection.');
    return;
  }
  const { result, invalid } = await drainLocationQueue(state.queue, (point) => withDeadline((signal) => submitLocation(point, signal)),
    persist, active);
  if (!active()) return;
  if (result === 'closed') { wanted = null; await clearTracking(); return; }
  if (result === 'retry') retryAt = Date.now() + GPS_INTERVAL_MS * 3;
  report?.(invalid ? 'Some locations could not be saved. Check your phone’s date and time settings.'
    : state.queue.length ? 'Location updates are waiting for a connection.' : null);
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK, ({ data }) =>
  serialize(() => processLocations(data?.locations ?? [])).catch(() => {
    report?.('Location update paused. Return to the app to check location access.');
  }));

export async function backgroundTrackingAllowed() {
  if (!supportsBackgroundTracking) return true;
  return (await Location.getBackgroundPermissionsAsync()).granted &&
    (Number(Platform.Version) < 33 || await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS));
}

export async function requestBackgroundTracking() {
  if (!supportsBackgroundTracking) return true;
  if (!(await Location.requestForegroundPermissionsAsync()).granted ||
      !(await Location.requestBackgroundPermissionsAsync()).granted) return false;
  return Number(Platform.Version) < 33 || (await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)) === PermissionsAndroid.RESULTS.GRANTED;
}

export function startShiftTracking(shift: Attendance, first: LocationSample | undefined, onError: (error: string | null) => void,
  onAccuracy?: (poor: boolean) => void) {
  wanted = shift.id;
  report = onError;
  reportAccuracy = onAccuracy;
  return serialize(async () => {
    if (wanted !== shift.id) return;
    const previous = await readState();
    if (previous?.attendanceId !== shift.id) {
      await clearTracking();
      if (wanted !== shift.id) return;
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({
        attendanceId: shift.id, employeeId: shift.employee_id, last: first, queue: [],
      } satisfies TrackingState));
      verifiedAt = Date.now();
      retryAt = 0;
    }
    if (wanted !== shift.id) return;
    const options = { accuracy: Location.Accuracy.BestForNavigation, timeInterval: GPS_INTERVAL_MS, distanceInterval: 0 };
    if (supportsBackgroundTracking) {
      if (!await backgroundTrackingAllowed()) {
        await clearTracking();
        onError('Allow background location and notifications so this shift can be recorded.');
        return;
      }
      if (wanted === shift.id && !await Location.hasStartedLocationUpdatesAsync(TASK)) {
        if (wanted !== shift.id) return;
        await Location.startLocationUpdatesAsync(TASK, { ...options, foregroundService: {
          notificationTitle: 'Emergency Electrical Service: location in use while clocked in',
          notificationBody: 'Location recording stops when you clock out or sign out.',
          killServiceOnDestroy: false,
        } });
      }
    } else if (!watching) {
      watching = await Location.watchPositionAsync(options, (point) => {
        void serialize(() => processLocations([point])).catch(() => onError('Location update paused. Check your location settings.'));
      });
    }
  });
}

export function flushShiftTracking() {
  return serialize(() => processLocations([], true));
}
