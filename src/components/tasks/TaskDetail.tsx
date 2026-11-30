import { useCallback, useEffect, useRef, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { ActionDialog } from '@/components/owner/ActionDialog';
import { Feedback } from '@/components/owner/Feedback';
import { OwnerPage, ownerStyles } from '@/components/owner/OwnerPage';
import { AssigneePicker } from '@/components/tasks/AssigneePicker';
import { PhotoGallery } from '@/components/tasks/PhotoGallery';
import { QueuedPhotos } from '@/components/tasks/QueuedPhotos';
import { TaskStatusBadge } from '@/components/tasks/TaskStatusBadge';
import { colors } from '@/config/theme';
import { useAuth } from '@/lib/auth';
import { usePhotoQueue } from '@/lib/PhotoQueueProvider';
import type { CaptureSettings } from '@/lib/photoCapture';
import { logPhotoFailure } from '@/lib/photoDiagnostics';
import { PhotoError, PHOTO_UPDATE_MESSAGE } from '@/lib/photoStatus';
import { getPhotoSettings } from '@/lib/taskPhotos';
import { getTask, taskError, taskTime, updateTask } from '@/lib/tasks';
import { useOwnerResource } from '@/lib/useOwnerResource';
import { useForeground } from '@/lib/useForeground';
import type { TaskPhoto } from '@/types/tasks';

export function TaskDetail({ owner }: { owner: boolean }) {
  const params = useLocalSearchParams<{ taskId: string; created?: string; photo?: string }>();
  const taskId = typeof params.taskId === 'string' ? params.taskId : '';
  const { profile } = useAuth();
  const queue = usePhotoQueue();
  const pendingGallery = useRef(new Map<string, TaskPhoto>());
  const load = useCallback(async (signal: AbortSignal) => {
    const result = await getTask(taskId, signal);
    if (signal.aborted) return result;
    for (const photo of result.photos) pendingGallery.current.delete(photo.id);
    const confirmed = Array.from(pendingGallery.current.values()).filter((photo) => photo.task_id === taskId);
    return { ...result, photos: [...result.photos, ...confirmed] };
  }, [taskId]);
  const resource = useOwnerResource(`task-${taskId}`, load);
  const [busy, setBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photoSettings, setPhotoSettings] = useState<{ taskId: string; settings: CaptureSettings } | null>(null);
  const [settingsError, setSettingsError] = useState<PhotoError | null>(null);
  const [dialog, setDialog] = useState<'reassign' | 'cancel' | null>(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [photoRefresh, setPhotoRefresh] = useState(0);
  const action = useRef(false);
  const foreground = useForeground();
  const reload = resource.reload;
  const update = resource.update;
  const task = resource.data?.task;
  const photos = resource.data?.photos ?? [];
  const hasBefore = photos.some((photo) => photo.type === 'before' && !photo.deleted_at);
  const hasAfter = photos.some((photo) => photo.type === 'after' && !photo.deleted_at);
  const queued = queue?.entries.filter((item) => item.taskId === taskId) ?? [];
  const blocked = busy || cameraOpen;
  const status = task?.status;
  const lastSaved = queue?.lastSaved;
  const resumeQueue = queue?.resume;
  useFocusEffect(useCallback(() => { if (!owner && taskId) resumeQueue?.(); }, [owner, resumeQueue, taskId]));
  useEffect(() => {
    if (owner || !status) return;
    const controller = new AbortController();
    void getPhotoSettings(taskId, controller.signal).then((settings) => {
      if (!controller.signal.aborted) { setPhotoSettings({ taskId, settings }); setSettingsError(null); }
    }, (error) => {
      if (!controller.signal.aborted) {
        const failure = error instanceof PhotoError ? error : new PhotoError('Capture ticket', 'PHOTO_SETTINGS', 'Photo settings could not be loaded. Refresh the task.');
        logPhotoFailure(failure);
        if (failure.message === PHOTO_UPDATE_MESSAGE) setPhotoSettings(null);
        setSettingsError(failure);
      }
    });
    return () => controller.abort();
  }, [owner, status, taskId, photoRefresh]);
  useEffect(() => {
    if (!lastSaved || lastSaved.task_id !== taskId) return;
    const apply = setTimeout(() => {
      // The save already returned this row. Keep it visible until the gallery's
      // own query sees it, even if the refresh temporarily returns older data.
      pendingGallery.current.set(lastSaved.id, lastSaved);
      update((data) => data.photos.some((photo) => photo.id === lastSaved.id) ? data : { ...data, photos: [...data.photos, lastSaved] });
      setSuccess(`${lastSaved.type.toUpperCase()} photo saved.`);
      void reload(true);
    }, 0);
    return () => clearTimeout(apply);
  }, [lastSaved, taskId, update, reload]);
  useEffect(() => {
    if (!foreground || blocked) return;
    const refresh = setTimeout(() => void reload(true), 0);
    return () => clearTimeout(refresh);
  }, [foreground, blocked, reload]);
  async function change(kind: 'start' | 'complete' | 'reassign' | 'cancel') {
    if (action.current || blocked || !task || (kind === 'complete' && (!hasBefore || !hasAfter || queued.length))) return;
    action.current = true; setBusy(true); setError(null); setSuccess(null);
    try {
      const next = await updateTask(task.id, task.status, kind === 'reassign' ? { assigned_to: selected } : { status: kind === 'start' ? 'in_progress' : kind === 'complete' ? 'completed' : 'cancelled' });
      update((data) => ({ ...data, task: next }));
      setDialog(null);
      setSuccess(kind === 'start' ? 'Task started. Upload the BEFORE photo before doing the work.' : kind === 'complete' ? 'Task completed.' : kind === 'cancel' ? 'Task cancelled. Its history is preserved.' : 'Task reassigned.');
    } catch (error) { setError(taskError(error)); }
    finally { action.current = false; setBusy(false); }
  }
  function removed(id: string) {
    pendingGallery.current.delete(id);
    update((data) => ({ ...data, photos: data.photos.filter((photo) => photo.id !== id) }));
    setSuccess('Photo removed.');
  }
  return <OwnerPage title={task?.title ?? 'Task detail'} subtitle="Task times are recorded by the server · Dubai time" onBack={() => router.replace((owner ? '/tasks' : '/my-tasks') as Href)} backLabel={owner ? 'Tasks' : 'My tasks'} busy={blocked}
    refreshing={resource.refreshing} onRefresh={() => { if (!blocked) void resource.reload(true); }}>
    {(params.created === '1' || success) && <Feedback success message={success ?? 'Task created and assigned.'} />}
    {error && !dialog && <Feedback message={error} />}
    {resource.error && <Feedback message={resource.error} />}
    {resource.loading && !task && <ActivityIndicator accessibilityLabel="Loading task" color={colors.primary} />}
    {!owner && !task && <QueuedPhotos taskId={taskId} />}
    {task && <>
      <View style={ownerStyles.card}>
        <TaskStatusBadge status={task.status} />
        <Text style={styles.body}>{task.description || 'No description provided.'}</Text>
        <Text style={styles.body}>Assigned to {task.assignee?.full_name ?? 'Unassigned employee'}{task.assignee?.active === false ? ' (Disabled)' : ''}</Text>
        {([{ label: 'Assigned', value: task.assigned_at }, { label: 'Started', value: task.started_at }, { label: 'Completed', value: task.completed_at }, ...(task.status === 'cancelled' ? [{ label: 'Cancelled', value: task.cancelled_at }] : [])]).map(({ label,value }) =>
          <View key={label} style={ownerStyles.row}><Text style={ownerStyles.subtitle}>{label}</Text><Text style={styles.body}>{taskTime(value)}</Text></View>)}
      </View>
      <View style={ownerStyles.card}>
        <Text role="heading" style={ownerStyles.sectionTitle}>Destination</Text>
        <Text style={styles.body}>{task.dest_address ?? 'No destination set.'}</Text>
        {task.dest_lat !== null && task.dest_lng !== null && <>
          <Text style={ownerStyles.subtitle}>{task.dest_lat.toFixed(5)}, {task.dest_lng.toFixed(5)}</Text>
          <Pressable accessibilityRole="link" accessibilityLabel="Open destination in Google Maps" style={styles.link}
            onPress={() => { void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${task.dest_lat},${task.dest_lng}`).catch(() => setError('Could not open Google Maps. Please try again.')); }}>
            <Text style={styles.linkText}>Open in Google Maps ↗</Text>
          </Pressable>
        </>}
      </View>
      {owner && task.status === 'pending' && <View style={ownerStyles.card}>
        <Button secondary label="Reassign task" disabled={blocked} onPress={() => { setSelected(task.assigned_to ?? ''); setError(null); setDialog('reassign'); }} />
        <Button danger label="Cancel task" disabled={blocked} onPress={() => { setError(null); setDialog('cancel'); }} />
      </View>}
      {!owner && task.status === 'pending' && <Button label="Start task" loading={busy} disabled={blocked} onPress={() => void change('start')} />}
      <View style={ownerStyles.row}><Text role="heading" style={ownerStyles.sectionTitle}>Photos</Text><Button compact secondary label="Refresh photos" loading={resource.refreshing} disabled={blocked} onPress={() => { setPhotoRefresh((value) => value + 1); void reload(true); }} /></View>
      <PhotoGallery key={task.id} task={task} photos={photos} owner={owner} employeeId={profile?.id}
        settings={photoSettings?.taskId === task.id ? photoSettings.settings : null} settingsError={settingsError}
        requestedPhoto={typeof params.photo === 'string' ? params.photo : undefined}
        disabled={blocked} beforeQueued={queued.some((item) => item.type === 'before' && (!item.native || item.native.phase === 'ready'))} refresh={photoRefresh}
        onCameraChange={setCameraOpen} onRemoved={removed} />
      {!owner && task.status === 'in_progress' && <>
        {!hasBefore && <Text style={ownerStyles.subtitle}>Add at least 1 Before photo</Text>}
        {!hasAfter && <Text style={ownerStyles.subtitle}>Add at least 1 After photo</Text>}
        {queued.length > 0 && <Text style={ownerStyles.subtitle}>Finish uploading queued photos before completing the task.</Text>}
        <Button label="Complete task" loading={busy} disabled={blocked || !hasBefore || !hasAfter || queued.length > 0} onPress={() => void change('complete')} />
      </>}
      <ActionDialog visible={dialog !== null} title={dialog === 'reassign' ? 'Reassign task' : 'Cancel this task?'} description={dialog === 'reassign' ? 'Only active employees can receive a pending task.' : 'The task will stay in history as Cancelled.'}
        confirmLabel={dialog === 'reassign' ? 'Save assignment' : 'Confirm cancellation'} loading={busy} confirmDisabled={dialog === 'reassign' && (!selected || selected === task.assigned_to)} destructive={dialog === 'cancel'}
        onConfirm={() => void change(dialog === 'reassign' ? 'reassign' : 'cancel')} onClose={() => { setDialog(null); setError(null); }} error={error}>
        {dialog === 'reassign' && <AssigneePicker selected={selected} onSelect={setSelected} lat={task.dest_lat} lng={task.dest_lng} disabled={busy} />}
      </ActionDialog>
    </>}
  </OwnerPage>;
}
const styles = StyleSheet.create({
  body: { color: colors.text, fontSize: 16, lineHeight: 25 },
  link: { minHeight: 48, justifyContent: 'center' },
  linkText: { color: colors.primary, fontSize: 16, fontWeight: '700', textDecorationLine: 'underline' },
});
