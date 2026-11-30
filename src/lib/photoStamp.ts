import { COMPANY_NAME, COMPANY_TIME_ZONE } from '@/config/company';
import { dubaiClock24 } from '@/lib/dubaiTime';
import { PHOTO_LONG_SIDE } from '@/lib/taskForms';
import type { PhotoCaptureMetadata } from '@/types/tasks';

export function photoDimensions(width: number, height: number) {
  const scale = Math.min(1, PHOTO_LONG_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function photoCaptureTime(capturedAt: string): string {
  // Online timestamps come from the server. Offline timestamps use a server clock reference.
  const time = dubaiClock24(capturedAt, { date: true, seconds: true });
  return `${time} (${COMPANY_TIME_ZONE})`;
}
export function photoStampLines(capture: PhotoCaptureMetadata): string[] {
  return [COMPANY_NAME, capture.employee_name, photoCaptureTime(capture.captured_at) + (capture.offline ? ' (estimated)' : ''),
    capture.capture_lat === null || capture.capture_lng === null ? 'location unavailable' : `GPS ${capture.capture_lat.toFixed(6)}, ${capture.capture_lng.toFixed(6)}`];
}
