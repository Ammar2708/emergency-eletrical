import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { createURL } from 'expo-linking';
import { Image } from 'react-native';

export async function reportPhotoThumbnail(url: string, signal: AbortSignal) {
  const temp = new Directory(Paths.cache, 'report-photo-' + randomUUID());
  temp.create();
  let output: File | null = null;
  try {
    const local = await File.downloadFileAsync(url, temp);
    signal.throwIfAborted();
    const { width, height } = await Image.getSize(local.uri);
    const context = ImageManipulator.manipulate(local.uri);
    try {
      if (Math.max(width, height) > 128) context.resize(width >= height ? { width: 128 } : { height: 128 });
      const image = await context.renderAsync();
      try {
        const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.55, base64: true });
        output = new File(result.uri);
        if (!result.base64) throw new Error('Thumbnail unavailable.');
        return 'data:image/jpeg;base64,' + result.base64;
      } finally { image.release(); }
    } finally { context.release(); }
  } finally {
    if (output?.exists) output.delete();
    if (temp.exists) temp.delete();
  }
}

export function reportTaskPhotoLink(taskId: string) {
  return createURL(`tasks/${encodeURIComponent(taskId)}`);
}

