import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { PixelRatio, Platform, type View } from 'react-native';
import type { ComponentRef } from 'react';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import { photoDimensions } from '@/lib/photoStamp';
import { PhotoError } from '@/lib/photoStatus';

export function deleteCameraFile(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch { /* Temporary cache cleanup is best effort. */ }
}

export async function prepareNativePhoto(uri: string, width: number, height: number, maxBytes: number) {
  const limit = Math.min(maxBytes, 2_500_000 - 1);
  const size = photoDimensions(width, height);
  for (const [scale, qualities] of [[1, [0.8, 0.65, 0.5]], [0.75, [0.65]], [0.5, [0.5]]] as const) {
    const context = ImageManipulator.manipulate(uri);
    try {
      context.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) });
      const image = await context.renderAsync();
      try {
        for (const compress of qualities) {
          const photo = await image.saveAsync({ format: SaveFormat.JPEG, compress });
          const file = new File(photo.uri);
          if (!file.exists || !file.size) throw new PhotoError('Processing', 'JPEG_EMPTY', 'The phone did not save a readable JPEG. Try again.');
          if (file.size <= limit) return photo;
          deleteCameraFile(photo.uri);
        }
      } finally { image.release(); }
    } finally { context.release(); }
  }
  throw new PhotoError('Processing', 'TOO_LARGE', 'The photo is too large. Retake it and try again.');
}

export async function captureStampedNativePhoto(view: ComponentRef<typeof View>, width: number, height: number, maxBytes: number) {
  const size = photoDimensions(width, height);
  const scale = Platform.OS === 'ios' ? PixelRatio.get() : 1;
  const snapshot = await captureRef(view, { format: 'png', result: 'tmpfile',
    width: Math.max(1, Math.round(size.width / scale)), height: Math.max(1, Math.round(size.height / scale)) });
  try { return await prepareNativePhoto(snapshot, size.width, size.height, maxBytes); }
  finally { releaseCapture(snapshot); }
}
