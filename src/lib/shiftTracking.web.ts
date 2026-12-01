import * as Crypto from 'expo-crypto';
import { LOCATION_INTERVAL_MS } from '@/config/locationTrail';
import { submitLocation } from '@/lib/attendance';
import { currentLocation } from '@/lib/location';
import { SafeError } from '@/lib/SafeError';
import { accurateLocation, locationDecision } from '@/lib/locationTrail';
import type { LocationSample } from '@/types/attendance';
import type { Attendance } from '@/types/database';

let stop: (() => void) | undefined;

export const supportsBackgroundTracking = false;
export async function backgroundTrackingAllowed() { return true; }
export async function requestBackgroundTracking() { return true; }
export async function flushShiftTracking() {}
export async function stopShiftTracking() { stop?.(); stop = undefined; }

export async function startShiftTracking(shift: Attendance, first: LocationSample | undefined, report: (error: string | null) => void,
  reportAccuracy?: (poor: boolean) => void) {
  void stopShiftTracking();
  let last = first;
  let suspect: LocationSample | undefined;
  let gap = !first;
  let active = true;
  let pageOpen = true;
  let watch: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: AbortController | undefined;
  let generation = 0;
  const available = () => active && pageOpen && document.visibilityState === 'visible' && navigator.onLine;
  async function sample(point: LocationSample, epoch: number) {
    if (!available() || epoch !== generation || pending) return;
    reportAccuracy?.(!accurateLocation(point));
    const decision = locationDecision(last, point, suspect);
    suspect = decision.suspect;
    if (!decision.point) return;
    const request = new AbortController();
    pending = request;
    const timeout = setTimeout(() => request.abort(), 8000);
    try {
      const result = await submitLocation({ ...decision.point, id: Crypto.randomUUID(), employee_id: shift.employee_id,
        attendance_id: shift.id, source: 'web', device_type: 'browser', gap_before: gap,
        confirmation: decision.confirmation }, request.signal);
      if (!available() || epoch !== generation) return;
      if (result === 'closed') { stop?.(); return; }
      if (result === 'saved' || result === 'duplicate' || result === 'ignored') {
        if (result === 'saved') {
          last = decision.point;
          gap = false;
        }
        report(null);
        schedule();
      } else {
        gap = true;
        report('Location update paused. Check your connection and location settings.');
      }
    } catch {
      if (available() && epoch === generation) {
        gap = true;
        report('Location update paused. Check your connection and location settings.');
      }
    } finally {
      clearTimeout(timeout);
      if (pending === request) pending = undefined;
    }
  }
  function pause() {
    generation++;
    suspect = undefined;
    if (watch !== undefined) navigator.geolocation.clearWatch(watch);
    watch = undefined;
    clearTimeout(timer);
    pending?.abort();
    pending = undefined;
  }
  function poll() {
    const epoch = generation;
    void currentLocation(false).then((point) => sample(point, epoch), (error: unknown) => {
      if (available() && epoch === generation) {
        report(`Location update paused. ${error instanceof SafeError ? error.message : 'Check your connection and location settings.'}`);
      }
    });
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    if (available()) timer = setTimeout(poll, LOCATION_INTERVAL_MS);
  }
  function synchronize() {
    if (!available()) { gap = true; pause(); return; }
    if (watch !== undefined || !navigator.geolocation) return;
    const epoch = generation;
    watch = navigator.geolocation.watchPosition(({ coords, timestamp }) => {
      void sample({ lat: coords.latitude, lng: coords.longitude, accuracy_m: coords.accuracy, captured_at: new Date(timestamp).toISOString() }, epoch);
    }, () => {}, { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 });
    if (gap) poll();
    else schedule();
  }
  const hide = () => { pageOpen = false; synchronize(); };
  const show = () => { pageOpen = true; synchronize(); };
  document.addEventListener('visibilitychange', synchronize);
  window.addEventListener('offline', synchronize);
  window.addEventListener('online', synchronize);
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  stop = () => {
    active = false;
    pause();
    document.removeEventListener('visibilitychange', synchronize);
    window.removeEventListener('offline', synchronize);
    window.removeEventListener('online', synchronize);
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', show);
  };
  synchronize();
}
