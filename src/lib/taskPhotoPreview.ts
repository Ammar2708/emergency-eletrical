import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { PhotoError, photoDeadline } from '@/lib/photoStatus';

export async function loadTaskPhotoPreview(url: string, signal: AbortSignal) {
  const cache = new File(Paths.cache, `task-photo-preview-${randomUUID()}.jpg`);
  const dispose = () => {
    try { if (cache.exists) cache.delete(); } catch { /* The OS can clear app cache. */ }
  };
  const failure = new PhotoError('Saved', 'PREVIEW_DOWNLOAD', 'The photo was saved. The preview could not be downloaded.');
  try {
    await photoDeadline(async (downloadSignal) => {
      await File.downloadFileAsync(url, cache, { signal: downloadSignal });
      if (downloadSignal.aborted) dispose();
    }, 15_000, failure, signal);
    if (!cache.size) throw failure;
    return { uri: cache.uri, dispose };
  } catch {
    dispose();
    throw failure;
  }
}
