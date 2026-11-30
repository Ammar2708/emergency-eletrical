import { readFileSync, readdirSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { cameraFixtures, cameraPhoto, acceptCapturedPhoto, type CameraProbe } from './helpers/cameraFixtures';
import { taskFixtures, TASK_ID, photoDefaults } from './helpers/taskFixtures';
import { EMPLOYEE_ID } from './helpers/attendanceFixtures';
import { photoDimensions, photoStampLines } from '../src/lib/photoStamp';

test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

async function employeeTask(page: Page) {
  await cameraFixtures(page);
  const fixture = await taskFixtures(page, 'employee');
  fixture.state.tasks[0].status = 'in_progress';
  await fixture.signIn(); await page.goto(`/my-tasks/${TASK_ID}`);
  return fixture;
}

test('app has no gallery picker dependency, library launch or file input path', () => {
  function files(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]);
  }
  for (const path of [...files('app'), ...files('src'), 'package.json', 'app.config.ts', 'app.json']) {
    const source = readFileSync(path, 'utf8');
    expect(source, path).not.toMatch(/expo-image-picker|launchImageLibraryAsync|launchCameraAsync|showOpenFilePicker|FileReader/);
    expect(source, path).not.toMatch(/type\s*[=:]\s*["']file["']/);
  }
  const camera = readFileSync('src/components/tasks/TaskCamera.web.tsx', 'utf8');
  expect(camera).toContain('navigator.mediaDevices.getUserMedia');
  expect(camera).toContain("ideal: 'environment'");
  expect(camera).toContain('playsInline'); expect(camera).toContain('muted');
  const config = JSON.parse(readFileSync('app.json', 'utf8')).expo;
  expect(config.plugins.find((plugin: unknown) => Array.isArray(plugin) && plugin[0] === 'expo-camera')).toBeTruthy();
});

test('stamp uses supplied server time, employee identity, GPS and bounded image dimensions', () => {
  expect(photoDimensions(1800, 2400)).toEqual({ width: 1200, height: 1600 });
  expect(photoDimensions(640, 480)).toEqual({ width: 640, height: 480 });
  const lines = photoStampLines({ captured_at: '2026-11-25T12:34:56Z', employee_name: 'Alex Electrician', capture_lat: null, capture_lng: null, capture_id: 'capture', storage_path: 'path' });
  expect(lines).toEqual(['Emergency Electrical Service', 'Alex Electrician', expect.stringContaining('16:34:56'), 'location unavailable']);
  expect(lines[2]).toContain('2026');
});

test('web camera starts only on a tap, stamps server time and fresh GPS, retakes and stops tracks', async ({ page }) => {
  // Deliberately wrong phone clock; the stamp must retain the server's 2026 time.
  await page.clock.setFixedTime(new Date('2001-01-01T00:00:00Z'));
  const fixture = await employeeTask(page);
  await page.getByRole('button', { name: 'Add Before photo', exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as CameraProbe).testCamera.calls)).toBe(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  const geoBefore = await page.evaluate(() => (window as unknown as CameraProbe).testGeo.calls);
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Capture photo', exact: true })).toBeEnabled();
  expect(await page.locator('video').evaluate((video: HTMLVideoElement) => ({ inline: video.playsInline, muted: video.muted }))).toEqual({ inline: true, muted: true });
  await page.getByRole('button', { name: 'Capture photo', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Use photo', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use photo', exact: true })).toBeEnabled();
  const probe = await page.evaluate(() => {
    const { testCamera, testGeo } = window as unknown as CameraProbe;
    return { calls: testCamera.calls, lines: testCamera.stampLines, stopped: testCamera.streams.every((stream) => stream.getTracks().every((track) => track.readyState === 'ended')), geo: testGeo.calls, constraints: testCamera.constraints[0] };
  });
  expect(probe.constraints).toMatchObject({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  expect(probe.stopped).toBe(true); expect(probe.geo).toBeGreaterThan(geoBefore);
  expect(probe.lines).toEqual(['Emergency Electrical Service', 'Alex Electrician', expect.stringContaining('16:34:56'), 'GPS 25.250000, 55.350000']);
  expect(probe.lines[2]).toContain('2026'); expect(probe.lines[2]).not.toContain('2001');
  expect(fixture.calls('upload')).toHaveLength(0);
  await page.getByRole('button', { name: 'Retake', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Capture photo', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Capture photo', exact: true }).click();
  await acceptCapturedPhoto(page);
  await expect(page.getByText('BEFORE photo saved.', { exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: 'BEFORE task photo', exact: true })).toBeVisible();
  await expect(page.getByText(/Captured .*16:34:56/)).toBeVisible();
  expect(fixture.calls('sign')[0].body).toMatchObject({ expiresIn: 3600, paths: [fixture.state.photos[0].storage_path] });
  expect(fixture.state.calls.findIndex((call) => call.name === 'sign')).toBeGreaterThan(fixture.state.calls.findIndex((call) => call.name === 'metadata'));
  expect(fixture.calls('capture')).toHaveLength(2); expect(fixture.calls('upload')).toHaveLength(1);
  expect(fixture.calls('metadata')[0].body).toMatchObject({ p_capture_id: fixture.state.photos[0].capture_id, p_capture_lat: 25.25, p_capture_lng: 55.35 });
  expect(fixture.state.photos[0]).toMatchObject({ captured_at: '2026-11-25T12:34:56Z', source: 'camera', location_missing: false });
  const bytes = [...fixture.state.objects.values()][0];
  expect(bytes.includes(Buffer.from('Exif\0\0'))).toBe(false);
  const image = await page.evaluate(async (base64) => {
    const image = new Image(); image.src = `data:image/jpeg;base64,${base64}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    // The yellow brand letters are baked into the navy footer, not UI overlays.
    const footer = context.getImageData(0, 1000, 1600, 200).data;
    let gold = 0; for (let i = 0; i < footer.length; i += 4) if (footer[i] > 170 && footer[i + 1] > 100 && footer[i + 2] < 120) gold++;
    const badge = context.getImageData(1480, 1060, 80, 95).data;
    let red = 0; for (let i = 0; i < badge.length; i += 4) if (badge[i] > 160 && badge[i + 1] < 90 && badge[i + 2] < 90) red++;
    return { width: image.width, height: image.height, gold, red };
  }, bytes.toString('base64'));
  expect(image).toMatchObject({ width: 1600, height: 1200 }); expect(image.gold).toBeGreaterThan(30);
  expect(image.red).toBeGreaterThan(30);
});

for (const mode of ['denied', 'unavailable', 'unsupported']) {
  test(`camera ${mode} gives browser settings guidance without file fallback`, async ({ page }) => {
    const fixture = await employeeTask(page);
    await page.evaluate((mode) => {
      (window as unknown as CameraProbe).testCamera.mode = mode;
      if (mode === 'unsupported') Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
    }, mode);
    await page.getByRole('button', { name: 'Add Before photo', exact: true }).click();
    await page.getByRole('button', { name: 'Start camera', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Safari website settings or Chrome Site settings');
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /gallery|files/i })).toHaveCount(0);
    expect(fixture.calls('upload')).toHaveLength(0);
    await page.getByRole('button', { name: 'Close camera', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Complete task', exact: true })).toBeDisabled();
  });
}

test('closing the camera stops current and late permission streams', async ({ page }) => {
  const fixture = await employeeTask(page);
  for (const mode of ['success', 'deferred']) {
    await page.evaluate((mode) => { (window as unknown as CameraProbe).testCamera.mode = mode; }, mode);
    await page.getByRole('button', { name: 'Add Before photo', exact: true }).click();
    await page.getByRole('button', { name: 'Start camera', exact: true }).click();
    if (mode === 'success') await expect(page.getByRole('button', { name: 'Capture photo', exact: true })).toBeEnabled();
    else await expect.poll(() => page.evaluate(() => Boolean((window as unknown as CameraProbe).testCamera.release))).toBe(true);
    await page.getByRole('button', { name: 'Close camera', exact: true }).click();
    if (mode === 'deferred') {
      await page.getByRole('button', { name: 'Add Before photo', exact: true }).click();
      await page.getByRole('button', { name: 'Start camera', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText('CAMERA_BUSY');
      expect(await page.evaluate(() => (window as unknown as CameraProbe).testCamera.calls)).toBe(2);
      await page.getByRole('button', { name: 'Close camera', exact: true }).click();
    }
    await page.evaluate(() => (window as unknown as CameraProbe).testCamera.release?.());
    await expect.poll(() => page.evaluate(() => (window as unknown as CameraProbe).testCamera.streams.every((stream) => stream.getTracks().every((track) => track.readyState === 'ended')))).toBe(true);
  }
  expect(fixture.calls('capture')).toHaveLength(0); expect(fixture.calls('upload')).toHaveLength(0);
});

test('GPS denial permits a stamped photo and records the missing location flag', async ({ page }) => {
  const fixture = await employeeTask(page);
  await page.evaluate(() => { (window as unknown as CameraProbe).testGeo.mode = 'denied'; });
  await cameraPhoto(page, 'BEFORE', false);
  await expect(page.getByRole('alert')).toContainText('Location unavailable');
  expect(await page.evaluate(() => (window as unknown as CameraProbe).testCamera.stampLines)).toContain('location unavailable');
  await acceptCapturedPhoto(page);
  await expect(page.getByText('BEFORE photo saved.', { exact: true })).toBeVisible();
  expect(fixture.state.photos[0]).toMatchObject({ capture_lat: null, capture_lng: null, location_missing: true });
});

test('a missing capture RPC leaves the local preview and Retake visible', async ({ page }) => {
  const fixture = await employeeTask(page); fixture.state.captureFailure = true;
  await page.getByRole('button', { name: 'Add Before photo', exact: true }).click();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await page.getByRole('button', { name: 'Capture photo', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Ticket: The server is not updated for photos yet.');
  await expect(page.getByRole('alert')).toContainText('PGRST202');
  await expect(page.getByRole('img', { name: 'Captured photo preview', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use photo', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Retake', exact: true })).toBeEnabled();
  expect(fixture.calls('upload')).toHaveLength(0);
});

test('a blocked upload to a missing function identifies the upload step and keeps the queued photo', async ({ page }) => {
  const fixture = await employeeTask(page);
  fixture.state.failure = 'upload_missing';
  await cameraPhoto(page, 'BEFORE', false);
  await page.getByRole('button', { name: 'Use photo', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Live task camera' }).getByRole('alert')).toContainText(
    'Uploading: The server is not updated for photos yet. Ask the administrator to apply the latest database update. (NOT_FOUND, HTTP 404)',
  );
  expect(fixture.calls('metadata')).toHaveLength(0);
  fixture.state.failure = null;
  await page.getByRole('button', { name: 'Retry upload', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Live task camera' }).getByRole('status').filter({ hasText: 'Saved: Photo saved.' })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('img', { name: 'BEFORE task photo', exact: true })).toBeVisible();
});

test('a registration schema failure remains distinct from upload and can be retried without resending bytes', async ({ page }) => {
  const fixture = await employeeTask(page);
  fixture.state.failure = 'metadata_schema';
  await cameraPhoto(page, 'BEFORE', false);
  await page.getByRole('button', { name: 'Use photo', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Live task camera' });
  await expect(dialog.getByRole('alert')).toContainText('Registering: The server is not updated for photos yet.');
  await expect(dialog.getByRole('alert')).toContainText('42703');
  expect(fixture.calls('upload')).toHaveLength(1);
  fixture.state.failure = null;
  await dialog.getByRole('button', { name: 'Retry upload', exact: true }).click();
  await expect(dialog.getByText('Saved: Photo saved.', { exact: true })).toBeVisible();
  expect(fixture.calls('upload')).toHaveLength(1);
});

test('an upload configuration failure shows the right step and the queued photo can be retried', async ({ page }) => {
  const fixture = await employeeTask(page);
  fixture.state.failure = 'upload_config';
  await cameraPhoto(page, 'BEFORE', false);
  await page.getByRole('button', { name: 'Use photo', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Live task camera' });
  await expect(dialog.getByRole('alert')).toContainText(
    'Uploading: The photo service is not configured. Ask the administrator to check the upload function. (configuration_error, HTTP 503)',
  );
  await expect(dialog.getByRole('alert')).not.toContainText('private-upload-diagnostic');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { Object.assign(window, { photoDiagnosticCopy: JSON.parse(text) }); },
    } });
  });
  await dialog.getByRole('button', { name: 'Copy details' }).click();
  await expect(dialog.getByText('Details copied.')).toBeVisible();
  const copied = await page.evaluate(() => (window as unknown as { photoDiagnosticCopy: unknown }).photoDiagnosticCopy);
  expect(copied).toEqual({ step: 'Uploading', code: 'configuration_error', httpStatus: 503,
    time: expect.any(String), appVersion: expect.any(String), androidVersion: null });
  expect(fixture.calls('metadata')).toHaveLength(0);
  fixture.state.failure = null;
  await dialog.getByRole('button', { name: 'Retry upload', exact: true }).click();
  await expect(dialog.getByText('Saved: Photo saved.', { exact: true })).toBeVisible();
  const uploads = fixture.calls('upload');
  expect(uploads).toHaveLength(2);
  expect(uploads[1].body).toEqual(uploads[0].body);
});

test('an expired queued ticket renews automatically and registers the original capture', async ({ page }) => {
  const fixture = await employeeTask(page);
  fixture.state.failure = 'ticket_expired';
  await cameraPhoto(page, 'BEFORE');
  await expect(page.getByText('BEFORE photo saved.', { exact: true })).toBeVisible();
  const [capture] = fixture.state.captures.values();
  expect(fixture.calls('capture')).toHaveLength(1);
  expect(fixture.calls('renew').map(({ body }) => body)).toEqual([{ p_capture_id: capture.capture_id }]);
  expect(fixture.calls('upload').map(({ body }) => body.path)).toEqual([capture.storage_path, capture.storage_path]);
  expect(fixture.state.photos[0]).toMatchObject({ capture_id: capture.capture_id, captured_at: capture.captured_at });
});

test('a failed upload stays queued and resumes when the app comes back to the foreground', async ({ page }) => {
  const fixture = await employeeTask(page);
  fixture.state.failure = 'upload';
  await cameraPhoto(page, 'BEFORE', false);
  await page.getByRole('button', { name: 'Use photo', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('HTTP_500');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  fixture.state.failure = null;
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('dialog').getByText('Saved: Photo saved.', { exact: true })).toBeVisible();
  expect(fixture.calls('upload')).toHaveLength(2);
  expect(fixture.calls('metadata')).toHaveLength(1);
});

test('a preview that never starts playback reports a timeout and releases the camera', async ({ page }) => {
  const fixture = await employeeTask(page);
  await page.evaluate(() => { HTMLMediaElement.prototype.play = () => new Promise<void>(() => {}); });
  await page.getByRole('button', { name: 'Add Before photo', exact: true }).click();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Camera started: Waiting for the live preview.' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('VIDEO_TIMEOUT', { timeout: 12_000 });
  await expect(page.getByRole('button', { name: 'Try camera again', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => (window as unknown as CameraProbe).testCamera.streams.every(
    (stream) => stream.getTracks().every((track) => track.readyState === 'ended'),
  ))).toBe(true);
  expect(fixture.calls('capture')).toHaveLength(0);
});

test('native Chrome media stream on localhost reaches the thumbnail through coded camera stages', async ({ page }) => {
  const fixture = await taskFixtures(page, 'employee');
  fixture.state.tasks[0].status = 'in_progress';
  await fixture.signIn();
  await page.goto(`/my-tasks/${TASK_ID}`);
  expect(await page.evaluate(() => window.isSecureContext)).toBe(true);
  await cameraPhoto(page, 'BEFORE', false);
  await expect(page.getByRole('status').filter({ hasText: 'Capture ticket: Ready.' })).toBeVisible();
  for (const step of ['Camera permission', 'Camera started', 'Photo captured', 'Capture ticket']) {
    await expect(page.getByText(`${step} · Done`, { exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Use photo', exact: true }).click();
  await expect(page.getByText('Uploading · Done', { exact: true })).toBeVisible();
  await expect(page.getByText('Saved · Done', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('img', { name: 'BEFORE task photo', exact: true })).toBeVisible();
  expect(fixture.calls('capture')).toHaveLength(1);
  expect(fixture.calls('upload')).toHaveLength(1);
  expect(fixture.calls('metadata')).toHaveLength(1);
});

test('registration leaves the queued thumbnail on disk until the gallery confirms it, including after reload', async ({ page }) => {
  const fixture = await employeeTask(page);
  fixture.state.omitSavedPhotosFromList = true;
  await cameraPhoto(page, 'BEFORE', false);
  await page.getByRole('button', { name: 'Use photo', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Live task camera' });
  await expect(dialog.getByRole('alert')).toContainText('PHOTO_LIST_PENDING');
  await expect(dialog.getByRole('img', { name: 'Before queued photo' })).toBeVisible();
  await expect(dialog.getByText('Saved: Photo saved.', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  const gallery = page.getByLabel('Before gallery', { exact: true });
  await expect(gallery.getByRole('img', { name: 'Before queued photo' })).toBeVisible();
  await expect(gallery.getByRole('img', { name: 'BEFORE task photo', exact: true })).toHaveCount(0);
  fixture.state.omitSavedPhotosFromList = false;
  await expect(gallery.getByRole('img', { name: 'BEFORE task photo', exact: true })).toHaveCount(1, { timeout: 12000 });
  await expect(gallery.getByRole('img', { name: 'Before queued photo' })).toHaveCount(0);
  expect(fixture.calls('upload')).toHaveLength(1);
  expect(fixture.calls('metadata')).toHaveLength(1);
});

test('the task gallery merges saved and failed photos and removal requires confirmation', async ({ page }) => {
  const fixture = await employeeTask(page);
  await cameraPhoto(page, 'BEFORE');
  const gallery = page.getByLabel('Before gallery', { exact: true });
  await expect(gallery.getByRole('img', { name: 'BEFORE task photo', exact: true })).toBeVisible();
  fixture.state.failure = 'upload_config';
  await cameraPhoto(page, 'BEFORE');
  await expect(gallery.getByRole('img', { name: 'Before queued photo' })).toBeVisible();
  await expect(gallery.getByText('Failed', { exact: true })).toBeVisible();
  await expect(gallery.getByText('Saved', { exact: true })).toBeVisible();
  await expect(gallery.getByRole('button', { name: 'Retry upload' })).toBeVisible();
  await gallery.getByRole('button', { name: 'Remove photo', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Remove this pending photo?' });
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(gallery.getByRole('img', { name: 'Before queued photo' })).toBeVisible();
  expect(fixture.calls('cancelPhoto')).toHaveLength(0);
  await gallery.getByRole('button', { name: 'Remove photo', exact: true }).click();
  await confirm.getByRole('button', { name: 'Confirm removal', exact: true }).click();
  await expect(gallery.getByRole('img', { name: 'Before queued photo' })).toHaveCount(0);
  await expect(gallery.getByRole('img', { name: 'BEFORE task photo', exact: true })).toHaveCount(1);
  expect(fixture.calls('cancelPhoto')).toHaveLength(1);
});

test('a signed URL error can be retried without uploading the saved photo again', async ({ page }) => {
  const fixture = await employeeTask(page);
  fixture.state.failure = 'signed';
  await cameraPhoto(page, 'BEFORE');
  await expect(page.getByRole('alert')).toContainText('The BEFORE photo preview could not be loaded');
  fixture.state.failure = null;
  await page.getByRole('button', { name: 'Retry BEFORE photo preview', exact: true }).click();
  await expect(page.getByRole('img', { name: 'BEFORE task photo', exact: true })).toBeVisible();
  expect(fixture.calls('upload')).toHaveLength(1);
  expect(fixture.calls('metadata')).toHaveLength(1);
  expect(fixture.calls('sign')).toHaveLength(2);
});

test('owner sees capture time, Maps location and a no-location warning under photos', async ({ page }) => {
  const capturedJpeg = Buffer.from(await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]), 'base64');
  const fixture = await taskFixtures(page);
  for (const type of ['before', 'after'] as const) fixture.state.photos.push({
    ...photoDefaults, id: `${type}-photo`, task_id: TASK_ID, type, storage_path: `${EMPLOYEE_ID}/${TASK_ID}/${type}.jpg`, uploaded_at: '2026-11-25T12:35:00Z',
    captured_at: '2026-11-25T12:34:56Z', capture_id: `${type}-capture`, source: 'camera', capture_lat: type === 'before' ? 25.25 : null, capture_lng: type === 'before' ? 55.35 : null, location_missing: type === 'after',
  });
  for (const photo of fixture.state.photos) fixture.state.objects.set(photo.storage_path, capturedJpeg);
  const [before] = fixture.state.photos;
  fixture.state.photos.push({ ...before, id: 'removed-photo', position: 2,
    storage_path: before.storage_path.replace('before.jpg', 'removed-before.jpg'),
    deleted_at: '2026-11-25T15:00:00Z', deleted_by: EMPLOYEE_ID, deleted_by_name: 'Alex Electrician' });
  await fixture.signIn(); await page.goto(`/tasks/${TASK_ID}`);
  await expect(page.getByRole('img', { name: 'BEFORE task photo', exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: 'AFTER task photo', exact: true })).toBeVisible();
  await expect(page.getByText(/Captured .*16:34:56.*Source: camera/)).toHaveCount(2);
  const maps = page.getByRole('link', { name: 'Open BEFORE capture location in Google Maps', exact: true });
  await expect(maps).toBeVisible();
  await page.context().route('https://www.google.com/maps/**', (route) => route.fulfill({ body: 'Maps destination' }));
  const popup = page.waitForEvent('popup'); await maps.click();
  const opened = await popup; await opened.waitForURL('**/maps/search/**'); expect(opened.url()).toContain('query=25.25,55.35'); await opened.close();
  await expect(page.getByRole('alert').filter({ hasText: 'No location' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Audit', exact: true })).toBeVisible();
  await expect(page.getByText(/Before photo removed by Alex Electrician/)).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download all photos', exact: true }).click();
  const zip = await download;
  expect(zip.suggestedFilename()).toBe(`task-${TASK_ID}-photos.zip`);
  const bytes = readFileSync(await zip.path());
  expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
  expect(bytes.readUInt16LE(bytes.length - 12)).toBe(2);
  expect(bytes.includes(Buffer.from('before/01.jpg'))).toBe(true);
  expect(bytes.includes(Buffer.from('after/01.jpg'))).toBe(true);
  expect(fixture.calls('sign').at(-1)?.body).toMatchObject({ expiresIn: 3600,
    paths: fixture.state.photos.slice(0, 2).map((photo) => photo.storage_path) });
});

test('captures multiple photos in both sets and renumbers the grid after a removal', async ({ page }) => {
  const fixture = await employeeTask(page);
  await expect(page.getByText('Add at least 1 Before photo')).toBeVisible();
  await expect(page.getByText('Add at least 1 After photo')).toBeVisible();
  await cameraPhoto(page, 'BEFORE', false);
  await page.getByRole('button', { name: 'Use photo', exact: true }).click();
  await page.getByRole('button', { name: 'Add another photo', exact: true }).click();
  await page.getByRole('button', { name: 'Capture photo', exact: true }).click();
  await acceptCapturedPhoto(page);
  const before = page.getByLabel('Before gallery');
  const after = page.getByLabel('After gallery');
  await expect(before.getByText('2 of 10')).toBeVisible();
  await expect(before.getByRole('button', { name: 'Open Before 2/2', exact: true })).toBeVisible();
  await cameraPhoto(page, 'AFTER', false);
  await page.getByRole('button', { name: 'Use photo', exact: true }).click();
  await page.getByRole('button', { name: 'Add another photo', exact: true }).click();
  await page.getByRole('button', { name: 'Capture photo', exact: true }).click();
  await acceptCapturedPhoto(page);
  await expect(after.getByText('2 of 10')).toBeVisible();
  await before.getByRole('button', { name: 'Open Before 1/2', exact: true }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Remove this photo?' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm removal', exact: true }).click();
  await expect(before.getByText('1 of 10')).toBeVisible();
  expect(fixture.state.photos[0].deleted_at).toBeTruthy();
  expect(fixture.state.objects.has(fixture.state.photos[0].storage_path)).toBe(true);
  await page.getByRole('button', { name: 'Complete task', exact: true }).click();
  await expect(page.getByText('Task completed.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add Before photo', exact: true })).toHaveCount(0);
  await before.getByRole('button', { name: 'Open Before 1/1', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
});

test('the employee gallery disables captures when a set reaches its server limit', async ({ page }) => {
  const fixture = await employeeTask(page);
  fixture.state.photoLimit = 1;
  await page.getByRole('button', { name: 'Refresh photos' }).click();
  await expect(page.getByLabel('Before gallery').getByText('0 of 1')).toBeVisible();
  await cameraPhoto(page, 'BEFORE', false);
  await page.getByRole('button', { name: 'Use photo', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add another photo' })).toBeDisabled();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add Before photo' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Add After photo' })).toBeEnabled();
});

test('offline photos survive a reload and resume in shutter order with their original capture times', async ({ page }) => {
  const fixture = await employeeTask(page);
  await expect(page.getByText('0 of 10', { exact: true })).toHaveCount(2);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    window.dispatchEvent(new Event('offline'));
  });
  fixture.state.captureOffline = true;
  await cameraPhoto(page, 'BEFORE', false);
  await page.getByRole('button', { name: 'Use photo', exact: true }).click();
  await page.getByRole('button', { name: 'Add another photo', exact: true }).click();
  await page.getByRole('button', { name: 'Capture photo', exact: true }).click();
  await acceptCapturedPhoto(page);
  await cameraPhoto(page, 'AFTER');
  await expect(page.getByText('Queued for upload', { exact: true })).toHaveCount(3);
  expect(fixture.calls('upload')).toHaveLength(0);
  await page.addInitScript(() => Object.defineProperty(navigator, 'onLine', { configurable: true, value: false }));
  await page.reload();
  await expect(page.getByText('Queued for upload', { exact: true })).toHaveCount(3);
  fixture.state.captureOffline = false;
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    window.dispatchEvent(new Event('online'));
  });
  await expect(page.getByRole('button', { name: 'Complete task', exact: true })).toBeEnabled();
  const issued = fixture.calls('capture').filter(({ body }) => body.p_clock_id);
  expect(issued.map(({ body }) => body.p_type)).toEqual(['before', 'before', 'after']);
  expect(fixture.state.photos.map((photo) => photo.capture_id)).toEqual(issued.map(({ body }) => body.p_capture_id));
  expect(fixture.state.photos.every((photo) => photo.capture_time_estimated)).toBe(true);
  expect(fixture.state.photos.map((photo) => Date.parse(photo.captured_at!))).toEqual(
    issued.map(({ body }) => Date.parse('2026-11-25T12:34:56Z') + Number(body.p_elapsed_ms)),
  );
});

