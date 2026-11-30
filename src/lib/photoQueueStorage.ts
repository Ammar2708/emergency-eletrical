import { Directory, File, Paths } from 'expo-file-system';
import { PhotoError, photoFailureRecord } from './photoStatus';
import { queuePhotoId, type PhotoQueueStorage, type QueuedPhoto } from './photoQueueStorage.types';

const root = () => new Directory(Paths.document, 'task-photo-queue');
const directory = (employeeId: string) => new Directory(Paths.document, 'task-photo-queue', employeeId);
const marker = () => new File(root(), 'camera-shutter.json');

async function readJson<T>(file: File): Promise<T | null> {
  if (!file.exists) return null;
  try { return JSON.parse(await file.text()) as T; }
  catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

async function writePhoto(folder: Directory, photo: QueuedPhoto) {
  folder.create({ intermediates: true, idempotent: true });
  const id = queuePhotoId(photo);
  const journal = new File(folder, id + '.pending');
  await journal.write(JSON.stringify(photo));
  await journal.move(new File(folder, id + '.json'), { overwrite: true });
}

function cameraFiles() {
  // Expo Camera SDK 58 writes shutter results with UUID names under Camera.
  const cache = new Directory(Paths.cache, 'Camera');
  return cache.exists ? cache.list().filter((entry): entry is File =>
    entry instanceof File && /^[\da-f-]{36}\.jpg$/i.test(entry.name)) : [];
}

async function completeJpeg(file: File) {
  if (!file.exists || file.size < 5) return false;
  const bytes = await file.bytes();
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
}

async function copyPhoto(source: string, folder: Directory, name: string) {
  const target = new File(folder, name + '.jpg');
  if (target.exists) return target.uri; // A previous attempt already committed this file.
  const partial = new File(folder, name + '.copy');
  const input = new File(source);
  if (!input.size) throw new Error('Photo file is empty');
  await input.copy(partial, { overwrite: true });
  if (partial.size !== input.size) throw new Error('Photo file copy was incomplete');
  await partial.move(target);
  return target.uri;
}

async function recoverShutter(employeeId: string, photo: QueuedPhoto): Promise<QueuedPhoto> {
  const native = photo.native!;
  const id = queuePhotoId(photo);
  const folder = directory(employeeId);
  const raw = new File(folder, id + '.raw.jpg');
  const finished = new File(folder, id + '.jpg');
  const rawCopy = new File(folder, id + '.raw.copy');
  const finishedCopy = new File(folder, id + '.copy');
  if (native.phase === 'shutter' && !raw.exists && await completeJpeg(rawCopy)) await rawCopy.move(raw);
  if (native.phase === 'preparing' && !finished.exists && await completeJpeg(finishedCopy)) await finishedCopy.move(finished);
  if (native.phase === 'preparing' && finished.size) {
    return { ...photo, state: 'pending', failure: undefined, native: { ...native, phase: 'ready' } };
  }
  if (native.phase !== 'shutter') {
    if (native.phase === 'preparing' && native.accepted && photo.state !== 'failed') {
      return { ...photo, native: { ...native, resumePreparation: true } };
    }
    if (!native.ticketPending) return photo;
    const restored = { ...photo, native: { ...native, ticketPending: false } };
    return native.needsTicket ? missingClock(restored) : restored;
  }

  let uri = raw.size ? raw.uri : undefined;
  let problem = new PhotoError('Photo captured', 'CAPTURE_INTERRUPTED', 'The camera was interrupted before a photo file could be saved.');
  if (!uri) {
    const last = await readJson<{ employeeId: string; id: string }>(marker());
    if (native.cacheFile || (last?.employeeId === employeeId && last.id === id && native.cacheBaseline)) {
      const candidates = native.cacheFile ? [new File(native.cacheFile)]
        : cameraFiles().filter((file) => !native.cacheBaseline?.includes(file.name));
      if (candidates.length === 1 && await completeJpeg(candidates[0])) {
        try { uri = await copyPhoto(candidates[0].uri, folder, id + '.raw'); }
        catch { problem = new PhotoError('Processing', 'QUEUE_WRITE', 'The camera file could not be saved to the photo queue. Free some space and retry.'); }
      } else if (candidates.length > 1) {
        problem = new PhotoError('Photo captured', 'CAPTURE_AMBIGUOUS', 'More than one camera file was found for the interrupted capture.');
      }
    }
  }
  if (uri) {
    const keepFailure = photo.failure?.step === 'Capture ticket';
    const restored: QueuedPhoto = { ...photo, state: keepFailure ? 'failed' : 'pending',
      failure: keepFailure ? photo.failure : undefined,
      native: { ...native, phase: 'review', filePath: uri, ticketPending: false } };
    return native.needsTicket && !keepFailure ? missingClock(restored) : restored;
  }
  return { ...photo, state: 'failed', failure: photo.failure ?? photoFailureRecord(problem),
    native: { ...native, ticketPending: false } };
}

function missingClock(photo: QueuedPhoto): QueuedPhoto {
  return { ...photo, state: 'failed', failure: photoFailureRecord(new PhotoError('Capture ticket', 'CAPTURE_CLOCK_MISSING',
    'The original capture time could not be verified. Your photo remains on this device.')) };
}

export const photoQueueStorage: PhotoQueueStorage = {
  async list(employeeId) {
    const folder = directory(employeeId);
    if (!folder.exists) return [];
    const photos = new Map<string, QueuedPhoto>();
    const files = folder.list().filter((file): file is File => file instanceof File && /\.(json|tmp|pending)$/.test(file.name));
    // The previous committed record wins if a subsequent metadata write was interrupted.
    for (const file of files.sort((a, b) => Number(b.extension === '.json') - Number(a.extension === '.json'))) {
      const id = file.name.slice(0, -file.extension.length);
      if (photos.has(id)) continue;
      const photo = await readJson<QueuedPhoto>(file);
      if (!photo?.capture || queuePhotoId(photo) !== id || !Number.isFinite(photo.order) ||
        (photo.employeeId && photo.employeeId !== employeeId)) continue;
      if (file.extension !== '.json' && !photo.native && !await completeJpeg(new File(folder, id + '.jpg'))) continue;
      photos.set(id, photo.employeeId ? photo : { ...photo, employeeId });
    }
    return [...photos.values()];
  },
  async beginCapture(employeeId, photo) {
    const folder = directory(employeeId);
    const latest = { ...photo, native: { ...photo.native!, phase: 'shutter' as const, cacheBaseline: cameraFiles().map((file) => file.name) } };
    await writePhoto(folder, latest);
    await marker().write(JSON.stringify({ employeeId, id: queuePhotoId(latest) }));
    return latest;
  },
  async recoverCaptures(employeeId) {
    const records = await photoQueueStorage.list(employeeId);
    for (let index = 0; index < records.length; index++) {
      const photo = records[index];
      if (!photo.native) continue;
      records[index] = await photoQueueStorage.recoverCapture!(employeeId, photo);
    }
    return records;
  },
  async recoverCapture(employeeId, photo) {
    const recovered = await recoverShutter(employeeId, photo);
    if (recovered !== photo) await writePhoto(directory(employeeId), recovered);
    return recovered;
  },
  async saveCapture(employeeId, id, uri) {
    return copyPhoto(uri, directory(employeeId), id + '.raw');
  },
  async put(employeeId, photo, source) {
    if (typeof source !== 'string' || !source.startsWith('file://')) throw new Error('Expected a local photo file');
    const folder = directory(employeeId);
    folder.create({ intermediates: true, idempotent: true });
    await copyPhoto(source, folder, queuePhotoId(photo));
    await writePhoto(folder, photo);
    return photo;
  },
  async update(employeeId, photo) {
    await writePhoto(directory(employeeId), photo);
  },
  async read(employeeId, id) {
    const image = new File(directory(employeeId), id + '.jpg');
    return image.size > 0 ? image.uri : null;
  },
  async remove(employeeId, id) {
    const folder = directory(employeeId);
    for (const suffix of ['.jpg', '.raw.jpg', '.copy', '.raw.copy', '.tmp', '.pending', '.json']) {
      const file = new File(folder, id + suffix);
      if (file.exists) file.delete();
    }
  },
};
