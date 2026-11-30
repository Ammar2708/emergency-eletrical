import { useRef, useState } from 'react';
import { Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { Feedback } from '@/components/owner/Feedback';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { PhotoThumbnail } from '@/components/tasks/PhotoThumbnail';
import { PhotoUpload } from '@/components/tasks/PhotoUpload';
import { PhotoFailure } from '@/components/tasks/PhotoFailure';
import { QueuedPhotos } from '@/components/tasks/QueuedPhotos';
import type { PhotoError } from '@/lib/photoStatus';
import { colors } from '@/config/theme';
import type { CaptureSettings } from '@/lib/photoCapture';
import { removeTaskPhoto } from '@/lib/taskPhotos';
import { taskError, taskTime } from '@/lib/tasks';
import type { TaskPhoto, TaskRecord } from '@/types/tasks';

const sets = [{ type: 'before', label: 'Before' }, { type: 'after', label: 'After' }] as const;

type Props = {
  task: TaskRecord; photos: TaskPhoto[]; owner: boolean; employeeId?: string; settings: CaptureSettings | null;
  disabled: boolean; beforeQueued: boolean; refresh: number; settingsError: PhotoError | null;
  requestedPhoto?: string;
  onCameraChange: (open: boolean) => void; onRemoved: (id: string) => void;
};

export function PhotoGallery({ task, photos, owner, employeeId, settings, disabled, beforeQueued, refresh, settingsError, requestedPhoto, onCameraChange, onRemoved }: Props) {
  const [viewing, setViewing] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const removal = useRef(false);
  const exportLock = useRef(false);
  const active = photos.filter((photo) => !photo.deleted_at);
  const removed = photos.filter((photo) => photo.deleted_at);
  const selected = photos.find((photo) => photo.id === viewing);
  const canEdit = !owner && Boolean(employeeId) && task.status === 'in_progress';
  const canRemove = !owner && Boolean(employeeId) && task.status !== 'completed';

  function open(photo: TaskPhoto) { setError(null); setConfirm(false); setViewing(photo.id); }
  function close() { if (!removal.current) { setViewing(null); setConfirm(false); setError(null); } }
  async function remove() {
    if (!selected || removal.current || !canRemove || disabled) return;
    removal.current = true; setRemoving(true); setError(null);
    try {
      await removeTaskPhoto(task.id, selected.id);
      onRemoved(selected.id);
      setViewing(null); setConfirm(false);
    } catch (error) { setError(taskError(error)); }
    finally { removal.current = false; setRemoving(false); }
  }
  async function download() {
    if (exportLock.current || !active.length) return;
    exportLock.current = true; setDownloading(true); setError(null);
    try {
      const { downloadPhotoArchive } = await import('@/lib/downloadPhotoArchive');
      await downloadPhotoArchive(task.id, active);
    } catch { setError('The photo ZIP could not be created. Check your connection and try again.'); }
    finally { exportLock.current = false; setDownloading(false); }
  }
  function location(photo: TaskPhoto) {
    if (photo.capture_lat == null || photo.capture_lng == null) {
      return <Text role="alert" style={ownerStyles.error}>No location: GPS was unavailable for this photo.</Text>;
    }
    const url = `https://www.google.com/maps/search/?api=1&query=${photo.capture_lat},${photo.capture_lng}`;
    return <Pressable accessibilityRole="link" accessibilityLabel={`Open ${photo.type.toUpperCase()} capture location in Google Maps`}
      onPress={() => { void Linking.openURL(url).catch(() => setError('Could not open Google Maps. Try again.')); }}>
      <Text style={styles.link}>Open in Google Maps</Text>
    </Pressable>;
  }
  return <>
    {settingsError && <PhotoFailure error={settingsError} />}
    {canEdit && !settings && !settingsError && <Text role="status" style={ownerStyles.subtitle}>Capture ticket: Loading photo settings.</Text>}
    {error && !selected && <Feedback message={error} />}
    {sets.map(({ type, label }) => {
      const set = active.filter((photo) => photo.type === type).sort((a, b) => a.position - b.position);
      const listed = set.flatMap((photo) => photo.capture_id ? [photo.capture_id] : []);
      const max = settings && (type === 'before' ? settings.max_before : settings.max_after);
      return <View key={type} style={ownerStyles.card} aria-label={`${label} gallery`}>
        <View style={ownerStyles.row}>
          <Text role="heading" style={ownerStyles.sectionTitle}>{label}</Text>
          <Text style={ownerStyles.subtitle}>{!owner && max ? `${set.length} of ${max}` : `${set.length} ${set.length === 1 ? 'photo' : 'photos'}`}</Text>
        </View>
        {set.length > 0 && <View style={styles.grid}>{set.map((photo, index) => {
          const number = `${label} ${index + 1}/${set.length}`;
          return <View key={photo.id} style={styles.tile}>
            <PhotoThumbnail key={refresh} photo={photo} onOpen={() => open(photo)} number={number} />
            {!owner && <Text style={styles.savedBadge}>Saved</Text>}
            {owner && location(photo)}
          </View>;
        })}</View>}
        {canEdit && settings && employeeId ? <PhotoUpload type={type} taskId={task.id} employeeId={employeeId} settings={settings} count={set.length} listed={listed} requestedPhoto={requestedPhoto}
          disabled={disabled || (type === 'after' && !active.some((photo) => photo.type === 'before') && !beforeQueued)}
          onCameraChange={onCameraChange} /> : !owner && <QueuedPhotos taskId={task.id} type={type} listed={listed} />}
      </View>;
    })}
    {owner && Platform.OS === 'web' && <Button secondary label="Download all photos" loading={downloading} disabled={!active.length} onPress={() => void download()} />}
    {owner && removed.length > 0 && <View style={ownerStyles.card}>
      <Text role="heading" style={ownerStyles.sectionTitle}>Audit</Text>
      {removed.sort((a, b) => (b.deleted_at ?? '').localeCompare(a.deleted_at ?? '')).map((photo) => <View key={photo.id} style={{ gap: 4 }}>
        <Text style={ownerStyles.subtitle}>{photo.type === 'before' ? 'Before' : 'After'} photo removed by {photo.deleted_by_name || photo.deleted_by} on {taskTime(photo.deleted_at)}</Text>
        <Button compact secondary label="View removed photo" onPress={() => open(photo)} />
      </View>)}
    </View>}
    {selected && <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={close}>
      <SafeAreaView style={styles.screen}>
        <ScrollView contentContainerStyle={styles.viewer}>
          <Text role="heading" style={ownerStyles.title}>{confirm ? 'Remove this photo?' : selected.type === 'before' ? 'Before photo' : 'After photo'}</Text>
          <PhotoThumbnail photo={selected} full />
          {owner && location(selected)}
          {error && <Feedback message={error} />}
          {confirm ? <>
            <Text style={ownerStyles.subtitle}>This photo will be removed from the task gallery. The owner can see the removal in the audit.</Text>
            <Button danger label="Confirm removal" loading={removing} onPress={() => void remove()} />
            <Button secondary label="Cancel" disabled={removing} onPress={() => { setConfirm(false); setError(null); }} />
          </> : <>
            {canRemove && employeeId && selected.storage_path.startsWith(`${employeeId}/`) &&
              <Button danger label="Remove" disabled={disabled} onPress={() => setConfirm(true)} />}
            <Button secondary label="Close photo" onPress={close} />
          </>}
        </ScrollView>
      </SafeAreaView>
    </Modal>}
  </>;
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { width: '46%', minWidth: 130, maxWidth: 255, gap: 6, marginBottom: 6 },
  savedBadge: { alignSelf: 'flex-start', fontWeight: '700', color: colors.primary, backgroundColor: colors.mutedSurface,
    borderRadius: 6, paddingVertical: 3, paddingHorizontal: 8 },
  link: { paddingVertical: 8, color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' },
  screen: { flex: 1, backgroundColor: colors.background },
  viewer: { gap: 16, padding: 20, width: '100%', alignSelf: 'center', maxWidth: 1080 },
});

