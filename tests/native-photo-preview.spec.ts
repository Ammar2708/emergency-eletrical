import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { photoDeadline, PhotoError } from '../src/lib/photoStatus';

type LoadPreview = typeof import('../src/lib/taskPhotoPreview').loadTaskPhotoPreview;

test('the native gallery renders a downloaded private photo from app cache and removes it when released', async () => {
  const signedUrl = 'https://workforce.example/private-preview';
  const downloads: string[] = [];
  let removed = false;
  class File {
    readonly uri = 'file:///app-cache/task-photo-preview-fixture.jpg';
    size = 0;
    exists = false;
    static async downloadFileAsync(url: string, destination: File, options: { signal: AbortSignal }) {
      options.signal.throwIfAborted();
      downloads.push(url);
      destination.size = 24;
      destination.exists = true;
    }
    delete() { this.exists = false; removed = true; }
  }
  const code = ts.transpileModule(readFileSync('src/lib/taskPhotoPreview.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {} as { loadTaskPhotoPreview: LoadPreview };
  runInNewContext(code, {
    exports,
    require: (name: string) => name === 'expo-crypto' ? { randomUUID: () => 'fixture' }
      : name === 'expo-file-system' ? { File, Paths: { cache: 'file:///app-cache' } }
        : { photoDeadline, PhotoError },
  });
  const preview = await exports.loadTaskPhotoPreview(signedUrl, new AbortController().signal);
  expect(downloads).toEqual([signedUrl]);
  expect(preview.uri).toBe('file:///app-cache/task-photo-preview-fixture.jpg');
  expect(removed).toBe(false);
  preview.dispose();
  expect(removed).toBe(true);
});
