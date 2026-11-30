import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { Image, Platform, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { ActionDialog } from '@/components/owner/ActionDialog';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { PhotoFailure } from '@/components/tasks/PhotoFailure';
import { colors } from '@/config/theme';
import { usePhotoQueue } from '@/lib/PhotoQueueProvider';
import { logPhotoFailure } from '@/lib/photoDiagnostics';
import { photoQueueStorage } from '@/lib/photoQueueStorage';
import { queuePhotoId, type QueuedPhoto } from '@/lib/photoQueueStorage.types';
import { photoCaptureTime } from '@/lib/photoStamp';
import { PhotoError } from '@/lib/photoStatus';
import { getTaskPhotos } from '@/lib/tasks';
import type { PhotoType } from '@/types/tasks';

type Props = { taskId?: string; type?: PhotoType; captureId?: string; listed?: readonly string[]; onReview?: (id: string) => void };

export function QueuedPhotos({ taskId, type, captureId, listed = [], onReview }: Props) {
  const queue = usePhotoQueue();
  const [lookup, setLookup] = useState<{ id: string; error?: PhotoError } | null>(null);
  const items = queue?.entries.filter((item) => (!taskId || item.taskId === taskId) && (!type || item.type === type) &&
    (captureId ? queuePhotoId(item) === captureId : !listed.includes(item.capture.capture_id))) ?? [];
  const confirmed = !!captureId && !!queue?.finished.has(captureId);
  const shouldCheck = Platform.OS === 'web' && !!(queue && captureId && taskId && !items.length && !confirmed);
  useEffect(() => {
    if (!shouldCheck || !taskId || !captureId) return;
    const controller = new AbortController();
    void getTaskPhotos(taskId, controller.signal).then((photos) => {
      if (!photos.some((photo) => photo.capture_id === captureId)) {
        throw new PhotoError('Saved', 'QUEUE_ENTRY_MISSING', 'This photo could not be confirmed in the server list.');
      }
      if (!controller.signal.aborted) setLookup({ id: captureId });
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      const error = cause instanceof PhotoError ? cause : new PhotoError('Saved', 'PHOTO_RECORD', 'Could not confirm that the photo was saved.');
      logPhotoFailure(error);
      setLookup({ id: captureId, error });
    });
    return () => controller.abort();
  }, [captureId, shouldCheck, taskId]);
  if (!queue || (!items.length && !captureId)) return null;
  const checked = shouldCheck && lookup?.id === captureId ? lookup : null;

  return <View style={taskId ? { gap: 8 } : ownerStyles.card}>
    {!taskId && <Text role="heading" style={ownerStyles.sectionTitle}>Photo upload queue</Text>}
    {(confirmed || (checked && !checked.error)) && <Text role="status" style={ownerStyles.subtitle}>Saved: Photo saved.</Text>}
    {checked?.error && <PhotoFailure error={checked.error} />}
    {shouldCheck && !checked && <Text role="status" style={ownerStyles.subtitle}>Saving: Checking the photo list.</Text>}
    {items.map((item) => {
      const id = queuePhotoId(item);
      const label = item.type === 'before' ? 'Before' : 'After';
      const progress = queue.progress?.id === id ? queue.progress : null;
      const failure = item.state === 'failed' ? item.failure : undefined;
      const saved = item.state === 'uploaded' || confirmed;
      const draft = item.native && item.native.phase !== 'ready';
      const preparing = item.native?.phase === 'preparing' && !failure;
      const reviewable = !!(item.native?.filePath || item.native?.cacheFile);
      const review = () => {
        if (onReview) onReview(id);
        else router.push({ pathname: '/my-tasks/[taskId]', params: { taskId: item.taskId, photo: id } });
      };
      return <View key={id} style={styles.item}>
        <QueuedThumbnail item={item} label={label} />
        <Text style={ownerStyles.subtitle}>{label} photo captured {photoCaptureTime(item.capture.captured_at)}</Text>
        <Text style={styles.badge}>{saved ? 'Saved' : failure ? 'Failed' : draft && !preparing ? 'Pending review' : 'Uploading'}</Text>
        {progress && !saved ? <View accessibilityRole="progressbar" accessibilityLabel={`${label} photo upload progress`}
          accessibilityValue={{ min: 0, max: 100, now: progress.percent }}>
          <Text role="status" style={ownerStyles.subtitle}>{progress.step}: {progress.message}</Text>
          <View style={styles.track}><View style={[styles.bar, { width: `${progress.percent}%` }]} /></View>
        </View> : !failure && !saved && !draft && <Text role="status" style={ownerStyles.subtitle}>{captureId ? 'Uploading: Queued for upload' : 'Queued for upload'}</Text>}
        {failure && !saved && <PhotoFailure error={failure} />}
        {failure && !saved && <Button compact secondary label="Retry upload" onPress={() => {
          if (!draft) queue.retry();
          else if (reviewable) review();
          else queue.retryDraft(id);
        }} />}
        {preparing && <Text role="status" style={ownerStyles.subtitle}>Preparing the saved photo.</Text>}
        {draft && reviewable && !failure && !preparing && <Button compact secondary label="Review photo" onPress={review} />}
        {(draft || failure) && !saved && !preparing && <RemovePendingPhoto id={id} />}
      </View>;
    })}
  </View>;
}

function QueuedThumbnail({ item, label }: { item: QueuedPhoto; label: string }) {
  const [preview, setPreview] = useState<string | null>(null);
  const path = item.native?.filePath ?? item.native?.cacheFile;
  const id = queuePhotoId(item);
  const employeeId = item.employeeId;
  useEffect(() => {
    if (path || !employeeId) return;
    let active = true;
    let objectUrl: string | null = null;
    void photoQueueStorage.read(employeeId, id).then((source) => {
      if (!active || !source) return;
      if (typeof source === 'string') setPreview(source);
      else {
        objectUrl = URL.createObjectURL(new Blob([source], { type: 'image/jpeg' }));
        setPreview(objectUrl);
      }
    }).catch(() => {});
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [employeeId, id, path]);
  const uri = path ?? preview;
  return uri ? <Image accessibilityLabel={`${label} queued photo`} source={{ uri }} style={styles.thumbnail} resizeMode="cover" /> : null;
}

export function RemovePendingPhoto({ id, onRemoved }: { id: string; onRemoved?: () => void }) {
  const queue = usePhotoQueue();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PhotoError | null>(null);
  return <>
    <Button compact secondary label="Remove photo" onPress={() => { setError(null); setOpen(true); }} />
    <ActionDialog visible={open} title="Remove this pending photo?" description="This removes the pending copy and stops its retries."
      confirmLabel="Confirm removal" destructive loading={busy} onClose={() => setOpen(false)} onConfirm={() => {
        if (!queue || busy) return;
        setBusy(true); setError(null);
        void queue.discard(id).then(() => { setOpen(false); onRemoved?.(); }, (cause: unknown) => {
          const failure = cause instanceof PhotoError ? cause : new PhotoError('Processing', 'QUEUE_REMOVE', 'Could not remove the pending photo. Try again.');
          logPhotoFailure(failure);
          setError(failure);
        }).finally(() => setBusy(false));
      }}>
      {error && <PhotoFailure error={error} />}
    </ActionDialog>
  </>;
}

const styles = StyleSheet.create({
  item: { gap: 6 },
  thumbnail: { height: 112, width: 112, borderRadius: 8, backgroundColor: colors.mutedSurface },
  badge: { alignSelf: 'flex-start', fontWeight: '700', color: colors.primary, paddingVertical: 3, paddingHorizontal: 8,
    borderRadius: 6, backgroundColor: colors.mutedSurface },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.mutedSurface, overflow: 'hidden' },
  bar: { height: 6, backgroundColor: colors.accent },
});
