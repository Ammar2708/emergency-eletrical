import { createUploadTask, FileSystemSessionType, FileSystemUploadType } from 'expo-file-system/legacy';
import { PhotoError, PhotoTransferError, PHOTO_UPLOAD_TIMEOUT, photoDeadline } from '@/lib/photoStatus';

export type PhotoUploadRequest = {
  endpoint: string;
  url: string;
  headers: Record<string, string>;
  source: ArrayBuffer | string;
  onProgress: (percent: number) => void;
  signal: AbortSignal;
};

export async function sendPhoto({ url, headers, source, onProgress, signal }: PhotoUploadRequest) {
  if (typeof source !== 'string' || !source.startsWith('file://')) {
    throw new PhotoError('Uploading', 'QUEUE_FILE', 'The queued photo file is missing. Retake it.');
  }

  return photoDeadline(async (requestSignal) => {
    const task = createUploadTask(url, source, {
      httpMethod: 'POST', uploadType: FileSystemUploadType.BINARY_CONTENT,
      sessionType: FileSystemSessionType.FOREGROUND, headers,
    }, ({ totalBytesSent, totalBytesExpectedToSend }) => {
      if (!requestSignal.aborted && totalBytesExpectedToSend > 0) {
        onProgress(Math.round(100 * totalBytesSent / totalBytesExpectedToSend));
      }
    });
    const cancel = () => { void task.cancelAsync().catch(() => {}); };
    requestSignal.addEventListener('abort', cancel, { once: true });
    try {
      const response = await task.uploadAsync();
      if (!response) throw new Error('No upload response');
      return response;
    } catch {
      if (!requestSignal.aborted) cancel();
      throw new PhotoTransferError('Uploading', 'UPLOAD_NETWORK', 'Could not reach the photo service. Check your connection and try again.');
    } finally {
      requestSignal.removeEventListener('abort', cancel);
    }
  }, PHOTO_UPLOAD_TIMEOUT, new PhotoTransferError('Uploading', 'UPLOAD_TIMEOUT', 'Photo upload timed out. Tap Retry upload.'), signal);
}
