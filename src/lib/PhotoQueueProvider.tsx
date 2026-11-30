import { randomUUID } from 'expo-crypto';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { Platform } from 'react-native';
import { ResumePhotoPreparation } from '@/components/tasks/ResumePhotoPreparation';
import { useAuth } from '@/lib/auth';
import { offlinePhotoCapture, type CaptureSettings, type PreparedPhoto } from '@/lib/photoCapture';
import { logPhotoFailure } from '@/lib/photoDiagnostics';
import { photoQueueStorage } from '@/lib/photoQueueStorage';
import { PHOTO_QUEUE_LIMIT, queuePhotoId, type QueuedPhoto } from '@/lib/photoQueueStorage.types';
import { PhotoError, photoFailureRecord, PhotoTransferError, type PhotoStep } from '@/lib/photoStatus';
import { cancelPhotoCapture, findSavedCapture, issueOfflineCapture, registerTaskPhoto, removeTaskPhoto, renewPhotoCapture, uploadTaskPhoto } from '@/lib/taskPhotos';
import { getTaskPhotos } from '@/lib/tasks';
import { useForeground } from '@/lib/useForeground';
import type { PhotoType, TaskPhoto } from '@/types/tasks';

const RETRY_DELAYS = [2000, 4000, 8000];
type Progress = { id: string; percent: number; step: PhotoStep; message: string };
type Queue = {
  ready: boolean;
  storageError: PhotoError | null;
  entries: QueuedPhoto[];
  progress: Progress | null;
  lastSaved: TaskPhoto | null;
  finished: ReadonlySet<string>;
  enqueue: (taskId: string, type: PhotoType, photo: PreparedPhoto) => Promise<void>;
  beginCapture: (taskId: string, type: PhotoType, settings: CaptureSettings) => Promise<QueuedPhoto>;
  updateCapture: (id: string, change: (item: QueuedPhoto) => QueuedPhoto) => Promise<void>;
  saveCapture: (id: string, photo: { uri: string; width: number; height: number }) => Promise<void>;
  approveCapture: (id: string, uri: string) => Promise<void>;
  retry: () => void;
  retryDraft: (id: string) => void;
  discard: (id: string) => Promise<void>;
  resume: () => void;
};
const Context = createContext<Queue | null>(null);

export function usePhotoQueue() { return useContext(Context); }

export function PhotoQueueProvider({ children }: PropsWithChildren) {
  const { profile } = useAuth();
  return profile?.id ? <EmployeeQueue key={profile.id} employeeId={profile.id}>{children}</EmployeeQueue> : children;
}

function EmployeeQueue({ employeeId, children }: PropsWithChildren<{ employeeId: string }>) {
  const [entries, setEntries] = useState<QueuedPhoto[]>([]);
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState<PhotoError | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [lastSaved, setLastSaved] = useState<TaskPhoto | null>(null);
  const [finished, setFinished] = useState<ReadonlySet<string>>(() => new Set());
  const [attempt, setAttempt] = useState(0);
  const [online, setOnline] = useState(() => Platform.OS !== 'web' || navigator.onLine);
  const foreground = useForeground();
  const pending = useRef<QueuedPhoto[]>([]);
  const nextOrder = useRef(0);
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const processing = useRef<{ id: string; signal: AbortSignal } | null>(null);
  const removing = useRef(new Set<string>());

  const exclusiveWrite = useCallback(<T,>(run: () => Promise<T>) => {
    const next = writes.current.then(run, run);
    writes.current = next;
    return next;
  }, []);

  const publish = useCallback((items: QueuedPhoto[]) => {
    const sorted = items.sort((a, b) => a.order - b.order || queuePhotoId(a).localeCompare(queuePhotoId(b)));
    pending.current = sorted;
    nextOrder.current = Math.max(nextOrder.current, sorted.at(-1)?.order ?? 0);
    setEntries(sorted);
  }, []);

  const saveEntry = useCallback((item: QueuedPhoto) => {
    const id = queuePhotoId(item);
    publish([...pending.current.filter((photo) => queuePhotoId(photo) !== id), item]);
  }, [publish]);

  const queueError = useCallback(() => {
    const failure = new PhotoError('Processing', 'QUEUE_OPEN', 'The photo queue could not be opened. Free some space or try again.');
    logPhotoFailure(failure);
    setStorageError(failure);
  }, []);

  const refresh = useCallback((recover = false) => exclusiveWrite(async () => {
    const photos = recover && photoQueueStorage.recoverCaptures
      ? await photoQueueStorage.recoverCaptures(employeeId) : await photoQueueStorage.list(employeeId);
    publish(photos);
    setStorageError(null);
    setReady(true);
  }), [employeeId, exclusiveWrite, publish]);

  useEffect(() => {
    void refresh(true).catch(queueError);
    return photoQueueStorage.watch?.(employeeId, () => { void refresh().catch(queueError); });
  }, [employeeId, queueError, refresh]);

  const retry = useCallback(() => { if (!processing.current) setAttempt((value) => value + 1); }, []);
  const resume = useCallback(() => { void refresh().then(retry, queueError); }, [queueError, refresh, retry]);
  useEffect(() => { if (foreground) void refresh().catch(queueError); }, [foreground, queueError, refresh]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const reconnect = () => { setOnline(true); retry(); };
    const disconnect = () => setOnline(false);
    window.addEventListener('online', reconnect);
    window.addEventListener('offline', disconnect);
    return () => {
      window.removeEventListener('online', reconnect);
      window.removeEventListener('offline', disconnect);
    };
  }, [retry]);

  const enqueue = useCallback((taskId: string, type: PhotoType, photo: PreparedPhoto) => exclusiveWrite(async () => {
    checkQueueCapacity(ready, pending.current);
    const { capture } = photo;
    if (capture.storage_path !== `${employeeId}/${taskId}/${type}-${capture.capture_id}.jpg`) {
      throw new PhotoError('Capture ticket', 'CAPTURE_PATH', 'The capture folder could not be verified.');
    }
    try {
      nextOrder.current = Math.max(nextOrder.current + 1, Date.now());
      const saved = await photoQueueStorage.put(employeeId, { employeeId, taskId, type, capture,
        order: nextOrder.current, state: 'pending', attempts: 0 }, photo.source);
      saveEntry(saved);
    } catch {
      throw queueWriteError();
    }
  }), [employeeId, exclusiveWrite, ready, saveEntry]);

  const beginCapture = useCallback((taskId: string, type: PhotoType, settings: CaptureSettings) => exclusiveWrite(async () => {
    checkQueueCapacity(ready, pending.current);
    const id = randomUUID();
    const estimated = offlinePhotoCapture(taskId, type, employeeId, settings, id);
    const capture = estimated ?? { capture_id: id, captured_at: new Date().toISOString(), employee_name: settings.employee_name ?? 'Employee',
      storage_path: `${employeeId}/${taskId}/${type}-${id}.jpg`, capture_lat: null, capture_lng: null };
    nextOrder.current = Math.max(nextOrder.current + 1, Date.now());
    try {
      const saved = await photoQueueStorage.beginCapture!(employeeId, { id, employeeId, taskId, type, capture,
        order: nextOrder.current, state: 'pending', attempts: 0,
        native: { phase: 'shutter', ticketPending: true, needsTicket: !estimated, maxBytes: settings.max_bytes } });
      saveEntry(saved);
      return saved;
    } catch {
      throw queueWriteError();
    }
  }), [employeeId, exclusiveWrite, ready, saveEntry]);

  const updateCapture = useCallback((id: string, change: (item: QueuedPhoto) => QueuedPhoto) => exclusiveWrite(async () => {
    const item = pending.current.find((photo) => queuePhotoId(photo) === id);
    if (!item || removing.current.has(id)) return;
    const next = change(item);
    if (next === item) return;
    try { await photoQueueStorage.update(employeeId, next); }
    catch { throw queueWriteError(); }
    saveEntry(next);
  }), [employeeId, exclusiveWrite, saveEntry]);

  const retryDraft = useCallback((id: string) => {
    void exclusiveWrite(async () => {
      const item = pending.current.find((photo) => queuePhotoId(photo) === id);
      if (item?.native && photoQueueStorage.recoverCapture) saveEntry(await photoQueueStorage.recoverCapture(employeeId, item));
    }).catch(queueError);
  }, [employeeId, exclusiveWrite, queueError, saveEntry]);

  const saveCapture = useCallback(async (id: string, photo: { uri: string; width: number; height: number }) => {
    try {
      const filePath = await photoQueueStorage.saveCapture!(employeeId, id, photo.uri);
      await updateCapture(id, (item) => ({ ...item, native: { ...item.native!, phase: 'review', filePath,
        width: photo.width, height: photo.height } }));
    } catch {
      await updateCapture(id, (item) => ({ ...item, native: { ...item.native!, cacheFile: photo.uri,
        width: photo.width, height: photo.height } })).catch(() => {});
      throw queueWriteError();
    }
  }, [employeeId, updateCapture]);

  const approveCapture = useCallback((id: string, uri: string) => exclusiveWrite(async () => {
    const item = pending.current.find((photo) => queuePhotoId(photo) === id);
    if (!item?.native || removing.current.has(id)) return;
    try {
      const saved = await photoQueueStorage.put(employeeId, { ...item, state: 'pending', failure: undefined,
        native: { ...item.native, phase: 'ready' } }, uri);
      saveEntry(saved);
    } catch {
      throw queueWriteError();
    }
  }), [employeeId, exclusiveWrite, saveEntry]);

  const remove = useCallback((id: string) => exclusiveWrite(async () => {
    await photoQueueStorage.remove(employeeId, id);
    publish(pending.current.filter((item) => queuePhotoId(item) !== id));
  }), [employeeId, exclusiveWrite, publish]);

  const discard = useCallback(async (id: string) => {
    if (processing.current?.id === id) throw new PhotoError('Processing', 'QUEUE_BUSY', 'This photo is being uploaded. Try again when it finishes.');
    removing.current.add(id);
    try {
      const discardCapture = async () => {
        const item = pending.current.find((photo) => queuePhotoId(photo) === id);
        if (!item) return;
        if (!item.native || item.native.phase === 'ready') {
          const signal = new AbortController().signal;
          const saved = await findSavedCapture(item.taskId, item.capture.capture_id, signal);
          if (saved && !saved.deleted_at) await removeTaskPhoto(item.taskId, saved.id);
          else await cancelPhotoCapture(item.capture.capture_id);
        }
        await remove(id);
      };
      if (photoQueueStorage.exclusive) await photoQueueStorage.exclusive(employeeId, discardCapture);
      else await discardCapture();
    } finally { removing.current.delete(id); }
    retry();
  }, [employeeId, remove, retry]);

  const head = entries.find((item) => !item.native || item.native.phase === 'ready' ||
    (item.native.phase === 'preparing' && item.state !== 'failed'));
  const recovering = foreground && head?.native?.phase === 'preparing' && head.native.resumePreparation ? head : null;
  const id = head && head.native?.phase !== 'preparing' ? queuePhotoId(head) : null;
  useEffect(() => {
    if (!id || !foreground || !online) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0;
    const controller = new AbortController();
    const { signal } = controller;

    async function transfer(item: QueuedPhoto) {
      if (signal.aborted || removing.current.has(id!)) return;
      processing.current = { id: id!, signal };
      let step: PhotoStep = 'Saved';
      function show(next: PhotoStep, message: string, percent = 0) {
        step = next;
        if (!signal.aborted) setProgress({ id: id!, percent, step: next, message });
      }
      try {
        await updateCapture(id!, (current) => ({ ...current, state: 'uploading', failure: undefined,
          attempts: (current.attempts ?? 0) + 1 }));
        const { capture, taskId, type } = item;
        if (!item.registered) {
          let transferred = item.transferred;
          show('Registering', 'Checking whether this photo is already registered.');
          if (!await findSavedCapture(taskId, capture.capture_id, signal)) {
            if (capture.offline) show('Capture ticket', 'Confirming the original capture.');
            await issueOfflineCapture(taskId, type, capture, signal);
            const uploadAndRegister = async () => {
              if (!transferred) {
                show('Uploading', 'Sending the photo.');
                const source = await photoQueueStorage.read(employeeId, id!);
                if (!source || (typeof source !== 'string' && !source.byteLength)) {
                  throw new PhotoError('Uploading', 'QUEUE_FILE', 'The queued photo file could not be read.');
                }
                await uploadTaskPhoto(capture.capture_id, source, (percent) => show('Uploading', `Uploading ${percent}%`, percent), signal);
                transferred = true;
                await updateCapture(id!, (current) => ({ ...current, transferred: true }));
              }
              if (signal.aborted) return;
              show('Registering', 'Registering the photo.', 100);
              await registerTaskPhoto(taskId, type, capture, signal);
            };
            try { await uploadAndRegister(); }
            catch (error) {
              if (!(error instanceof PhotoError) || error.code !== 'TICKET_EXPIRED' || signal.aborted) throw error;
              logPhotoFailure(error);
              show('Capture ticket', 'Renewing the ticket for the original capture.');
              await renewPhotoCapture(capture, signal);
              await uploadAndRegister();
            }
          }
          if (signal.aborted) return;
          await updateCapture(id!, (current) => ({ ...current, registered: true }));
        }

        show('Saved', 'Waiting for the server photo list.', 100);
        const photos = await getTaskPhotos(taskId, signal);
        const saved = photos.find((photo) => photo.capture_id === capture.capture_id && photo.storage_path === capture.storage_path);
        if (!saved) throw new PhotoTransferError('Saved', 'PHOTO_LIST_PENDING', 'The server photo list has not confirmed this photo yet. Your copy is still on this device.');
        if (signal.aborted) return;
        await updateCapture(id!, (current) => ({ ...current, state: 'uploaded', failure: undefined }));
        setLastSaved(saved);
        setFinished((known) => new Set([...known, id!].slice(-PHOTO_QUEUE_LIMIT)));
        await remove(id!);
      } catch (error) {
        if (signal.aborted) return;
        const issue = error instanceof PhotoError ? error : new PhotoError(step, 'PHOTO_QUEUE_ERROR', 'Could not finish the queued photo. Tap Retry upload.');
        logPhotoFailure(issue);
        const fail = (current: QueuedPhoto): QueuedPhoto => ({ ...current, state: 'failed', failure: photoFailureRecord(issue) });
        try { await updateCapture(id!, fail); }
        catch {
          const current = pending.current.find((photo) => queuePhotoId(photo) === id);
          if (current) saveEntry(fail(current));
        }
        if ((error instanceof PhotoTransferError || issue.code === 'SERVER_TIMEOUT' || issue.code === 'NETWORK_ERROR' ||
          (issue.step === 'Saved' && (issue.httpStatus ?? 0) >= 500)) && retries < RETRY_DELAYS.length) {
          timer = setTimeout(run, RETRY_DELAYS[retries++]);
        }
      } finally {
        if (processing.current?.signal === signal) processing.current = null;
        if (!signal.aborted) setProgress(null);
      }
    }

    function run() {
      if (signal.aborted) return;
      const process = async () => {
        if (photoQueueStorage.exclusive) await refresh();
        const item = pending.current.find((photo) => !photo.native || photo.native.phase === 'ready');
        if (item && queuePhotoId(item) === id) await transfer(item);
      };
      const work = photoQueueStorage.exclusive ? photoQueueStorage.exclusive(employeeId, process) : process();
      void work.catch(queueError);
    }
    timer = setTimeout(run, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (processing.current?.signal === signal) processing.current = null;
      setProgress((current) => current?.id === id ? null : current);
    };
  }, [attempt, employeeId, foreground, id, online, queueError, refresh, remove, saveEntry, updateCapture]);

  const value = useMemo(() => ({ ready, storageError, entries, progress, lastSaved, finished,
    enqueue, beginCapture, updateCapture, saveCapture, approveCapture, retry, retryDraft, discard, resume,
  }), [ready, storageError, entries, progress, lastSaved, finished, enqueue, beginCapture, updateCapture,
    saveCapture, approveCapture, retry, retryDraft, discard, resume]);
  return <Context.Provider value={value}>
    {recovering && <ResumePhotoPreparation key={queuePhotoId(recovering)} item={recovering}
      onPrepared={(uri) => approveCapture(queuePhotoId(recovering), uri)} onFailure={(error) => {
        logPhotoFailure(error);
        void updateCapture(queuePhotoId(recovering), (item) => item.native?.phase === 'preparing' ?
          { ...item, state: 'failed', failure: photoFailureRecord(error) } : item).catch(queueError);
      }} />}
    {children}
  </Context.Provider>;
}

function queueWriteError() {
  return new PhotoError('Processing', 'QUEUE_WRITE', 'The photo queue could not be written. Free some space and try again.');
}

function checkQueueCapacity(ready: boolean, photos: QueuedPhoto[]) {
  if (!ready) throw new PhotoError('Processing', 'QUEUE_BUSY', 'The photo queue is still opening. Try again.');
  if (photos.length >= PHOTO_QUEUE_LIMIT) throw new PhotoError('Processing', 'QUEUE_FULL', 'The photo queue is full. Upload queued photos first.');
}
