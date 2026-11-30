import { SafeError } from '@/lib/SafeError';

export type PhotoStep = 'Camera permission' | 'Camera started' | 'Photo captured' | 'Capture ticket' | 'Uploading' | 'Saved' | 'Processing' | 'Registering';

export type PhotoFailureRecord = { step: PhotoStep; code: string; message: string; httpStatus?: number; time: string };

const SCHEMA_CODES = new Set(['PGRST202', 'PGRST203', 'PGRST204', 'PGRST205', '42883', '42703', '42P01', 'NOT_FOUND']);
const UPLOAD_CODES = new Set(['unauthorized', 'invalid_capture', 'capture_denied', 'capture_unavailable', 'configuration_error',
  'photo_limit_reached', 'photo_too_large', 'missing_photo', 'invalid_photo_type', 'photo_storage_failed', 'photo_upload_failed', 'origin_not_allowed',
  'ORIGIN_NOT_ALLOWED', 'UNAUTHORIZED', 'TOO_LARGE', 'UNSUPPORTED_TYPE', 'TICKET_INVALID', 'TICKET_EXPIRED', 'LIMIT_REACHED']);
const DATABASE_CODES = new Set(['42501', '22023', '23505', '23514', 'PT409', 'PT410', 'PGRST116', 'PGRST301', 'PGRST303']);
export const PHOTO_UPDATE_MESSAGE = 'The server is not updated for photos yet. Ask the administrator to apply the latest database update.';
export const PHOTO_UPLOAD_TIMEOUT = 60_000;

export class PhotoError extends SafeError {
  constructor(public step: PhotoStep, public code: string, message: string, public httpStatus?: number,
    public time = new Date().toISOString()) { super(message); }
}

export function photoFailureRecord({ step, code, message, httpStatus, time }: PhotoError): PhotoFailureRecord {
  return { step, code, message, httpStatus, time };
}

export class PhotoTransferError extends PhotoError {}

export function photoFailureStep(step: PhotoStep) {
  switch (step) {
    case 'Camera permission': case 'Camera started': case 'Photo captured': return 'Capture';
    case 'Capture ticket': return 'Ticket';
    case 'Saved': case 'Processing': return 'Saving';
    default: return step;
  }
}

export function photoErrorText(error: PhotoFailureRecord) {
  const status = error.httpStatus ? `, HTTP ${error.httpStatus}` : '';
  return `${photoFailureStep(error.step)}: ${error.message} (${error.code}${status})`;
}

export function photoServerError(step: PhotoStep, error: unknown, status: number | undefined, fallback: string) {
  const raw = error && typeof error === 'object' && 'code' in error ? error.code : null;
  const known = typeof raw === 'string' && (SCHEMA_CODES.has(raw) || UPLOAD_CODES.has(raw) || DATABASE_CODES.has(raw));
  const code = known ? raw : status ? `HTTP_${status}` : 'NETWORK_ERROR';
  return new PhotoError(step, code, status === 404 || SCHEMA_CODES.has(code) ? PHOTO_UPDATE_MESSAGE : fallback, status || undefined);
}

export function logPhotoStatus(step: PhotoStep, status: 'working' | 'done' | 'failed', code?: string) {
  if (__DEV__) console.info('task_photo', { step, status, ...(code ? { code } : {}) });
}

// Some browser APIs and fetch mocks cannot be cancelled. Race the deadline and
// pass a signal so the caller can cancel the underlying operation or clean up late results.
export async function photoDeadline<T>(
  operation: (signal: AbortSignal) => PromiseLike<T>,
  timeout: number,
  failure: PhotoError,
  parent?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const cancelled = new PhotoError(failure.step, 'CANCELLED', 'The photo step was cancelled.');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel = () => {};
  try {
    if (parent?.aborted) throw cancelled;
    const stopped = new Promise<never>((_, reject) => {
      cancel = () => { reject(cancelled); controller.abort(); };
      parent?.addEventListener('abort', cancel, { once: true });
      timer = setTimeout(() => { reject(failure); controller.abort(); }, timeout);
    });
    return await Promise.race([Promise.resolve().then(() => {
      if (controller.signal.aborted) throw cancelled;
      return operation(controller.signal);
    }), stopped]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
  }
}

export function photoRequest<T>(step: PhotoStep, operation: (signal: AbortSignal) => PromiseLike<T>, signal?: AbortSignal) {
  return photoDeadline(operation, 15_000, new PhotoError(step, 'SERVER_TIMEOUT', 'The server took too long to respond. Try again.'), signal);
}
