import type { AttendanceContext, LocationPoint, NewLocationPoint, OwnerAttendanceContext } from './attendance';
import type { Task, TaskPhoto, PhotoCaptureContext } from './tasks';
import type { CompanySettings, MyHoursReport, OwnerReports } from './reports';

export type Role = 'owner' | 'employee';

export type Profile = {
  id: string;
  role: Role;
  active:boolean;
  must_change_password:boolean;
};

export type EmployeeProfile = Profile & {
  full_name: string | null;
  phone: string | null;
  email: string | null;
  active: boolean;
  created_at: string;
  location_consent_at: string | null;
};

export type Attendance = {
  id: string; employee_id: string; clock_in_at: string; clock_in_lat: number; clock_in_lng: number;
  clock_out_at: string | null; clock_out_lat: number | null; clock_out_lng: number | null;
};

export type EmployeeDevice = {
  id: string; device_name: string | null; platform: string | null;
  last_seen_minutes: number; status: 'active' | 'stale' | 'signed_out';
};

type DeviceRow = Pick<EmployeeDevice, 'id' | 'device_name' | 'platform'> & {
  employee_id: string; device_id: string; last_seen: string; active: boolean;
};
export type EmployeeDevicePresence = { employee_id: string; active_device_count: number; devices: EmployeeDevice[] };

// Replace with Supabase-generated types as the database grows.
export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: EmployeeProfile & { location_consent_version: number };
        Insert: Pick<Profile,'id'|'role'> & Partial<Omit<EmployeeProfile,'id'|'role'>>;
        Update: Partial<EmployeeProfile>;
        Relationships: [];
      };
      attendance: {
        Row: Attendance;
        Insert: Pick<Attendance, 'employee_id' | 'clock_in_lat' | 'clock_in_lng'> & Partial<Attendance>;
        Update: Partial<Attendance>;
        Relationships: [{ foreignKeyName: 'attendance_employee_id_fkey'; columns: ['employee_id']; isOneToOne: false; referencedRelation: 'profiles'; referencedColumns: ['id'] }];
      };
      devices: {
        Row: DeviceRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      employee_locations: {
        Row: { employee_id: string; lat: number; lng: number; updated_at: string };
        Insert: { employee_id: string; lat: number; lng: number; updated_at?: string };
        Update: { lat?: number; lng?: number };
        Relationships: [];
      };
      employee_location_points: {
        Row: LocationPoint;
        Insert: NewLocationPoint;
        Update: never;
        Relationships: [];
      };
      tasks: {
        Row: Task;
        Insert: Pick<Task, 'title' | 'assigned_to'> & Partial<Task>;
        Update: Partial<Task>;
        Relationships: [
          { foreignKeyName: 'tasks_assigned_to_fkey'; columns: ['assigned_to']; isOneToOne: false; referencedRelation: 'profiles'; referencedColumns: ['id'] },
          { foreignKeyName: 'tasks_created_by_fkey'; columns: ['created_by']; isOneToOne: false; referencedRelation: 'profiles'; referencedColumns: ['id'] },
        ];
      };
      task_photos: {
        Row: TaskPhoto;
        Insert: never;
        Update: never;
        Relationships: [{ foreignKeyName: 'task_photos_task_id_fkey'; columns: ['task_id']; isOneToOne: false; referencedRelation: 'tasks'; referencedColumns: ['id'] }];
      };
      company_settings: {
        Row: CompanySettings;
        Insert: never;
        Update: Partial<Pick<CompanySettings, 'expected_start_time' | 'grace_minutes'>>;
        Relationships: [{ foreignKeyName: 'company_settings_updated_by_fkey'; columns: ['updated_by']; isOneToOne: false; referencedRelation: 'profiles'; referencedColumns: ['id'] }];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      app_session_valid:{Args:Record<string,never>;Returns:boolean};
      register_device: { Args: { p_device_id: string; p_device_name: string; p_platform: string }; Returns: undefined };
      sign_out_current_device: { Args: Record<string, never>; Returns: undefined };
      owner_employee_devices: { Args: { p_employee_ids: string[]; p_include_devices: boolean }; Returns: EmployeeDevicePresence[] };
      attendance_context: { Args: Record<string, never>; Returns: AttendanceContext };
      owner_attendance_context: { Args: Record<string, never>; Returns: OwnerAttendanceContext };
      accept_location_consent: { Args: Record<string, never>; Returns: string };
      clock_in: { Args: ClockLocation; Returns: AttendanceContext };
      clock_out: { Args: ClockLocation & { p_attendance_id: string }; Returns: AttendanceContext };
      shift_location_quality: { Args: { p_attendance_id: string }; Returns: import('./attendance').RouteQuality & { points: LocationPoint[]; server_time: string } };
      task_photo_settings: { Args: { p_task_id: string }; Returns: import('./tasks').PhotoSettings };
      issue_task_photo_capture: { Args: { p_task_id: string; p_type: string; p_mime_type?: string; p_capture_id?: string; p_clock_id?: string; p_elapsed_ms?: number }; Returns: PhotoCaptureContext };
      renew_task_photo_capture: { Args: { p_capture_id: string }; Returns: Pick<PhotoCaptureContext, 'capture_id' | 'storage_path' | 'captured_at'> };
      register_task_photo: { Args: { p_task_id: string; p_type: string; p_storage_path: string; p_capture_id: string; p_capture_lat: number | null; p_capture_lng: number | null }; Returns: TaskPhoto[] };
      remove_task_photo: { Args: { p_task_id: string; p_photo_id: string }; Returns: undefined };
      cancel_task_photo_capture: { Args: { p_capture_id: string }; Returns: undefined };
      owner_reports: { Args: { p_start_date: string; p_end_date: string; p_employee_id?: string | null }; Returns: OwnerReports };
      my_hours_report: { Args: { p_start_date: string; p_end_date: string }; Returns: MyHoursReport };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

type ClockLocation = { p_lat: number; p_lng: number; p_accuracy_m: number | null; p_captured_at: string; p_source: 'native' | 'web';
  p_device_type?: import('./attendance').LocationDevice };
