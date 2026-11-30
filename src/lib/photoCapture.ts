import { randomUUID } from 'expo-crypto';
import { currentLocation } from '@/lib/location';
import { PhotoError, photoRequest, photoServerError } from '@/lib/photoStatus';
import { taskClient, taskError } from '@/lib/tasks';
import type { PhotoCaptureContext, PhotoCaptureMetadata, PhotoSettings, PhotoType } from '@/types/tasks';

export type PreparedPhoto = { uri: string; source: ArrayBuffer | string; width: number; height: number; capture: PhotoCaptureMetadata };
export type CaptureSettings = PhotoSettings & { syncedAt: number };

export function offlinePhotoCapture(taskId: string, type: PhotoType, employeeId: string, settings: CaptureSettings, id = randomUUID()): PhotoCaptureMetadata | null {
  const elapsedMs = Math.max(0, Math.floor(performance.now() - settings.syncedAt));
  const { clock_id, server_at, employee_name } = settings;
  if (!clock_id || !server_at || !employee_name || elapsedMs >= 7 * 86400000 || !Number.isFinite(Date.parse(server_at))) return null;
  return { capture_id: id, captured_at: new Date(Date.parse(server_at) + elapsedMs).toISOString(),
    storage_path: `${employeeId}/${taskId}/${type}-${id}.jpg`, employee_name, offline: { clockId: clock_id, elapsedMs },
    capture_lat: null, capture_lng: null };
}

export async function photoCapturePosition() {
  const point = await currentLocation(true).catch(() => null);
  const valid = point && Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 && Number.isFinite(point.lng) && Math.abs(point.lng) <= 180;
  return { capture_lat: valid ? point.lat : null, capture_lng: valid ? point.lng : null };
}

export async function photoCaptureMetadata(taskId: string, type: PhotoType, employeeId: string, settings: CaptureSettings, signal: AbortSignal,
  offlineCapture = offlinePhotoCapture(taskId, type, employeeId, settings), position = photoCapturePosition(),
  onTicket?: (ticket: PhotoCaptureMetadata) => Promise<void>): Promise<PhotoCaptureMetadata> {
  const result = await photoRequest('Capture ticket', (requestSignal) => taskClient().rpc('issue_task_photo_capture', {
    p_task_id: taskId, p_type: type, p_mime_type: 'image/jpeg',
  }).abortSignal(requestSignal), signal).catch((error: unknown) => {
    if (offlineCapture && error instanceof PhotoError && error.code === 'SERVER_TIMEOUT') {
      return { data: null, error: null, status: 0 };
    }
    throw error;
  });
  let capture: PhotoCaptureContext | null = result.data;
  let offline: PhotoCaptureMetadata['offline'];
  if (!capture && !result.status && offlineCapture?.offline) {
    capture = offlineCapture;
    offline = offlineCapture.offline;
  }
  if (!capture) {
    const message = result.error?.code === '42501' || result.error?.code === 'PT409'
      ? taskError(result.error)
      : 'Could not confirm the capture time. Refresh the task, then take the photo again.';
    throw photoServerError('Capture ticket', result.error, result.status, message);
  }
  if (!capture.capture_id || !capture.employee_name || !Number.isFinite(Date.parse(capture.captured_at))) {
    throw new PhotoError('Capture ticket', 'TICKET_INVALID', 'The server capture details are invalid. Retake the photo.');
  }
  if (capture.storage_path !== `${employeeId}/${taskId}/${type}-${capture.capture_id}.jpg`) {
    throw new PhotoError('Capture ticket', 'CAPTURE_PATH', 'The capture folder could not be verified. Retake the photo.');
  }
  const ticket = { ...capture, offline, capture_lat: null, capture_lng: null };
  await onTicket?.(ticket);
  const point = await position;
  if (signal.aborted) throw new PhotoError('Capture ticket', 'CANCELLED', 'Capture cancelled.');
  return { ...ticket, ...point };
}

