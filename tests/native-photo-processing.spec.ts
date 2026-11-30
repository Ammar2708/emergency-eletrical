import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { photoDimensions } from '../src/lib/photoStamp';
import type { prepareNativePhoto } from '../src/lib/prepareNativePhoto';

function nativeCompressor(page: Page) {
  const files = new Map<string, number>();
  const attempts: { width: number; height: number; quality: number }[] = [];
  class File {
    constructor(readonly uri: string) {}
    get exists() { return files.has(this.uri); }
    get size() { return files.get(this.uri) ?? 0; }
    delete() { files.delete(this.uri); }
  }
  const ImageManipulator = { manipulate: () => {
    let size: { width: number; height: number };
    return {
      resize: (dimensions: typeof size) => { size = dimensions; },
      release() {},
      renderAsync: async () => ({
        release() {},
        saveAsync: async ({ format, compress, base64 }: { format: string; compress: number; base64?: boolean }) => {
          expect(format).toBe('jpeg');
          expect(base64).toBeUndefined();
          const options = { ...size, quality: compress };
          attempts.push(options);
          const length = await encodeJpeg(page, options);
          const uri = `file:///cache/output-${attempts.length}.jpg`;
          files.set(uri, length);
          return { uri, ...size };
        },
      }),
    };
  } };
  const compiled = ts.transpileModule(readFileSync('src/lib/prepareNativePhoto.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {} as { prepareNativePhoto: typeof prepareNativePhoto };
  const modules = {
    'expo-file-system': { File }, 'expo-image-manipulator': { ImageManipulator, SaveFormat: { JPEG: 'jpeg' } },
    '@/lib/photoStamp': { photoDimensions }, '@/lib/photoStatus': { PhotoError: Error },
  };
  runInNewContext(compiled, { exports, require: (name: keyof typeof modules) => modules[name] });
  return { prepare: exports.prepareNativePhoto, files, attempts };
}

function encodeJpeg(page: Page, size: { width: number; height: number; quality: number }) {
  // Chromium encodes real JPEGs as the test stand-in for the native module.
  return page.evaluate(({ width, height, quality }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(width, height);
    let state = 37;
    for (let i = 0; i < image.data.length; i += 4) {
      for (let color = 0; color < 3; color++) {
        state = (Math.imul(state, 1664525) + 1013904223) | 0;
        image.data[i + color] = state >>> 24;
      }
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return new Promise<number>((resolve) => canvas.toBlob((blob) => resolve(blob?.size ?? 0), 'image/jpeg', quality));
  }, size);
}

test('native processing fits a multi-MB portrait JPEG under the limit, with file-only output', async ({ page }) => {
  const { prepare, files, attempts } = nativeCompressor(page);
  expect(await encodeJpeg(page, { width: 3000, height: 4000, quality: 0.95 })).toBeGreaterThan(2_500_000);
  const result = await prepare('file:///cache/camera.jpg', 3000, 4000, 3 * 1024 * 1024);
  expect(result).toMatchObject({ width: 1200, height: 1600 });
  expect(files.get(result.uri)).toBeLessThan(2_500_000);
  expect(attempts[0].quality).toBe(0.8);

  const smaller = await prepare('file:///cache/camera.jpg', 3000, 4000, 200_000);
  expect(Math.max(smaller.width, smaller.height)).toBeLessThan(1600);
  expect(files.get(smaller.uri)).toBeLessThanOrEqual(200_000);
  expect(files.size).toBe(2);
});
