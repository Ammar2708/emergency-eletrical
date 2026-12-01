import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useAuth } from '@/lib/auth';
import { acceptConsent, attendanceError, clockIn, clockOut, getAttendance, hasLocationConsent } from '@/lib/attendance';
import { LOCATION_INTERVAL_MS } from '@/config/locationTrail';
import { currentLocation } from '@/lib/location';
import { accurateLocation } from '@/lib/locationTrail';
import { backgroundTrackingAllowed, flushShiftTracking, requestBackgroundTracking, startShiftTracking, stopShiftTracking } from '@/lib/shiftTracking';
import { supabase } from '@/lib/supabase';
import { useForeground } from '@/lib/useForeground';
import type { AttendanceContext, LocationSample } from '@/types/attendance';

export function useAttendanceController() {
  const { profile } = useAuth();
  const foreground = useForeground();
  const [snapshot, setSnapshot] = useState<{ data: AttendanceContext; anchor: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'consent' | 'in' | 'out' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [clockLocationFailure, setClockLocationFailure] = useState<{ kind: 'in' | 'out'; shiftId?: string; message: string } | null>(null);
  const [poorAccuracy, setPoorAccuracy] = useState(false);
  const [permissionPrompt, setPermissionPrompt] = useState(false);
  const [needsBackground, setNeedsBackground] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const state = useRef(snapshot);
  const alive = useRef(true);
  const active = useRef(foreground);
  const action = useRef(false);
  const sequence = useRef(0);
  const firstPoint = useRef<{ shiftId: string; point: LocationSample } | null>(null);
  const trackingShift = useRef<string | null>(null);
  useEffect(() => { active.current = foreground; }, [foreground]);
  const apply = useCallback((data: AttendanceContext) => {
    const canTrack = data.open_shift && hasLocationConsent(data);
    if ((!canTrack && !state.current) || (trackingShift.current && (!canTrack || data.open_shift?.id !== trackingShift.current))) {
      trackingShift.current = null;
      void stopShiftTracking().catch(() => {});
      setLocationError(null);
    }
    const next = { data, anchor: performance.now() };
    state.current = next;
    setSnapshot(next);
    setTick(next.anchor);
  }, []);
  const refresh = useCallback(async () => {
    if (action.current) return;
    const request = ++sequence.current;
    try {
      const data = await getAttendance();
      if (alive.current && request === sequence.current && !action.current) { apply(data); setError(null); }
    } catch (error) {
      if (alive.current && request === sequence.current) setError(attendanceError(error));
    } finally { if (alive.current) setLoading(false); }
  }, [apply]);

  useEffect(() => {
    alive.current = true;
    // These refs are cancellation counters, not mounted element references.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { alive.current = false; sequence.current++; };
  }, []);
  useEffect(() => {
    if (!foreground) return;
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [foreground, refresh]);
  useEffect(() => {
    if (!foreground) return;
    const timer = setInterval(() => setTick(performance.now()), 1000);
    const poll = setInterval(() => void refresh(), LOCATION_INTERVAL_MS);
    return () => { clearInterval(timer); clearInterval(poll); };
  }, [foreground, refresh]);
  const employeeId = profile?.id;
  useEffect(() => {
    if (!supabase || !employeeId) return;
    const channel = supabase.channel(`employee-attendance-${employeeId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance', filter: `employee_id=eq.${employeeId}` }, (event) => {
        const shift = event.new as { id?: string; clock_out_at?: string | null };
        if (shift.id === trackingShift.current && shift.clock_out_at) {
          trackingShift.current = null;
          void stopShiftTracking().catch(() => {});
        }
        void refresh();
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${employeeId}` }, () => { void refresh(); })
      .subscribe();
    return () => { void supabase?.removeChannel(channel); };
  }, [employeeId, refresh]);

  const openId = snapshot?.data.open_shift?.id;
  const consent = hasLocationConsent(snapshot?.data);
  useEffect(() => {
    if (!foreground || !openId || !consent || trackingShift.current === openId) return;
    const shift = state.current?.data.open_shift;
    if (shift?.id !== openId) return;
    let disposed = false;
    void backgroundTrackingAllowed().then(async (allowed) => {
      if (disposed || state.current?.data.open_shift?.id !== openId) return;
      if (!allowed) { setNeedsBackground(true); setPermissionPrompt(true); return; }
      setNeedsBackground(false);
      trackingShift.current = openId;
      await startShiftTracking(shift, firstPoint.current?.shiftId === openId ? firstPoint.current.point : undefined, (message) => {
        if (alive.current && trackingShift.current === openId) setLocationError(message);
      }, (poor) => {
        if (alive.current && trackingShift.current === openId) setPoorAccuracy(poor);
      });
    }).catch(() => {
      if (alive.current && trackingShift.current === openId) {
        trackingShift.current = null;
        setLocationError('Location update paused. Reopen the app to try again.');
      }
    });
    return () => { disposed = true; };
  }, [foreground, openId, consent, refresh]);

  const run = useCallback(async (kind: 'consent' | 'in' | 'out', requestBackground = false) => {
    if (action.current || !alive.current || !active.current) return;
    action.current = true;
    sequence.current++;
    setBusy(kind); setError(null); setMessage(null); setClockLocationFailure(null);
    const shift = state.current?.data.open_shift;
    try {
      if (requestBackground) {
        setPermissionPrompt(false);
        if (!await requestBackgroundTracking()) {
          setLocationError('Allow background location and notifications in your phone settings and try again.');
          return;
        }
        setNeedsBackground(false);
        if (shift) {
          trackingShift.current = shift.id;
          await startShiftTracking(shift, undefined, setLocationError, setPoorAccuracy);
          return;
        }
      }
      if (kind === 'consent') {
        await acceptConsent();
        const data = await getAttendance();
        if (alive.current) apply(data);
      } else {
        if (kind === 'out' && !shift) return;
        // Web has no native tracking work to wait for before asking for GPS.
        if (Platform.OS !== 'web') {
          if (kind === 'in' && !await backgroundTrackingAllowed()) { setPermissionPrompt(true); return; }
          if (kind === 'out') await flushShiftTracking().catch(() => {});
        }
        if (!alive.current || !active.current) return;
        let coords: LocationSample;
        try {
          coords = await currentLocation(true, true);
        } catch (error) {
          if (alive.current) setClockLocationFailure({ kind, shiftId: shift?.id, message: attendanceError(error) });
          return;
        }
        if (!alive.current || !active.current) throw new Error('Return to the app and try again. Attendance was not changed.');
        setPoorAccuracy(!accurateLocation(coords));
        const data = kind === 'in' ? await clockIn(coords) : await clockOut(shift!.id, coords);
        firstPoint.current = kind === 'in' && data.open_shift ? { shiftId: data.open_shift.id, point: coords } : null;
        if (alive.current) { apply(data); setLocationError(null); setMessage(kind === 'in' ? 'You are clocked in.' : 'You are clocked out.'); }
      }
    } catch (error) {
      if (alive.current) setError(attendanceError(error));
      // A lost response or another device may have already changed this shift.
      try { const data = await getAttendance(); if (alive.current) apply(data); } catch { /* Keep the original actionable error. */ }
    } finally {
      action.current = false;
      if (alive.current) { setBusy(null); setLoading(false); }
    }
  }, [apply]);

  // Anchor to server time plus a monotonic counter; changing the phone clock has no effect.
  const now = snapshot ? Date.parse(snapshot.data.server_time) + Math.max(0, tick - snapshot.anchor) : 0;
  const dayEnd = snapshot ? Date.parse(snapshot.data.day_end) : Infinity;
  useEffect(() => {
    if (!foreground || now < dayEnd) return;
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [foreground, now, dayEnd, refresh]);
  const elapsed = snapshot?.data.open_shift ? Math.max(0, (now - Date.parse(snapshot.data.open_shift.clock_in_at)) / 1000) : 0;
  const total = snapshot ? Number(snapshot.data.total_today_seconds) + (openId ? Math.max(0, (Math.min(now, dayEnd) - Date.parse(snapshot.data.server_time)) / 1000) : 0) : 0;
  const canRetryLocation = clockLocationFailure && clockLocationFailure.shiftId === openId &&
    (clockLocationFailure.kind === 'out' || consent);
  const retryLocation = canRetryLocation ? () => {
    const data = state.current?.data;
    if (data?.open_shift?.id === clockLocationFailure.shiftId &&
        (clockLocationFailure.kind === 'out' || hasLocationConsent(data))) {
      void run(clockLocationFailure.kind);
    }
  } : undefined;
  return { data: snapshot?.data, consent, loading, busy, error, locationError, poorAccuracy, message, elapsed, total, refresh, run,
    clockLocationError: canRetryLocation ? clockLocationFailure.message : null, retryLocation,
    permissionPrompt, needsBackground, showPermissionPrompt: () => setPermissionPrompt(true),
    dismissPermissionPrompt: () => setPermissionPrompt(false) };
}
