import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { sendPhoto as nativeSendPhoto } from '../src/lib/photoTransport';

function loadModule<T>(file: string, globals: Record<string, unknown>): T {
  const compiled = ts.transpileModule(readFileSync(`src/lib/${file}.ts`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {} as T;
  runInNewContext(compiled, { exports, ...globals });
  return exports;
}

test('native transfer sends the document JPEG as raw binary and cancels at the 60 second deadline', async () => {
  let deadline: (() => void) | undefined;
  let delay = 0;
  const status = loadModule('photoStatus', {
    AbortController, require: () => ({ SafeError: Error }),
    setTimeout: (run: () => void, ms: number) => { deadline = run; delay = ms; },
    clearTimeout: () => { deadline = undefined; },
  });
  let calls = 0;
  let cancels = 0;
  let stall = false;
  const options = {
    endpoint: 'https://example.test/functions/v1/upload-task-photo',
    url: 'https://example.test/functions/v1/upload-task-photo?capture_id=fixture',
    headers: { 'Content-Type': 'image/jpeg', Authorization: 'Bearer fixture' },
    source: 'file:///documents/task-photo-queue/fixture.jpg',
    signal: new AbortController().signal,
    onProgress: (value: number) => progress.push(value),
  };
  const progress: number[] = [];
  const { sendPhoto } = loadModule<{ sendPhoto: typeof nativeSendPhoto }>('photoTransport', {
    require: (name: string) => name === '@/lib/photoStatus' ? status : {
      FileSystemSessionType: { FOREGROUND: 0 }, FileSystemUploadType: { BINARY_CONTENT: 0 },
      createUploadTask: (url: string, uri: string, config: unknown, onProgress: (event: unknown) => void) => {
        expect(url).toBe(options.url);
        expect(uri).toBe(options.source);
        expect(config).toEqual({ httpMethod: 'POST', uploadType: 0, sessionType: 0, headers: options.headers });
        calls++;
        return {
          uploadAsync: async () => {
            if (stall) return new Promise(() => {});
            onProgress({ totalBytesSent: 512, totalBytesExpectedToSend: 1024 });
            return { status: 200, body: '{"uploaded":true}' };
          },
          cancelAsync: () => { cancels++; return Promise.resolve(); },
        };
      },
    },
  });

  expect((await sendPhoto(options)).status).toBe(200);
  expect(progress).toEqual([50]);
  stall = true;
  const failure = sendPhoto(options).then(() => null, (error: { code: string }) => error.code);
  await expect.poll(() => calls).toBe(2);
  expect(delay).toBe(60_000);
  deadline?.();
  expect(await failure).toBe('UPLOAD_TIMEOUT');
  expect(cancels).toBe(1);
});
