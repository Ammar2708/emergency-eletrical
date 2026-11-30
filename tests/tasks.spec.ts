import { expect, test } from '@playwright/test';
import { extractMapsCoordinates, validateTask } from '../src/lib/taskForms';
import { taskFixtures, TASK_ID, OTHER_EMPLOYEE_ID, photoDefaults } from './helpers/taskFixtures';
import { EMPLOYEE_ID } from './helpers/attendanceFixtures';
import { cameraFixtures, cameraPhoto } from './helpers/cameraFixtures';
import { ADDRESS_SEARCH } from '../src/config/company';

test('Google Maps parser prefers the destination pin, handles query/zero/south-west coords and explains short links', () => {
  expect(extractMapsCoordinates('https://www.google.com/maps/place/Site/@25.1,55.1,14z/data=!3d25.2!4d55.3')).toEqual({ lat: 25.2, lng: 55.3, approximate: false });
  expect(extractMapsCoordinates('https://maps.google.com/?q=-33.8688%2C151.2093')).toEqual({ lat: -33.8688, lng: 151.2093, approximate: false });
  expect(extractMapsCoordinates('https://www.google.com/maps/dir/?api=1&destination=0,-0.5')).toMatchObject({ lat: 0, lng: -0.5 });
  expect(() => extractMapsCoordinates('https://maps.app.goo.gl/short')).toThrow('short Maps link');
  expect(() => extractMapsCoordinates('https://example.com/?q=25,55')).toThrow('Google Maps');
  expect(() => extractMapsCoordinates('https://www.google.com/maps?q=91,55')).toThrow('invalid coordinates');
});

test('destination validation requires a selected address and invalidates edited or invalid selections', () => {
  const form = { title: 'Test task', description: '', assignedTo: EMPLOYEE_ID, address: '', destination: null };
  expect(validateTask(form)).toMatchObject({ dest_address: null, dest_lat: null, dest_lng: null });
  const destination = { label: 'Selected address', lat: 0, lng: -0.5 };
  expect(validateTask({ ...form, address: destination.label, destination })).toMatchObject({ dest_address: destination.label, dest_lat: 0, dest_lng: -0.5 });
  expect(() => validateTask({ ...form, address: 'Jumeirah, Dubai' })).toThrow('Please choose an address from the list');
  expect(() => validateTask({ ...form, address: 'Edited address', destination })).toThrow('Please choose an address from the list');
  expect(() => validateTask({ ...form, address: destination.label, destination: { ...destination, lat: 91 } })).toThrow('Please choose an address from the list');
});

test('owner creates a task with a selected address, nearest estimates, active assignment and duplicate-submit protection', async ({ page }) => {
  const fixture = await taskFixtures(page);
  await fixture.signIn();
  await page.getByRole('tab', { name: 'Tasks', exact: true }).click();
  await page.getByRole('button', { name: 'Create task', exact: true }).click();
  await page.getByRole('button', { name: 'Create task', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('task title');
  await page.getByRole('textbox', { name: 'Task title', exact: true }).fill('Restore power');
  await page.getByRole('textbox', { name: 'Description', exact: true }).fill('Inspect, isolate and replace the damaged breaker.');
  await expect(page.getByRole('textbox', { name: 'Google Maps link', exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Latitude', exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Longitude', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Extract coordinates', exact: true })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Site address', exact: true }).fill('Jumeirah');
  await page.getByRole('button', { name: 'Use address Jumeirah, Dubai', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Site address', exact: true })).toHaveValue('Jumeirah, Dubai');
  await expect(page.getByText('5 min · 2.0 km · estimated', { exact: true })).toBeVisible();
  const nearest = page.getByRole('radio', { name: 'Assign Alex Electrician', exact: true }).first();
  await nearest.click();
  let release!: () => void; fixture.state.gate = new Promise<void>((resolve) => { release = resolve; });
  const create = page.getByRole('button', { name: 'Create task', exact: true });
  await create.click(); await expect(create).toBeDisabled(); await create.dispatchEvent('click');
  await expect.poll(() => fixture.calls('create').length).toBe(1); release();
  await expect(page.getByRole('heading', { name: 'Restore power', exact: true })).toBeVisible();
  expect(fixture.calls('create')[0].body).toEqual({ title: 'Restore power', description: 'Inspect, isolate and replace the damaged breaker.', assigned_to: EMPLOYEE_ID, dest_address: 'Jumeirah, Dubai', dest_lat: 25.21, dest_lng: 55.31 });
  await expect(page.getByRole('link', { name: 'Open destination in Google Maps' })).toBeVisible();
  await page.screenshot({ path: 'test-results/owner-task-mobile.png', fullPage: true });
});

test('typing an address requires selection and editing a selection cannot save stale coordinates', async ({ page }) => {
  const fixture = await taskFixtures(page); await fixture.signIn();
  await page.goto('/tasks/new');
  await page.getByRole('textbox', { name: 'Task title', exact: true }).fill('Check destination');
  await page.getByRole('textbox', { name: 'Site address', exact: true }).fill('Jumeirah, Dubai');
  await page.getByRole('radio', { name: 'Assign Alex Electrician', exact: true }).last().click();
  const create = page.getByRole('button', { name: 'Create task', exact: true });
  await create.click();
  await expect(page.getByRole('alert')).toContainText('Please choose an address from the list');
  expect(fixture.calls('create')).toHaveLength(0);

  const address = page.getByRole('textbox', { name: 'Site address', exact: true });
  await page.getByRole('button', { name: 'Use address Jumeirah, Dubai', exact: true }).click();
  await address.fill('Changed address');
  await create.click();
  await expect(page.getByRole('alert')).toContainText('Please choose an address from the list');
  expect(fixture.calls('create')).toHaveLength(0);

  fixture.state.addressSuggestions = [{ label: 'New address, Dubai', lat: 25.22, lng: 55.32 }];
  await address.fill('New address');
  await page.getByRole('button', { name: 'Use address New address, Dubai', exact: true }).click();
  await create.click();
  await expect(page.getByRole('heading', { name: 'Check destination', exact: true })).toBeVisible();
  expect(fixture.calls('create')).toHaveLength(1);
  expect(fixture.calls('create')[0].body).toMatchObject({ dest_address: 'New address, Dubai', dest_lat: 25.22, dest_lng: 55.32 });
});

test('address search starts at 3 characters, debounces 400ms, limits suggestions and supports keyboard selection', async ({ page }) => {
  const fixture = await taskFixtures(page); await fixture.signIn(); await page.goto('/tasks/new');
  fixture.state.addressSuggestions = Array.from({ length: 7 }, (_, index) => ({ label: `Dubai address ${index}`, lat: 25.2, lng: 55.3 }));
  await page.clock.install({ time: new Date('2026-11-25T08:00:00Z') });
  await page.clock.pauseAt(new Date('2026-11-25T08:00:10Z'));
  const address = page.getByRole('textbox', { name: 'Site address', exact: true });
  await address.fill('Du'); await page.clock.runFor(500);
  expect(fixture.calls('address')).toHaveLength(0);
  await address.fill('Dub'); await page.clock.runFor(150);
  await address.fill('Dubai'); await page.clock.runFor(399);
  expect(fixture.calls('address')).toHaveLength(0);
  await page.clock.runFor(1);
  await expect.poll(() => fixture.calls('address').length).toBe(1);
  expect(fixture.calls('address')[0].body).toMatchObject({ query: 'Dubai', ...ADDRESS_SEARCH });
  expect(typeof fixture.calls('address')[0].body.session_token).toBe('string');
  await expect(page.getByRole('button', { name: /^Use address / })).toHaveCount(6);
  await page.getByRole('button', { name: 'Use address Dubai address 4', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/task-address-dropdown-mobile.png', fullPage: true });
  await expect(page.getByText('Address data © OpenStreetMap contributors', { exact: true })).toBeVisible();
  await address.press('ArrowUp'); await address.press('Enter');
  await expect(address).toHaveValue('Dubai address 5');
  await expect(page.getByRole('button', { name: /^Use address / })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/task-address-selected-mobile.png', fullPage: true });
});

test('editing the query aborts the old request and keeps only current suggestions', async ({ page }) => {
  const fixture = await taskFixtures(page); await fixture.signIn(); await page.goto('/tasks/new');
  let release!: () => void;
  fixture.state.addressGate = new Promise<void>((resolve) => { release = resolve; });
  fixture.state.addressSuggestions = [{ label: 'Old Dubai address', lat: 25.1, lng: 55.1 }];
  const address = page.getByRole('textbox', { name: 'Site address', exact: true });
  await address.fill('Old address');
  await expect.poll(() => fixture.calls('address').length).toBe(1);
  const cancelled = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/search-address') && request.postDataJSON()?.query === 'Old address');
  fixture.state.addressGate = null;
  fixture.state.addressSuggestions = [{ label: 'Current Dubai address', lat: 25.2, lng: 55.2 }];
  try {
    await address.fill('Current address');
    expect((await cancelled).failure()?.errorText).toMatch(/ABORTED|cancelled/i);
    await expect(page.getByRole('button', { name: 'Use address Current Dubai address', exact: true })).toBeVisible();
  } finally { release(); }
  await expect(page.getByRole('button', { name: 'Use address Old Dubai address', exact: true })).toHaveCount(0);
});

test('out-of-order responses cannot overwrite the current results even when transport ignores cancellation', async ({ page }) => {
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return originalFetch(input, url.endsWith('/search-address') ? { ...init, signal: undefined } : init);
    };
  });
  const fixture = await taskFixtures(page); await fixture.signIn(); await page.goto('/tasks/new');
  let release!: () => void;
  fixture.state.addressGate = new Promise<void>((resolve) => { release = resolve; });
  fixture.state.addressSuggestions = [{ label: 'Late old result', lat: 25.1, lng: 55.1 }];
  const address = page.getByRole('textbox', { name: 'Site address', exact: true });
  await address.fill('Old address');
  await expect(page.getByText('Searching...', { exact: true })).toBeVisible();
  await expect.poll(() => fixture.calls('address').length).toBe(1);
  fixture.state.addressGate = null;
  fixture.state.addressSuggestions = [{ label: 'Current result', lat: 0, lng: -0.5 }];
  try {
    await address.fill('Current address');
    await expect(page.getByRole('button', { name: 'Use address Current result', exact: true })).toBeVisible();
    const lateResponse = page.waitForResponse((response) => response.url().endsWith('/search-address') && response.request().postDataJSON().query === 'Old address');
    release(); await lateResponse;
    await expect(page.getByRole('button', { name: 'Use address Current result', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use address Late old result', exact: true })).toHaveCount(0);
    await address.press('Escape');
    await expect(page.getByRole('list', { name: 'Address suggestions' })).toHaveCount(0);
    await expect(page.getByText('Address data © OpenStreetMap contributors', { exact: true })).toHaveCount(0);
  } finally { release(); }
});

test('selected location has a Maps link and Clear removes its address and coordinates', async ({ page }) => {
  const fixture = await taskFixtures(page); await fixture.signIn(); await page.goto('/tasks/new');
  const address = page.getByRole('textbox', { name: 'Site address', exact: true });
  await address.fill('Dubai');
  await page.getByRole('button', { name: 'Use address Jumeirah, Dubai', exact: true }).click();
  await expect(page.getByText('Location selected', { exact: true })).toBeVisible();
  await page.context().route('https://www.google.com/maps/**', (route) => route.fulfill({ contentType: 'text/html', body: 'Map destination' }));
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'Open selected location in Google Maps' }).click();
  const popup = await popupPromise;
  expect(popup.url()).toContain('query=25.21,55.31'); await popup.close();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(address).toHaveValue('');
  await expect(page.getByText('Location selected', { exact: true })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Task title', exact: true }).fill('Cleared destination');
  await page.getByRole('radio', { name: 'Assign Alex Electrician', exact: true }).last().click();
  await page.getByRole('button', { name: 'Create task', exact: true }).click();
  await expect.poll(() => fixture.calls('create').length).toBe(1);
  expect(fixture.calls('create')[0].body).toMatchObject({ dest_address: null, dest_lat: null, dest_lng: null });
});

for (const fallback of ['coordinates', 'maps'] as const) {
  test(`owner can use the ${fallback} fallback without an address search`, async ({ page }) => {
    const fixture = await taskFixtures(page); await fixture.signIn(); await page.goto('/tasks/new');
    await page.getByRole('textbox', { name: 'Task title', exact: true }).fill('Fallback job');
    await page.getByRole('button', { name: 'Use a Google Maps link or coordinates', exact: true }).click();
    await page.getByRole('textbox', { name: 'Site address (optional)', exact: true }).fill('Manual site');
    if (fallback === 'coordinates') {
      await page.getByRole('textbox', { name: 'Latitude', exact: true }).fill('0');
      await page.getByRole('textbox', { name: 'Longitude', exact: true }).fill('-0.5');
      await page.getByRole('button', { name: 'Use coordinates', exact: true }).click();
    } else {
      await page.getByRole('textbox', { name: 'Google Maps link', exact: true }).fill('https://www.google.com/maps?q=0,-0.5');
      await page.getByRole('button', { name: 'Extract coordinates', exact: true }).click();
    }
    await expect(page.getByText('Location selected', { exact: true })).toBeVisible();
    await page.getByRole('radio', { name: 'Assign Alex Electrician', exact: true }).last().click();
    await page.getByRole('button', { name: 'Create task', exact: true }).click();
    await expect.poll(() => fixture.calls('create').length).toBe(1);
    expect(fixture.calls('create')[0].body).toMatchObject({ dest_address: 'Manual site', dest_lat: 0, dest_lng: -0.5 });
    expect(fixture.calls('address')).toHaveLength(0);
  });
}

test('no address matches gives helpful guidance and permits a new search', async ({ page }) => {
  const fixture = await taskFixtures(page); fixture.state.addressSuggestions = []; await fixture.signIn(); await page.goto('/tasks/new');
  const address = page.getByRole('textbox', { name: 'Site address', exact: true });
  await address.fill('Unknown building');
  await expect(page.getByText('No results found.', { exact: false })).toBeVisible();
  fixture.state.addressSuggestions = [{ label: 'Found building, Dubai', lat: 25.2, lng: 55.3 }];
  await address.fill('Found building');
  await expect(page.getByRole('button', { name: 'Use address Found building, Dubai', exact: true })).toBeVisible();
});

for (const [failure, message] of [
  ['network', 'could not be reached'], ['rate', 'limit has been reached'], ['server', 'temporarily unavailable'],
  ['missing', 'have not been enabled yet'], ['configuration', 'setup is incomplete'],
  ['provider_key_missing', 'The address provider key is missing'], ['provider_access_denied', 'The address provider denied access'],
  ['bad_request', 'Enter a street, building or city'],
  ['unauthorized', 'Sign in again'], ['forbidden', 'Active owner access is required'], ['unknown', 'could not be completed'],
] as const) {
  test(`address ${failure} errors are friendly and retryable`, async ({ page }) => {
    const fixture = await taskFixtures(page); fixture.state.addressFailure = failure; await fixture.signIn(); await page.goto('/tasks/new');
    await page.getByRole('textbox', { name: 'Site address', exact: true }).fill('Dubai');
    await expect(page.getByRole('alert')).toContainText(message);
    await expect(page.getByRole('alert')).not.toContainText('private-provider-canary');
    await expect(page.getByRole('alert')).not.toContainText('Check your connection');
    if (failure !== 'server') await expect(page.getByRole('alert')).not.toContainText('temporarily unavailable');
    fixture.state.addressFailure = null;
    await page.getByRole('button', { name: 'Retry address search', exact: true }).click();
    await page.getByRole('button', { name: 'Use address Jumeirah, Dubai', exact: true }).click();
    await expect(page.getByText('Location selected', { exact: true })).toBeVisible();
  });
}

test('owner can leave the optional destination empty without fabricating a location', async ({ page }) => {
  const fixture = await taskFixtures(page); await fixture.signIn();
  await page.goto('/tasks/new');
  await page.getByRole('textbox', { name: 'Task title', exact: true }).fill('No destination job');
  await page.getByRole('radio', { name: 'Assign Alex Electrician', exact: true }).click();
  await page.getByRole('button', { name: 'Create task', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No destination job', exact: true })).toBeVisible();
  await expect(page.getByText('No destination set.', { exact: true })).toBeVisible();
  expect(fixture.calls('create')[0].body).toMatchObject({ dest_address: null, dest_lat: null, dest_lng: null });
  expect(fixture.calls('travel')).toHaveLength(0);
});

test('owner filters/searches tasks, reassigns pending work and cancels without deleting history', async ({ page }) => {
  const fixture = await taskFixtures(page); await fixture.signIn();
  await page.getByRole('tab', { name: 'Tasks', exact: true }).click();
  await page.getByRole('tab', { name: 'Completed', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View task Finished repair' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'View task Replace panel' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Pending', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search tasks' }).fill('panel');
  await page.getByRole('button', { name: 'View task Replace panel' }).click();
  await page.getByRole('button', { name: 'Reassign task', exact: true }).click();
  const reassign = page.getByRole('dialog', { name: 'Reassign task', exact: true });
  await expect(reassign.getByRole('button', { name: 'Save assignment' })).toBeDisabled();
  await reassign.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(reassign).toHaveCount(0);
  await page.getByRole('button', { name: 'Reassign task', exact: true }).click();
  await reassign.getByRole('radio', { name: 'Assign Sam Technician', exact: true }).last().click();
  await reassign.getByRole('button', { name: 'Save assignment' }).click();
  await expect(page.getByText('Assigned to Sam Technician', { exact: true })).toBeVisible();
  expect(fixture.calls('update')[0].body).toEqual({ assigned_to: OTHER_EMPLOYEE_ID });
  await page.getByRole('button', { name: 'Cancel task', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm cancellation', exact: true }).click();
  await expect(page.getByText('Task cancelled. Its history is preserved.')).toBeVisible();
  expect(fixture.state.tasks.find((task) => task.id === TASK_ID)?.status).toBe('cancelled');
  await expect(page.getByRole('button', { name: 'Reassign task', exact: true })).toHaveCount(0);
});

test('employee follows Start → BEFORE → AFTER → Complete, compresses real images and requests one-hour private URLs', async ({ page }) => {
  await cameraFixtures(page);
  await page.clock.install();
  const fixture = await taskFixtures(page,'employee'); await fixture.signIn();
  await page.getByRole('tab', { name: 'My tasks', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View task Replace panel', exact: true })).toBeVisible();
  const titles = await page.getByRole('button', { name: /^View task / }).allTextContents();
  expect(titles[0]).toContain('Inspect lighting'); expect(titles.at(-1)).toContain('Finished repair');
  await expect(page.getByRole('button', { name: 'View task Other employee job' })).toHaveCount(0);
  await page.getByRole('button', { name: 'View task Replace panel' }).click();
  await page.getByRole('button', { name: 'Start task', exact: true }).click();
  await expect(page.getByText('Al Wasl Road, Dubai', { exact: true }).last()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open destination in Google Maps' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Site address', exact: true })).toHaveCount(0);
  expect(fixture.calls('address')).toHaveLength(0);
  const complete = page.getByRole('button', { name: 'Complete task', exact: true });
  await expect(complete).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Add After photo', exact: true })).toBeDisabled();
  let release!: () => void; fixture.state.gate = new Promise<void>((resolve) => { release = resolve; });
  await cameraPhoto(page,'BEFORE');
  await expect.poll(() => fixture.calls('upload').length).toBe(1);
  await expect(page.getByRole('progressbar', { name: 'Before photo upload progress' })).toBeVisible();
  await expect(complete).toBeDisabled();
  release(); fixture.state.gate = null;
  await expect(page.getByText('BEFORE photo saved.', { exact: true })).toBeVisible();
  await expect(complete).toBeDisabled();
  await cameraPhoto(page,'AFTER');
  await expect(complete).toBeEnabled();
  await expect(page.getByRole('img', { name: 'BEFORE task photo', exact: true })).toBeVisible();
  const uploads = fixture.calls('upload'); expect(uploads).toHaveLength(2);
  for (const upload of uploads) {
    expect(upload.body.path).toMatch(new RegExp(`^${EMPLOYEE_ID}/${TASK_ID}/(before|after)-[a-f0-9-]+\\.jpg$`));
    expect(upload.headers['content-type']).toBe('image/jpeg'); expect(upload.headers.authorization).toContain('Bearer ');
    const bytes = fixture.state.objects.get(upload.body.path as string)!;
    expect(bytes.subarray(0,3)).toEqual(Buffer.from([255,216,255]));
    const size = await page.evaluate(async (encoded) => {
      const image = new Image(); image.src = `data:image/jpeg;base64,${encoded}`; await image.decode(); return [image.naturalWidth, image.naturalHeight];
    }, bytes.toString('base64'));
    expect(size).toEqual([1600,1200]); expect(bytes.length).toBeLessThanOrEqual(3 * 1024 * 1024);
  }
  expect(fixture.calls('sign').every((call) => call.body.expiresIn === 3600)).toBe(true);
  await page.screenshot({ path: 'test-results/employee-task-mobile.png', fullPage: true });
  await complete.click();
  await expect(page.getByText('Task completed.', { exact: true })).toBeVisible();
  expect(fixture.calls('update').map((call) => call.body)).toEqual([{ status: 'in_progress' }, { status: 'completed' }]);
  await expect(page.getByRole('button', { name: 'Complete task', exact: true })).toHaveCount(0);
  const signedBefore = fixture.calls('sign').length;
  await page.clock.fastForward(60 * 60 * 1000 + 1000);
  await expect.poll(() => fixture.calls('sign').length).toBeGreaterThan(signedBefore);
});

test('failed uploads and metadata saves can be retried without duplicate photos', async ({ page }) => {
  await cameraFixtures(page);
  const fixture = await taskFixtures(page,'employee'); await fixture.signIn();
  await page.goto(`/my-tasks/${TASK_ID}`);
  await page.getByRole('button', { name: 'Start task', exact: true }).click();
  fixture.state.failure = 'upload_lost';
  await cameraPhoto(page,'BEFORE');
  await expect(page.getByRole('alert')).toContainText('Photo upload failed');
  await expect(page.getByRole('button', { name: 'Complete task' })).toBeDisabled();
  fixture.state.failure = 'metadata';
  await page.getByRole('button', { name: 'Retry upload', exact: true }).click();
  await expect.poll(() => fixture.calls('metadata').length).toBe(1);
  await expect(page.getByRole('button', { name: 'Retry upload', exact: true })).toBeEnabled();
  fixture.state.failure = null;
  await page.getByRole('button', { name: 'Retry upload', exact: true }).click();
  await expect(page.getByText('BEFORE photo saved.', { exact: true })).toBeVisible();
  expect(fixture.calls('upload')).toHaveLength(2); expect(fixture.calls('metadata')).toHaveLength(2);
  expect(fixture.state.photos).toHaveLength(1);
});

test('routing failure permits manual assignment and signed preview failure remains recoverable', async ({ page }) => {
  const fixture = await taskFixtures(page); fixture.state.failure = 'travel'; await fixture.signIn();
  await page.goto('/tasks/new');
  await page.getByRole('textbox', { name: 'Site address', exact: true }).fill('Al Wasl');
  await page.getByRole('button', { name: 'Use address Al Wasl Road, Dubai', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Travel times are unavailable');
  await page.getByRole('radio', { name: 'Assign Alex Electrician', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Assign Alex Electrician', exact: true })).toBeChecked();
  fixture.state.photos.push({ ...photoDefaults, id: '80000000-0000-4000-8000-000000000001', task_id: TASK_ID, type: 'before', storage_path: `${EMPLOYEE_ID}/${TASK_ID}/before-existing.jpg`, uploaded_at: '2026-11-22T10:00:00Z' });
  fixture.state.failure = 'signed';
  await page.goto(`/tasks/${TASK_ID}`);
  await expect(page.getByRole('alert').filter({ hasText: 'The BEFORE photo preview could not be loaded' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh photos' })).toBeEnabled();
});
