import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as status from '../src/lib/photoStatus';
import { queuePhotoId, type PhotoQueueStorage, type QueuedPhoto } from '../src/lib/photoQueueStorage.types';

const jpeg = Uint8Array.of(255, 216, 255, 224, 255, 217);
const employee = 'employee';
const id = '60000000-0000-4000-8000-000000000012';
const imageName = '60000000-0000-4000-8000-000000000099.jpg';
const cameraFile = 'file:///cache/Camera/' + imageName;
const directory = 'file:///documents/task-photo-queue/employee/';
const capture = { capture_id: id, captured_at: '2026-11-29T20:00:00.000Z', capture_lat: 25.2, capture_lng: 55.3,
  storage_path: 'employee/task/before-' + id + '.jpg', employee_name: 'Fixture' };
const photo: QueuedPhoto = { id, employeeId: employee, taskId: 'task', type: 'before', capture, order: 1, state: 'pending', attempts: 0 };
const draft: QueuedPhoto = { ...photo, native: { phase: 'shutter', ticketPending: true } };

function nativeQueue(files = new Map<string, Uint8Array | string>()) {
  const failures = new Set<string>();
  class Directory {
    readonly uri: string;
    constructor(base: string, ...parts: string[]) { this.uri = [base, ...parts].join('/') + '/'; }
    get exists() { return [...files.keys()].some((path) => path.startsWith(this.uri)); }
    create() {}
    list() { return [...files.keys()].filter((path) => path.startsWith(this.uri) && !path.slice(this.uri.length).includes('/')).map((uri) => new File(uri)); }
  }
  class File {
    uri: string;
    constructor(base: Directory | string, name?: string) { this.uri = typeof base === 'string' ? base : base.uri + name; }
    get name() { return this.uri.split('/').at(-1)!; }
    get extension() { return this.name.slice(this.name.lastIndexOf('.')); }
    get exists() { return files.has(this.uri); }
    get size() { return files.get(this.uri)?.length ?? 0; }
    async copy(target: File) {
      const value = files.get(this.uri);
      if (!value) throw new Error('Camera file is gone');
      if (failures.has(target.extension)) {
        files.set(target.uri, jpeg.subarray(0, 3));
        throw new Error('Device write failure');
      }
      files.set(target.uri, value);
    }
    async write(value: string) { files.set(this.uri, value); }
    async move(target: File) {
      if (failures.has(target.extension)) throw new Error('Device rename failure');
      if (!this.exists) throw new Error('Moved before write finished');
      files.set(target.uri, files.get(this.uri)!);
      files.delete(this.uri);
      this.uri = target.uri;
    }
    delete() { files.delete(this.uri); }
    async text() { return String(files.get(this.uri)); }
    async bytes() { return files.get(this.uri) as Uint8Array; }
  }
  const compiled = ts.transpileModule(readFileSync('src/lib/photoQueueStorage.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {} as { photoQueueStorage: PhotoQueueStorage };
  const modules = { 'expo-file-system': { Directory, File, Paths: { document: 'file:///documents', cache: 'file:///cache' } },
    './photoStatus': status, './photoQueueStorage.types': { queuePhotoId } };
  runInNewContext(compiled, { exports, require: (module: keyof typeof modules) => modules[module] });
  return { queue: exports.photoQueueStorage, files, failures };
}

test('an Android restart recovers a complete shutter file written before JS got the camera result', async () => {
  const { queue, files } = nativeQueue();
  const prior = 'file:///cache/Camera/60000000-0000-4000-8000-000000000098.jpg';
  files.set(prior, jpeg);
  await queue.beginCapture!(employee, draft);
  files.set(cameraFile, jpeg);
  const reboot = nativeQueue(files).queue;
  const [recovered] = await reboot.recoverCaptures!(employee);
  const raw = directory + id + '.raw.jpg';
  expect(recovered).toMatchObject({ ...photo, native: { phase: 'review', filePath: raw, ticketPending: false } });
  expect(recovered.native?.cacheBaseline).toEqual([prior.split('/').at(-1)]);
  files.delete(cameraFile);
  expect(files.get(raw)).toEqual(jpeg);
  expect(await reboot.list(employee)).toEqual([recovered]);
});

test('an interrupted native write keeps the original and its journal for a later retry', async () => {
  const { queue, files, failures } = nativeQueue();
  await queue.beginCapture!(employee, draft);
  files.set(cameraFile, jpeg);
  failures.add('.copy');
  const failure = await queue.saveCapture!(employee, id, cameraFile).catch((error: Error) => error.message);
  expect(failure).toBe('Device write failure');
  expect(files.get(cameraFile)).toEqual(jpeg);
  expect((await queue.list(employee))[0].native?.phase).toBe('shutter');
  const [recovered] = await nativeQueue(files).queue.recoverCaptures!(employee);
  expect(recovered.native?.filePath).toBe(directory + id + '.raw.jpg');
  expect(files.get(recovered.native!.filePath!)).toEqual(jpeg);
});

test('a staged upload survives restart with its failure state, attempt count and original capture metadata', async () => {
  const { queue, files } = nativeQueue();
  await queue.beginCapture!(employee, draft);
  files.set(cameraFile, jpeg);
  const filePath = await queue.saveCapture!(employee, id, cameraFile);
  await queue.put(employee, { ...photo, native: { phase: 'ready', filePath } }, cameraFile);
  const failed: QueuedPhoto = { ...photo, attempts: 2, state: 'failed', native: { phase: 'ready', filePath },
    failure: status.photoFailureRecord(new status.PhotoError('Uploading', 'HTTP_503', 'Try again.', 503)) };
  await queue.update(employee, failed);
  files.delete(cameraFile);
  const reboot = nativeQueue(files).queue;
  expect(await reboot.recoverCaptures!(employee)).toEqual([failed]);
  expect(await reboot.read(employee, id)).toBe(directory + id + '.jpg');
  expect(files.get(filePath)).toEqual(jpeg);
});

test('a complete legacy photo and a committed image with interrupted metadata remain readable', async () => {
  const { queue, files } = nativeQueue();
  files.set(directory + id + '.jpg', jpeg);
  files.set(directory + id + '.tmp', JSON.stringify(photo));
  files.set(directory + 'unfinished.json', '');
  expect(await queue.list(employee)).toEqual([photo]);
  files.delete(directory + id + '.tmp');
  files.set(directory + id + '.pending', JSON.stringify(photo));
  expect(await queue.list(employee)).toEqual([photo]);
});

test('restart resumes approved preparation and adopts a complete interrupted JPEG copy', async () => {
  const { queue, files } = nativeQueue();
  await queue.beginCapture!(employee, draft);
  files.set(cameraFile, jpeg);
  const filePath = await queue.saveCapture!(employee, id, cameraFile);
  await queue.update(employee, { ...photo, native: { phase: 'preparing', filePath, accepted: true, width: 1600, height: 1200 } });
  const [preparing] = await nativeQueue(files).queue.recoverCaptures!(employee);
  expect(preparing.native?.resumePreparation).toBe(true);
  files.set(directory + id + '.copy', jpeg);
  const reboot = nativeQueue(files).queue;
  const [ready] = await reboot.recoverCaptures!(employee);
  expect(ready).toMatchObject({ ...photo, native: { phase: 'ready', filePath } });
  expect(await reboot.read(employee, id)).toBe(directory + id + '.jpg');
  expect(files.get(filePath)).toEqual(jpeg);
});
