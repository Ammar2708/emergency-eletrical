import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import { Image, Linking, Modal, ScrollView, StyleSheet, Text, useWindowDimensions, type View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { PhotoFailure } from '@/components/tasks/PhotoFailure';
import { NativePhotoStamp } from '@/components/tasks/NativePhotoStamp';
import { RemovePendingPhoto } from '@/components/tasks/QueuedPhotos';
import { colors } from '@/config/theme';
import { photoCaptureMetadata, photoCapturePosition } from '@/lib/photoCapture';
import { logPhotoFailure } from '@/lib/photoDiagnostics';
import { usePhotoQueue } from '@/lib/PhotoQueueProvider';
import { queuePhotoId } from '@/lib/photoQueueStorage.types';
import { PhotoError, photoDeadline, photoFailureRecord } from '@/lib/photoStatus';
import { captureStampedNativePhoto, deleteCameraFile } from '@/lib/prepareNativePhoto';
import { useForeground } from '@/lib/useForeground';
import type { TaskCameraProps } from './TaskCamera.types';

export function TaskCamera({ taskId, employeeId, type, settings, resumeId, onClose, canAddAnother, uploadStatus }: TaskCameraProps) {
  const queue = usePhotoQueue();
  const foreground = useForeground();
  const [permission, requestPermission] = useCameraPermissions();
  const [id, setId] = useState<string | undefined>(resumeId);
  const [ready, setReady] = useState(false);
  const [imageReady, setImageReady] = useState(false);
  const [error, setError] = useState<PhotoError | null>(null);
  const [working, setWorking] = useState(false);
  const camera = useRef<CameraView>(null);
  const stampedView = useRef<ComponentRef<typeof View>>(null);
  const locked = useRef(false);
  const alive = useRef(true);
  const screen = useWindowDimensions();
  const item = id ? queue?.entries.find((photo) => queuePhotoId(photo) === id) : undefined;
  const native = item?.native;
  const uri = native?.filePath ?? native?.cacheFile;
  const accepted = !!id && (native?.phase === 'ready' || queue?.finished.has(id));
  const updateCapture = queue?.updateCapture;
  const permissionFailure = useMemo(() => !id && permission?.status === 'denied'
    ? new PhotoError('Camera permission', 'CAMERA_DENIED', 'Allow Camera in phone settings to take task photos.') : null, [id, permission?.status]);
  const displayedFailure = error ?? item?.failure ?? permissionFailure;

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (permissionFailure) logPhotoFailure(permissionFailure); }, [permissionFailure]);
  useEffect(() => {
    if (!id || !uri || (native?.width && native.height) || !updateCapture) return;
    void Image.getSize(uri).then(({ width, height }) => updateCapture(id, (photo) => ({ ...photo,
      native: { ...photo.native!, width, height } }))).catch(() => {
      const failure = new PhotoError('Processing', 'CAPTURE_PREVIEW', 'Could not load the photo preview. Your copy is still on this device.');
      logPhotoFailure(failure);
      void updateCapture(id, (photo) => ({ ...photo, state: 'failed', failure: photoFailureRecord(failure) }))
        .catch(() => { if (alive.current) setError(failure); });
    });
  }, [id, native?.height, native?.width, updateCapture, uri]);

  function reportFailure(failure: PhotoError) {
    logPhotoFailure(failure);
    if (alive.current) setError(failure);
  }

  async function capture() {
    if (!queue || locked.current || !ready || !camera.current) return;
    const view = camera.current;
    locked.current = true; setError(null); setWorking(true); setImageReady(false);
    let captureId: string | undefined;
    try {
      const draft = await queue.beginCapture(taskId, type, settings);
      const key = queuePhotoId(draft);
      captureId = key;
      const picture = view.takePictureAsync({ quality: 0.9, base64: false, exif: false, skipProcessing: false }).then(async (photo) => {
        if (!photo?.uri?.startsWith('file://') || !(photo.width > 0 && photo.height > 0) || !new File(photo.uri).size) {
          throw new PhotoError('Photo captured', 'CAPTURE_FILE', 'The camera did not produce a readable photo.');
        }
        // Persist even if the modal closed or the foreground deadline elapsed.
        await queue.saveCapture(key, photo);
      });
      const position = photoCapturePosition();
      void position.then((point) => queue.updateCapture(key, (photo) => ({ ...photo, capture: { ...photo.capture, ...point } })))
        .catch(() => reportFailure(new PhotoError('Processing', 'QUEUE_WRITE', 'The capture location could not be saved.')));
      void photoCaptureMetadata(taskId, type, employeeId, settings, new AbortController().signal,
        draft.capture.offline ? draft.capture : null, position, (ticket) => queue.updateCapture(key, (photo) => ({
          ...photo, capture: { ...ticket, capture_lat: photo.capture.capture_lat, capture_lng: photo.capture.capture_lng },
          native: { ...photo.native!, needsTicket: false },
        }))).then((capture) => queue.updateCapture(key, (photo) => ({
        ...photo, capture, native: { ...photo.native!, ticketPending: false, needsTicket: false },
      })), async (reason: unknown) => {
        const failure = reason instanceof PhotoError ? reason : new PhotoError('Capture ticket', 'TICKET_REQUEST', 'Could not confirm the original capture ticket.');
        logPhotoFailure(failure);
        await queue.updateCapture(key, (photo) => ({ ...photo, state: 'failed', failure: photoFailureRecord(failure),
          native: { ...photo.native!, ticketPending: false } }));
      }).catch(() => reportFailure(new PhotoError('Processing', 'QUEUE_WRITE', 'The capture details could not be saved to the queue.')));
      await photoDeadline(() => picture, 20_000, new PhotoError('Photo captured', 'CAPTURE_TIMEOUT', 'The camera took too long. Check the pending photo before trying again.'));
      if (alive.current) setId(key);
    } catch (reason) {
      const failure = reason instanceof PhotoError ? reason : new PhotoError('Photo captured', 'CAPTURE_FAILED', 'The camera could not finish taking a photo.');
      reportFailure(failure);
      if (captureId) {
        if (alive.current) setId(captureId);
        await queue.updateCapture(captureId, (photo) => ({ ...photo, state: 'failed', failure: photoFailureRecord(failure) }))
          .catch(() => {}); // The shutter journal still recovers any file written by the camera.
      }
    } finally {
      locked.current = false;
      if (alive.current) setWorking(false);
    }
  }

  async function acceptPhoto() {
    if (!queue || !item || !id || !native || !uri || !imageReady || !native.width || !native.height || locked.current) return;
    locked.current = true; setError(null); setWorking(true);
    try {
      if (native.needsTicket) throw new PhotoError('Capture ticket', 'CAPTURE_CLOCK_MISSING', 'The original capture time could not be verified. Your photo remains on this device.');
      const view = stampedView.current;
      if (!view) throw new PhotoError('Processing', 'STAMP_VIEW', 'Could not prepare the photo stamp. Tap Retry upload.');
      if (!native.filePath) await queue.saveCapture(id, { uri, width: native.width, height: native.height });
      await queue.updateCapture(id, (photo) => ({ ...photo, state: 'pending', failure: undefined,
        native: { ...photo.native!, phase: 'preparing', accepted: true, resumePreparation: false } }));
      const failure = new PhotoError('Processing', 'PHOTO_PREPARE_TIMEOUT', 'Photo preparation took too long. Tap Retry upload.');
      const prepared = await photoDeadline(async (signal) => {
        const result = await captureStampedNativePhoto(view, native.width!, native.height!, settings.max_bytes);
        if (signal.aborted) deleteCameraFile(result.uri);
        return result;
      }, 30_000, failure);
      try { await queue.approveCapture(id, prepared.uri); }
      finally { deleteCameraFile(prepared.uri); }
    } catch (reason) {
      const failure = reason instanceof PhotoError ? reason : new PhotoError('Processing', 'PHOTO_PREPARE', 'The phone could not prepare the photo. Tap Retry upload.');
      reportFailure(failure);
      await queue.updateCapture(id, (photo) => ({ ...photo, state: 'failed', failure: photoFailureRecord(failure) })).catch(() => {});
    } finally {
      locked.current = false;
      if (alive.current) setWorking(false);
    }
  }

  function takeAnother() { setId(undefined); setImageReady(false); setReady(false); setError(null); }

  const previewWidth = Math.min(screen.width - 40, 600);
  const height = native?.width && native.height ? previewWidth * native.height / native.width : previewWidth;
  return <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text role="heading" style={ownerStyles.title}>Take {type.toUpperCase()} photo</Text>
        {!id && <Text style={ownerStyles.subtitle}>Use the live camera. Server time and fresh GPS are added to the image.</Text>}
        {!id && !permission && <Text role="status" style={ownerStyles.subtitle}>Checking camera permission…</Text>}
        {!id && permission && !permission.granted && <>
          {permission.canAskAgain && <Button label="Allow camera" onPress={() => {
            setError(null);
            void requestPermission().catch(() => reportFailure(new PhotoError('Camera permission', 'CAMERA_PERMISSION', 'Could not request camera access. Open phone settings.')));
          }} />}
          <Button secondary label="Open phone settings" onPress={() => { void Linking.openSettings().catch(() => reportFailure(new PhotoError('Camera permission', 'CAMERA_SETTINGS', 'Could not open phone settings.'))); }} />
        </>}
        {permission?.granted && !id && (foreground || working) && <CameraView ref={camera} facing="back" mode="picture" style={{ width: '100%', height: Math.min(480, screen.height * 0.55) }}
          onCameraReady={() => setReady(true)} onMountError={() => { setReady(false); reportFailure(new PhotoError('Camera started', 'CAMERA_UNAVAILABLE', 'The camera is unavailable. Close other camera apps and try again.')); }} />}
        {uri && item && !accepted && <NativePhotoStamp imageRef={stampedView} width={previewWidth} height={height} uri={uri}
          capture={native?.ticketPending ? undefined : item.capture} onLoad={() => setImageReady(true)} onError={() => {
              const failure = new PhotoError('Processing', 'CAPTURE_PREVIEW', 'Could not load the captured photo.');
              reportFailure(failure);
              void queue?.updateCapture(id!, (photo) => ({ ...photo, state: 'failed', failure: photoFailureRecord(failure) })).catch(() => {});
            }} />}
        {native?.ticketPending && <Text role="status" style={ownerStyles.subtitle}>Confirming the original capture time and GPS.</Text>}
        {item && uri && !native?.ticketPending && !accepted && item.capture.capture_lat === null &&
          <Text role="alert" style={ownerStyles.error}>Location unavailable. The photo is flagged and can still be used.</Text>}
        {displayedFailure && !accepted && <PhotoFailure error={displayedFailure} />}
        {permission?.granted && !id && <Button label="Capture photo" loadingLabel="Capturing…" loading={working} disabled={!ready || !foreground} onPress={() => void capture()} />}
        {item && !accepted && <>
          {uri && <Button label={displayedFailure ? 'Retry upload' : 'Use photo'} loadingLabel="Preparing photo…" loading={working}
            disabled={!imageReady || !!native?.ticketPending || !foreground} onPress={() => void acceptPhoto()} />}
          {!uri && displayedFailure && <Button label="Retry upload" onPress={() => { setError(null); queue?.retryDraft(id!); }} />}
          {displayedFailure && <RemovePendingPhoto id={id!} onRemoved={takeAnother} />}
          <Button secondary label="Take another photo" disabled={working || !canAddAnother} onPress={takeAnother} />
        </>}
        {accepted && <>{uploadStatus(id)}<Button label="Add another photo" disabled={!canAddAnother} onPress={takeAnother} /></>}
        <Button secondary label={accepted ? 'Done' : 'Close camera'} onPress={onClose} />
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, paddingBottom: 40, gap: 16, width: '100%', maxWidth: 640, alignSelf: 'center' },
});
