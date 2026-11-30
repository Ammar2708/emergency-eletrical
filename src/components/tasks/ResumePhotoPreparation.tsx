import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { NativePhotoStamp } from '@/components/tasks/NativePhotoStamp';
import type { QueuedPhoto } from '@/lib/photoQueueStorage.types';
import { PhotoError, photoDeadline } from '@/lib/photoStatus';
import { captureStampedNativePhoto, deleteCameraFile } from '@/lib/prepareNativePhoto';

export type ResumePhotoPreparationProps = {
  item: QueuedPhoto;
  onPrepared: (uri: string) => Promise<void>;
  onFailure: (error: PhotoError) => void;
};

export function ResumePhotoPreparation({ item, onPrepared, onFailure }: ResumePhotoPreparationProps) {
  const image = useRef<ComponentRef<typeof View>>(null);
  const [laidOut, setLaidOut] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const { filePath, width, height, maxBytes } = item.native!;
  const callbacks = useRef({ onPrepared, onFailure });
  useEffect(() => { callbacks.current = { onPrepared, onFailure }; }, [onFailure, onPrepared]);
  useEffect(() => {
    if (!filePath || !width || !height) {
      callbacks.current.onFailure(new PhotoError('Processing', 'CAPTURE_PREVIEW', 'The saved photo could not be opened for preparation.'));
      return;
    }
    if (!loaded || !laidOut) {
      const timer = setTimeout(() => callbacks.current.onFailure(new PhotoError('Processing', 'CAPTURE_PREVIEW_TIMEOUT',
        'The saved photo preview took too long to load. Tap Retry upload.')), 15_000);
      return () => clearTimeout(timer);
    }
    const controller = new AbortController();
    const frame = requestAnimationFrame(() => {
      const failure = new PhotoError('Processing', 'PHOTO_PREPARE_TIMEOUT', 'Photo preparation took too long. Tap Retry upload.');
      void photoDeadline(async (signal) => {
        if (!image.current) throw new PhotoError('Processing', 'STAMP_VIEW', 'The saved photo preview could not be prepared.');
        const prepared = await captureStampedNativePhoto(image.current, width, height, maxBytes ?? 2_500_000);
        try { if (!signal.aborted) await callbacks.current.onPrepared(prepared.uri); }
        finally { deleteCameraFile(prepared.uri); }
      }, 30_000, failure, controller.signal).catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        callbacks.current.onFailure(reason instanceof PhotoError ? reason : new PhotoError('Processing', 'PHOTO_PREPARE',
          'Could not prepare the saved photo. Tap Retry upload.'));
      });
    });
    return () => { cancelAnimationFrame(frame); controller.abort(); };
  }, [filePath, height, laidOut, loaded, maxBytes, width]);

  return filePath && width && height ? <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={styles.layer}>
    <NativePhotoStamp imageRef={image} width={360} height={360 * height / width} uri={filePath} capture={item.capture}
      onLayout={() => setLaidOut(true)} onLoad={() => setLoaded(true)} onError={() => callbacks.current.onFailure(
        new PhotoError('Processing', 'CAPTURE_PREVIEW', 'The saved photo preview could not be loaded. Tap Retry upload.'))} />
  </View> : null;
}

const styles = StyleSheet.create({ layer: { position: 'absolute', top: 0, left: 0, zIndex: -1 } });
