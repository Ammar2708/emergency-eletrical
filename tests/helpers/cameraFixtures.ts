import { expect, type Page } from '@playwright/test';

// A real video stream, with deterministic pixels. No file chooser is involved.
export async function cameraFixtures(page: Page) {
  await page.addInitScript(() => {
    const state = { calls: 0, mode: 'success', streams: [] as MediaStream[], constraints: [] as MediaStreamConstraints[], stampLines: [] as string[], release: null as (() => void) | null };
    Object.assign(window, { testCamera: state });
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      state.stampLines.push(text);
      if (maxWidth === undefined) fillText.call(this, text, x, y);
      else fillText.call(this, text, x, y, maxWidth);
    };
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: async (constraints: MediaStreamConstraints) => {
        state.calls++; state.constraints.push(constraints);
        if (state.mode === 'denied') throw new DOMException('Permission denied', 'NotAllowedError');
        if (state.mode === 'unavailable') throw new DOMException('No camera', 'NotFoundError');
        const canvas = document.createElement('canvas'); canvas.width = 2400; canvas.height = 1800;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#12213A'; context.fillRect(0, 0, 2400, 1800);
        context.fillStyle = '#F5B82E'; context.fillRect(300, 300, 900, 900);
        const stream = canvas.captureStream(5); state.streams.push(stream);
        if (state.mode === 'deferred') await new Promise<void>((resolve) => { state.release = resolve; });
        return stream;
      },
    } });
  });
}

export async function cameraPhoto(page: Page, type: 'BEFORE' | 'AFTER', use = true) {
  await page.getByRole('button', { name: `Add ${type === 'BEFORE' ? 'Before' : 'After'} photo`, exact: true }).click();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Capture photo', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Capture photo', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Captured photo preview', exact: true })).toBeVisible();
  if (use) await acceptCapturedPhoto(page);
}

export async function acceptCapturedPhoto(page: Page) {
  await page.getByRole('button', { name: 'Use photo', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
}
export type CameraProbe = {
  testCamera: { calls: number; mode: string; streams: MediaStream[]; constraints: MediaStreamConstraints[]; stampLines: string[]; release: (() => void) | null };
  testGeo: { mode: string; calls: number };
};
