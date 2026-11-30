import type { Attendance } from './database';

export type AttendanceContext = {
  server_time: string;
  day_start: string;
  day_end: string;
  full_name: string | null;
  location_consent_at: string | null;
  location_consent_version: number;
  open_shift: Attendance | null;
  first_clock_in_today: string | null;
  total_today_seconds: number;
};

export type EmployeePresence = {
  id: string;
  attendance_id: string | null;
  full_name: string | null;
  clock_in_at: string | null;
  lat: number | null;
  lng: number | null;
  location_updated_at: string | null;
  has_worked_today: boolean;
};
export type OwnerAttendanceContext = { server_time: string; employees: EmployeePresence[] };
export type Coordinates = { lat: number; lng: number };
export type LocationSample = Coordinates & { accuracy_m: number | null; captured_at: string };
export type LocationDevice = 'unknown' | 'browser' | 'android' | 'iphone' | 'ipad';
export type LocationPoint = LocationSample & {
  id: string; employee_id: string; attendance_id: string;
  recorded_at: string; source: 'native' | 'web'; gap_before: boolean; address?: string | null;
  point_kind?: 'legacy' | 'sample' | 'clock_in' | 'clock_out';
  device_type?: LocationDevice;
  low_accuracy?: boolean;
  heartbeat?: boolean;
  accepted?: boolean;
};
export type NewLocationPoint = LocationSample & Pick<LocationPoint, 'id' | 'employee_id' | 'attendance_id' | 'source' | 'gap_before' | 'device_type'> & {
  confirmation?: LocationSample;
};
export type RouteQuality = {
  distance_meters: number; low_accuracy_count: number; point_count: number;
  average_accuracy_m: number | null; device_types: LocationDevice[];
};
export type ShiftRoute = { shift: Attendance; employeeName: string | null; points: LocationPoint[]; quality: RouteQuality; loadedAt: number };
