export async function reportPhotoThumbnail(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('Thumbnail unavailable.');
  const bitmap = await createImageBitmap(await response.blob());
  try {
    const scale = Math.min(1, 128 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Thumbnail unavailable.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.55);
  } finally { bitmap.close(); }
}

export function reportTaskPhotoLink(taskId: string) {
  return `${window.location.origin}/tasks/${encodeURIComponent(taskId)}`;
}

