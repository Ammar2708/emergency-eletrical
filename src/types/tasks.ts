export type TaskStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled';
export type PhotoType = 'before' | 'after';
export type Task = {
  id: string; title: string; description: string | null; assigned_to: string | null; created_by: string | null;
  dest_lat: number | null; dest_lng: number | null; dest_address: string | null; status: TaskStatus;
  created_at: string; assigned_at: string | null; started_at: string | null; completed_at: string | null; cancelled_at: string | null;
};
export type PhotoCaptureContext = { capture_id: string; captured_at: string; storage_path: string; employee_name: string };
export type PhotoCaptureMetadata = PhotoCaptureContext & {
  capture_lat: number | null;
  capture_lng: number | null;
  offline?: { clockId: string; elapsedMs: number };
};
export type PhotoSettings = {
  max_before: number; max_after: number; max_bytes: number; mime_types: string[];
  clock_id: string | null; server_at: string | null; employee_name: string | null;
};
export type TaskPhoto = {
  id: string; task_id: string; type: PhotoType; storage_path: string; uploaded_at: string;
  captured_at?: string | null; capture_lat?: number | null; capture_lng?: number | null;
  source?: 'camera'; capture_id?: string | null; location_missing?: boolean;
  position: number; deleted_at: string | null; deleted_by: string | null; deleted_by_name: string | null;
  capture_time_estimated: boolean;
};
export type TaskRecord = Task & { assignee: { id: string; full_name: string | null; active: boolean } | null };
export type TaskDetails = { task: TaskRecord; photos: TaskPhoto[] };
export type TaskInput = Pick<Task, 'title' | 'description' | 'assigned_to' | 'dest_lat' | 'dest_lng' | 'dest_address'>;
export type Assignee = { id: string; full_name: string | null; active: boolean };
