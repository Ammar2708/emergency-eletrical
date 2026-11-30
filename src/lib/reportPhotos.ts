import { reportPhotoThumbnail, reportTaskPhotoLink } from '@/lib/reportPhotoThumbnail';
import { signedPhotoUrls } from '@/lib/taskPhotos';
import type { CompletedReportTask } from '@/types/reports';

export type ReportPhotoRow = { link: string; thumbnails: string[] };

export async function prepareReportPhotos(tasks: CompletedReportTask[], signal: AbortSignal) {
  // Keep large date-range exports small. Counts and links are included for every task.
  const rows = new Map<string, ReportPhotoRow>();
  let remainingBytes = 384 * 1024;
  let remainingThumbnails = 48;
  for (const task of tasks) {
    signal.throwIfAborted();
    const row: ReportPhotoRow = { link: reportTaskPhotoLink(task.id), thumbnails: [] };
    rows.set(task.id, row);
    const paths = (task.photo_paths ?? []).slice(0, Math.min(4, remainingThumbnails));
    if (!paths.length || remainingBytes <= 0) continue;
    remainingThumbnails -= paths.length;
    try {
      const urls = await signedPhotoUrls(paths);
      const results = await Promise.allSettled(urls.map((url) => reportPhotoThumbnail(url, signal)));
      for (const result of results) {
        if (result.status === 'fulfilled' && result.value.length <= remainingBytes) {
          row.thumbnails.push(result.value);
          remainingBytes -= result.value.length;
        }
      }
    } catch { /* Keep the task link and counts available when images cannot be fetched. */ }
  }
  signal.throwIfAborted();
  return rows;
}

