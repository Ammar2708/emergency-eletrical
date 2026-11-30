import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { DeferredFeature } from '@/components/DeferredFeature';
import { QueuedPhotos } from '@/components/tasks/QueuedPhotos';
import { PhotoFailure } from '@/components/tasks/PhotoFailure';
import { usePhotoQueue } from '@/lib/PhotoQueueProvider';
import type { CaptureSettings, PreparedPhoto } from '@/lib/photoCapture';
import { logPhotoFailure } from '@/lib/photoDiagnostics';
import { PhotoError, photoDeadline } from '@/lib/photoStatus';
import { PHOTO_QUEUE_LIMIT, queuePhotoId } from '@/lib/photoQueueStorage.types';
import type { PhotoType } from '@/types/tasks';
import type { TaskCameraProps } from './TaskCamera.types';

type Props = {
  taskId: string; employeeId: string; type: PhotoType; settings: CaptureSettings;
  count: number; disabled: boolean; onCameraChange: (open: boolean) => void;
  listed: readonly string[]; requestedPhoto?: string;
};

export function PhotoUpload({ taskId, employeeId, type, settings, count, disabled, onCameraChange, listed, requestedPhoto }: Props) {
  const queue = usePhotoQueue();
  const [manual, setManual] = useState<true | string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const queued = queue?.entries.filter((item) => item.taskId === taskId && item.type === type && !listed.includes(item.capture.capture_id)) ?? [];
  const restore = queued.find((item) => item.native?.phase !== 'ready' && (item.native?.filePath || item.native?.cacheFile) &&
    queuePhotoId(item) === requestedPhoto && !(item.native.phase === 'preparing' && item.state !== 'failed'));
  const automatic = restore?.type === type && queuePhotoId(restore) !== dismissed ? queuePhotoId(restore) : null;
  const camera = manual ?? automatic;
  const cameraOpen = !!camera;
  useEffect(() => { onCameraChange(cameraOpen); }, [cameraOpen, onCameraChange]);

  if (!queue) return null;
  const label = type === 'before' ? 'Before' : 'After';
  const limit = type === 'before' ? settings.max_before : settings.max_after;
  const canAdd = queue.ready && queue.entries.length < PHOTO_QUEUE_LIMIT && count + queued.length < limit;
  const closeCamera = () => { setManual(null); setDismissed(automatic); };
  return <>
    {queue.storageError && <PhotoFailure error={queue.storageError} />}
    {!queue.ready && !queue.storageError && <Text role="status" style={ownerStyles.subtitle}>Uploading: Opening the photo queue.</Text>}
    {queue.entries.length >= PHOTO_QUEUE_LIMIT && <Text style={ownerStyles.subtitle}>Photo queue full ({PHOTO_QUEUE_LIMIT}). Upload queued photos to make room.</Text>}
    {camera && <LoadCamera key={String(camera)} featureProps={{
      taskId, employeeId, type, settings, canAddAnother: canAdd,
      resumeId: typeof camera === 'string' ? camera : undefined,
      uploadStatus: (captureId) => <QueuedPhotos taskId={taskId} type={type} captureId={captureId} />,
      onUse: (photo: PreparedPhoto) => queue.enqueue(taskId, type, photo),
      onClose: closeCamera,
    }} />}
    {!camera && <QueuedPhotos taskId={taskId} type={type} listed={listed} onReview={setManual} />}
    {!camera && <Button label="Add photo" accessibilityLabel={`Add ${label} photo`} disabled={disabled || !canAdd} onPress={() => setManual(true)} />}
  </>;
}

function LoadCamera({ featureProps }: { featureProps: TaskCameraProps }) {
  const close = featureProps.onClose;
  const [failure, setFailure] = useState<PhotoError | null>(null);
  const load = useCallback(async () => {
    try {
      const { TaskCamera } = await photoDeadline(() => import('@/components/tasks/TaskCamera'), 15_000,
        new PhotoError('Camera permission', 'CAMERA_OPEN', 'The camera screen took too long to open.'));
      return { default: TaskCamera };
    } catch (error) {
      const issue = error instanceof PhotoError ? error : new PhotoError('Camera permission', 'CAMERA_OPEN', 'The camera screen could not open. Try again.');
      logPhotoFailure(issue);
      setFailure(issue);
      throw issue;
    }
  }, []);
  return <DeferredFeature load={load} featureProps={featureProps} pending={<>
      <Text role="status" style={ownerStyles.subtitle}>Camera permission: Opening the camera screen.</Text>
      <Button label="Close camera" secondary onPress={close} />
    </>} fallback={(retry) => <View style={{ gap: 12 }}>
      <PhotoFailure error={failure ?? new PhotoError('Camera permission', 'CAMERA_OPEN', 'The camera screen could not open. Try again.')} />
      <Button label="Try again" onPress={retry} />
      <Button label="Close camera" secondary onPress={close} />
    </View>} />;
}

