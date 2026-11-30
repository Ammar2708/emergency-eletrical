import { PhotoError, PhotoTransferError, PHOTO_UPLOAD_TIMEOUT, photoDeadline, photoServerError } from '@/lib/photoStatus';
import type { PhotoUploadRequest } from './photoTransport';

export async function sendPhoto({ endpoint, url, headers, source, onProgress, signal }: PhotoUploadRequest) {
  if (typeof source === 'string') throw new PhotoError('Uploading', 'QUEUE_BYTES', 'The queued photo could not be read. Retake it.');
  const networkError = new PhotoTransferError('Uploading', 'UPLOAD_NETWORK',
    'Could not reach the photo service. Check your connection. If using localhost, ask the administrator to allow this exact site origin.');

  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const cleanup = () => signal.removeEventListener('abort', abort);
    xhr.open('POST', url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.timeout = PHOTO_UPLOAD_TIMEOUT;
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.round(event.loaded / event.total * 100));
    });
    xhr.onload = () => { cleanup(); resolve({ status: xhr.status, body: xhr.responseText }); };
    xhr.onerror = () => {
      cleanup();
      // A failed preflight has status zero. An anonymous probe can identify a missing function.
      void photoDeadline((probeSignal) => fetch(endpoint, { credentials: 'omit', signal: probeSignal }),
        4_000, networkError, signal).then((probe) => {
        reject(probe.status === 404 ? photoServerError('Uploading', { code: 'NOT_FOUND' }, 404, '') : networkError);
      }, () => reject(networkError));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new PhotoTransferError('Uploading', 'UPLOAD_TIMEOUT', 'Photo upload timed out. Tap Retry upload.'));
    };
    xhr.onabort = () => { cleanup(); reject(new PhotoError('Uploading', 'CANCELLED', 'Upload cancelled.')); };
    signal.addEventListener('abort', abort, { once: true });
    try { xhr.send(source); }
    catch { cleanup(); reject(networkError); }
  });
}
