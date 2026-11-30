import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { SafeError } from '@/lib/SafeError';
import { PhotoError, PhotoTransferError, PHOTO_UPDATE_MESSAGE, photoRequest, photoServerError } from '@/lib/photoStatus';
import { sendPhoto } from '@/lib/photoTransport';
import { taskClient, taskError } from '@/lib/tasks';
import type { PhotoCaptureMetadata, PhotoType } from '@/types/tasks';

export const PHOTO_LINK_SECONDS = 60 * 60;

export async function signedPhotoUrls(paths: string[]) {
  const bucket = taskClient().storage.from('task-photos');
  const { data, error } = await photoRequest('Saved', () => bucket.createSignedUrls(paths, PHOTO_LINK_SECONDS));
  const links = new Map(data?.map((entry) => [entry.path, entry.signedUrl]));
  if (error) throw photoServerError('Saved', error, 'status' in error ? Number(error.status) || undefined : undefined, 'The photo preview could not be opened.');
  if (paths.some((path) => !links.get(path))) throw new PhotoError('Saved', 'PREVIEW_URL', 'The photo preview could not be opened.');
  return paths.map((path) => links.get(path)!);
}

export async function signedPhotoUrl(path: string) {
  return (await signedPhotoUrls([path]))[0];
}

export async function getPhotoSettings(taskId: string, signal: AbortSignal) {
  const { data, error, status } = await photoRequest('Capture ticket', (requestSignal) =>
    taskClient().rpc('task_photo_settings', { p_task_id: taskId }).abortSignal(requestSignal), signal);
  if (error) throw photoServerError('Capture ticket', error, status, 'Photo settings could not be loaded. Refresh the task to try again.');
  if (!data) throw new PhotoError('Capture ticket', 'PHOTO_SETTINGS', 'The server returned no photo settings. Refresh the task to try again.');
  if (![data.max_before, data.max_after, data.max_bytes].every((value) => Number.isInteger(value) && value > 0) ||
    !Array.isArray(data.mime_types) || !data.mime_types.includes('image/jpeg')) {
    throw new PhotoError('Capture ticket', 'PHOTO_LIMITS', 'Photo limits are invalid. Ask the administrator to check the photo settings.');
  }
  return { ...data, syncedAt: performance.now() };
}

export async function issueOfflineCapture(taskId: string, type: PhotoType, capture: PhotoCaptureMetadata, signal: AbortSignal) {
  if (!capture.offline) return capture;
  const { clockId, elapsedMs } = capture.offline;
  const { data, error, status } = await photoRequest('Capture ticket', (requestSignal) =>
    taskClient().rpc('issue_task_photo_capture', {
      p_task_id: taskId, p_type: type, p_mime_type: 'image/jpeg', p_capture_id: capture.capture_id,
      p_clock_id: clockId, p_elapsed_ms: elapsedMs,
    }).abortSignal(requestSignal), signal);
  // An offline ticket may already have been issued by a previous attempt.
  // Its clock can expire independently of the existing server capture.
  if (error?.code === 'PT410') return renewPhotoCapture(capture, signal);
  if (error || !data) throw queueServerError('Capture ticket', error, status, taskError(error));
  if (data.storage_path !== capture.storage_path || Date.parse(data.captured_at) !== Date.parse(capture.captured_at)) {
    throw new PhotoError('Capture ticket', 'TICKET_INVALID', 'The offline capture time could not be confirmed. Retake the photo.');
  }
  return capture;
}

export async function renewPhotoCapture(capture: PhotoCaptureMetadata, signal: AbortSignal) {
  const { data, error, status } = await photoRequest('Capture ticket', (requestSignal) =>
    taskClient().rpc('renew_task_photo_capture', { p_capture_id: capture.capture_id }).abortSignal(requestSignal), signal);
  if (error?.code === 'PT410' || error?.code === 'PT404') {
    throw new PhotoError('Capture ticket', 'TICKET_EXPIRED', 'This capture can no longer be renewed. Your photo remains queued.', status);
  }
  if (error?.code === 'PT409') throw new PhotoError('Capture ticket', 'LIMIT_REACHED', taskError(error), status);
  if (error || !data) throw queueServerError('Capture ticket', error, status, 'Could not renew the capture ticket. Tap Retry upload.');
  if (data.capture_id !== capture.capture_id || data.storage_path !== capture.storage_path ||
      Date.parse(data.captured_at) !== Date.parse(capture.captured_at)) {
    throw new PhotoError('Capture ticket', 'TICKET_INVALID', 'The original capture could not be verified. Retake the photo.');
  }
  return capture;
}

export async function findSavedCapture(taskId: string, captureId: string, signal: AbortSignal) {
  const { data, error, status } = await photoRequest('Saved', (requestSignal) =>
    taskClient().from('task_photos').select('*').eq('task_id', taskId)
      .eq('capture_id', captureId).abortSignal(requestSignal).maybeSingle(), signal);
  if (error) throw queueServerError('Saved', error, status, 'Could not check whether the photo was already saved. Tap Retry upload.');
  return data;
}

export async function uploadTaskPhoto(captureId: string, source: ArrayBuffer | string, onProgress: (percent: number) => void, signal: AbortSignal) {
  const { data: { session }, error } = await photoRequest('Uploading', () => taskClient().auth.getSession(), signal);
  if (isAuthRetryableFetchError(error)) {
    throw new PhotoTransferError('Uploading', 'UPLOAD_SESSION_NETWORK', 'Could not check your sign-in. Check your connection and try again.', error.status);
  }
  if (error || !session) throw new PhotoError('Uploading', 'UNAUTHORIZED', 'Sign in again before uploading.');
  if (signal.aborted) throw new PhotoError('Uploading', 'CANCELLED', 'Upload cancelled.');
  const base = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, '');
  const anon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!base || !anon) throw new PhotoError('Uploading', 'UPLOAD_CONFIG', 'Photo storage is not configured.');
  const endpoint = `${base}/functions/v1/upload-task-photo`;
  const { status, body } = await sendPhoto({
    endpoint, url: `${endpoint}?capture_id=${encodeURIComponent(captureId)}`, source, onProgress, signal,
    headers: { Authorization: `Bearer ${session.access_token}`, apikey: anon, 'Content-Type': 'image/jpeg' },
  });
  let detail: unknown;
  try {
    const payload = JSON.parse(body);
    if (status >= 200 && status < 300 && payload?.uploaded === true) { onProgress(100); return; }
    detail = payload?.error ?? payload;
  } catch { /* Some gateway errors are not JSON. */ }
  if (status >= 200 && status < 300) {
    throw new PhotoTransferError('Uploading', 'UPLOAD_RESPONSE', 'The photo service did not confirm the upload. Tap Retry upload.', status);
  }
  throw queueServerError('Uploading', detail, status, uploadErrorMessage(status, detail));
}

function uploadErrorMessage(status: number, error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  switch (code) {
    case 'configuration_error': return 'The photo service is not configured. Ask the administrator to check the upload function.';
    case 'photo_storage_failed': return 'The photo service could not store the image. Tap Retry upload.';
    case 'capture_unavailable': return 'The photo service could not verify the capture. Tap Retry upload.';
    case 'origin_not_allowed': case 'ORIGIN_NOT_ALLOWED': return 'This web address is not allowed to upload photos. Ask the administrator to allow this site.';
    case 'TICKET_INVALID': return 'This capture ticket cannot be used. Check the task status and assignment.';
    case 'TICKET_EXPIRED': return 'This capture ticket has expired.';
  }
  switch (status) {
    case 401: return 'Sign in again before uploading.';
    case 403: return 'This capture can no longer be uploaded. Check the task status and assignment.';
    case 409: return 'This photo set is full. Remove a photo before retrying.';
    case 413: return 'The photo exceeds the allowed file size.';
    case 415: return 'The photo is invalid. Retake it with the camera.';
    default: return 'Photo upload failed. Tap Retry upload to try again.';
  }
}

export async function registerTaskPhoto(taskId: string, type: PhotoType, capture: PhotoCaptureMetadata, signal: AbortSignal) {
  const { data, error, status } = await photoRequest('Registering', (requestSignal) =>
    taskClient().rpc('register_task_photo', {
      p_task_id: taskId, p_type: type, p_storage_path: capture.storage_path,
      p_capture_id: capture.capture_id, p_capture_lat: capture.capture_lat, p_capture_lng: capture.capture_lng,
    }).abortSignal(requestSignal).single(), signal);
  if (error) {
    if (error.code === 'PT410') throw new PhotoError('Registering', 'TICKET_EXPIRED', 'This capture ticket has expired.', status);
    const message = ['42501', 'PT409'].includes(error.code) ? taskError(error)
      : 'The photo record could not be saved. Tap Retry upload.';
    throw queueServerError('Registering', error, status, message);
  }
  if (data?.capture_id !== capture.capture_id || data.task_id !== taskId || data.storage_path !== capture.storage_path) {
    throw new PhotoError('Registering', 'PHOTO_RECORD', 'The server returned an unexpected photo record. Tap Retry upload.');
  }
  return data;
}

function queueServerError(step: 'Capture ticket' | 'Uploading' | 'Saved' | 'Registering', error: unknown, status: number, message: string) {
  const failure = photoServerError(step, error, status, message);
  return (!status || status === 408 || status === 429 || status >= 500) && failure.code !== 'configuration_error' && failure.message !== PHOTO_UPDATE_MESSAGE
    ? new PhotoTransferError(step, failure.code, message, failure.httpStatus) : failure;
}

export async function removeTaskPhoto(taskId: string, photoId: string) {
  const { error } = await taskClient().rpc('remove_task_photo', { p_task_id: taskId, p_photo_id: photoId });
  if (error) throw new SafeError(taskError(error));
}

export async function cancelPhotoCapture(captureId: string) {
  const { error } = await taskClient().rpc('cancel_task_photo_capture', { p_capture_id: captureId });
  if (error) throw new SafeError(taskError(error));
}

