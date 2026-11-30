import { SafeError } from '@/lib/SafeError';
import { PHOTO_QUEUE_LIMIT, type PhotoQueueStorage, type QueuedPhoto } from './photoQueueStorage.types';

type PhotoRecord = { key: string; employeeId: string; photo: QueuedPhoto };
const queueChannel = (employeeId: string) => 'workforce-task-photo-queue-' + employeeId;

function notify(employeeId: string) {
  if (typeof BroadcastChannel !== 'function') return;
  const channel = new BroadcastChannel(queueChannel(employeeId));
  channel.postMessage(null);
  channel.close();
}

async function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('workforce-photo-queue', 1);
    let failed = false;
    const timer = setTimeout(() => fail(new SafeError('Opening the photo queue timed out. Close other tabs of this app and try again.')), 10_000);
    const fail = (error: unknown) => { failed = true; clearTimeout(timer); reject(error); };
    request.onupgradeneeded = () => {
      request.result.createObjectStore('photos', { keyPath: 'key' }).createIndex('employeeId', 'employeeId');
      request.result.createObjectStore('bytes');
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      if (failed) request.result.close();
      else resolve(request.result);
    };
    request.onerror = () => fail(request.error);
    request.onblocked = () => fail(new SafeError('Close other tabs of this app, then reload to open the photo queue.'));
  });
}

async function access<T>(names: string[], mode: IDBTransactionMode, run: (tx: IDBTransaction) => IDBRequest<T>) {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(names, mode);
      const request = run(transaction);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? request.error);
    });
  } finally { db.close(); }
}

export const photoQueueStorage: PhotoQueueStorage = {
  async list(employeeId) {
    const records: PhotoRecord[] = await access(['photos'], 'readonly', (tx) => tx.objectStore('photos').index('employeeId').getAll(employeeId));
    return records.map(({ photo }) => photo.employeeId ? photo : { ...photo, employeeId });
  },
  async put(employeeId, photo, bytes) {
    if (typeof bytes === 'string') throw new Error('Expected browser photo bytes');
    const db = await database();
    try {
      const saved = await new Promise<QueuedPhoto>((resolve, reject) => {
        const tx = db.transaction(['photos', 'bytes'], 'readwrite');
        const store = tx.objectStore('photos');
        let result = photo;
        let full = false;
        const request = store.index('employeeId').getAll(employeeId);
        request.onsuccess = () => {
          const records = request.result as PhotoRecord[];
          if (records.length >= PHOTO_QUEUE_LIMIT) { full = true; tx.abort(); return; }
          const lastOrder = Math.max(0, ...records.map((record) => record.photo.order));
          result = { ...photo, order: Math.max(lastOrder + 1, photo.order) };
          const key = employeeId + '/' + photo.capture.capture_id;
          store.add({ key, employeeId, photo: result } satisfies PhotoRecord);
          tx.objectStore('bytes').add(bytes, key);
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(full ? new SafeError('The photo queue is full. Upload queued photos first.') : tx.error);
      });
      notify(employeeId);
      return saved;
    } finally { db.close(); }
  },
  async read(employeeId, id) {
    return access(['bytes'], 'readonly', (tx) => tx.objectStore('bytes').get(employeeId + '/' + id));
  },
  async update(employeeId, photo) {
    await access(['photos'], 'readwrite', (tx) => {
      const key = employeeId + '/' + photo.capture.capture_id;
      return tx.objectStore('photos').put({ key, employeeId, photo } satisfies PhotoRecord);
    });
    notify(employeeId);
  },
  async remove(employeeId, id) {
    await access(['photos', 'bytes'], 'readwrite', (tx) => {
      const key = employeeId + '/' + id;
      tx.objectStore('bytes').delete(key);
      return tx.objectStore('photos').delete(key);
    });
    notify(employeeId);
  },
  watch(employeeId, change) {
    if (typeof BroadcastChannel !== 'function') return () => {};
    const channel = new BroadcastChannel(queueChannel(employeeId));
    channel.onmessage = change;
    return () => channel.close();
  },
  exclusive(employeeId, action) {
    return navigator.locks ? navigator.locks.request(queueChannel(employeeId), action) : action();
  },
};

