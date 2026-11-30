import { expect, test } from '@playwright/test';
import { ALICE_ID, BOB_ID, DEVICE_ID, ownerFixtures } from './helpers/ownerFixtures';

test('directory shows status and devices, searches contacts, filters disabled, and refreshes', async ({ page }) => {
  const { state, signIn } = await ownerFixtures(page);
  await signIn();
  const alice = page.getByRole('button', { name: 'View employee Alice Rahman' });
  await expect(alice).toContainText('alice@example.com');
  await expect(alice).toContainText('050 111 2345');
  await expect(alice).toContainText('Clocked in');
  await expect(alice).toContainText('2 active devices');
  await expect(page.getByRole('button', { name: 'View employee Bob Khan' })).toContainText('Clocked out');
  const search = page.getByRole('textbox', { name: 'Search employees' });
  await search.fill('050111');
  await expect(alice).toBeVisible();
  await expect(page.getByRole('button', { name: 'View employee Bob Khan' })).toHaveCount(0);
  await search.fill('BOB@');
  await expect(page.getByRole('button', { name: 'View employee Bob Khan' })).toBeVisible();
  await search.fill('');
  await page.getByRole('tab', { name: 'Disabled', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View employee Cara James' })).toContainText('Disabled');
  await expect(alice).toHaveCount(0);
  await page.getByRole('tab', { name: 'Active', exact: true }).click();
  state.attendance.find((row) => row.employee_id === ALICE_ID)!.clock_out_at = new Date().toISOString();
  await page.getByRole('button', { name: 'Refresh employees', exact: true }).click();
  await expect(alice).toContainText('Clocked out');
  await page.screenshot({ path: 'test-results/owner-employees-mobile.png', fullPage: true });
});

test('missing device data keeps employee profiles available and Refresh recovers the count', async ({ page }) => {
  const { state, signIn } = await ownerFixtures(page);
  state.deviceSchemaMissing = true;
  await signIn();
  const employee = page.getByRole('button', { name: 'View employee Alice Rahman' });
  await expect(employee).toContainText('Device count unavailable');
  await expect(page.getByRole('alert')).toContainText('Device counts need database update 016');
  await employee.click();
  await expect(page.getByRole('heading', { name: 'Alice Rahman' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reset password' })).toBeEnabled();
  state.deviceSchemaMissing = false;
  await page.getByRole('button', { name: 'Refresh employee', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Active devices (2)' })).toBeVisible();
});

test('add form validates, generates a secure password, blocks double submit, and confirms success', async ({ page }) => {
  const { state, signIn, defer } = await ownerFixtures(page);
  await signIn();
  await page.getByRole('button', { name: 'Add employee', exact: true }).click();
  await page.getByRole('button', { name: 'Create employee', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Enter a full name' })).toBeVisible();
  expect(state.requests).toHaveLength(0);
  await page.getByRole('textbox', { name: 'Full name', exact: true }).fill('New Employee');
  await page.getByRole('textbox', { name: 'Phone', exact: true }).fill('0509876543');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill('new.employee@example.com');
  await page.getByRole('button', { name: 'Generate strong password', exact: true }).click();
  const password = page.getByLabel('Password', { exact: true });
  await expect(password).toHaveValue(/^(?=.*[A-Z])(?=.*[a-z])(?=.*\d)(?=.*[!@#$%&*?]).{20}$/);
  await page.getByRole('button', { name: 'Hide password', exact: true }).click();
  await expect(password).toHaveAttribute('type', 'password');
  const release = defer('create-employee');
  try {
    await page.getByRole('button', { name: 'Create employee', exact: true }).click({ clickCount: 2 });
    await expect(page.getByRole('button', { name: 'Create employee', exact: true })).toBeDisabled();
    await expect.poll(() => state.requests.filter((request) => request.name === 'create-employee').length).toBe(1);
  } finally { release(); }
  await expect(page.getByRole('heading', { name: 'Employee added', exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('new.employee@example.com');
  await expect(page.getByText('Share the email and password securely', { exact: false })).toBeVisible();
  await expect(page.getByLabel('New employee password', { exact: true })).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'View employee', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'New Employee', exact: true })).toBeVisible();
});

test('web touch pull-to-refresh works at a narrow phone width', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const { state, signIn } = await ownerFixtures(page);
  await signIn();
  state.attendance.find((row) => row.employee_id === ALICE_ID)!.clock_out_at = new Date().toISOString();
  await page.getByRole('textbox', { name: 'Search employees' }).evaluate((target) => {
    const dispatch = (type: string, y: number) => {
      const touch = new Touch({ identifier: 1, target, clientX: 100, clientY: y, pageX: 100, pageY: y, screenX: 100, screenY: y });
      target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [touch], changedTouches: [touch] }));
    };
    dispatch('touchstart', 300);
    dispatch('touchmove', 400);
    dispatch('touchend', 400);
  });
  await expect(page.getByRole('button', { name: 'View employee Alice Rahman' })).toContainText('Clocked out');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('duplicate email gets a friendly error and the form remains usable', async ({ page }) => {
  const { signIn } = await ownerFixtures(page);
  await signIn();
  await page.getByRole('button', { name: 'Add employee', exact: true }).click();
  await page.getByRole('textbox', { name: 'Full name', exact: true }).fill('Another Alice');
  await page.getByRole('textbox', { name: 'Phone', exact: true }).fill('0509876543');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill('alice@example.com');
  await page.getByLabel('Password', { exact: true }).fill('strong-password');
  await page.getByRole('button', { name: 'Create employee', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('That email address is already used');
  await expect(page.getByRole('button', { name: 'Create employee', exact: true })).toBeEnabled();
});

for (const [code, message] of [
  ['authorization_failed', 'The server could not verify your account access'],
  ['internal_error', 'because of a server error'],
] as const) {
  test(`add employee ${code} shows a server error without blaming the connection`, async ({ page }) => {
    const { state, signIn } = await ownerFixtures(page);
    state.failure = { name: 'create-employee', status: 500, code, message: 'private-database-diagnostic' };
    await signIn();
    await page.getByRole('button', { name: 'Add employee', exact: true }).click();
    await page.getByRole('textbox', { name: 'Full name', exact: true }).fill('Test Employee');
    await page.getByRole('textbox', { name: 'Phone', exact: true }).fill('0509876543');
    await page.getByRole('textbox', { name: 'Email', exact: true }).fill('test.employee@example.com');
    await page.getByLabel('Password', { exact: true }).fill('strong-password');
    await page.getByRole('button', { name: 'Create employee', exact: true }).click();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText(message);
    await expect(alert).not.toContainText('connection');
    await expect(alert).not.toContainText('private-database-diagnostic');
    await expect(page.getByRole('button', { name: 'Create employee', exact: true })).toBeEnabled();
  });
}

test('add employee development diagnostics include only safe status and code', async ({ page }) => {
  const warnings: unknown[][] = [];
  page.on('console', (message) => {
    if (message.type() === 'warning') {
      void Promise.all(message.args().map((argument) => argument.jsonValue())).then((args) => warnings.push(args));
    }
  });
  const { state, signIn } = await ownerFixtures(page);
  state.failure = { name: 'create-employee', status: 503, code: 'configuration_error', message: 'private-provider-canary' };
  await signIn();
  await page.getByRole('button', { name: 'Add employee', exact: true }).click();
  await page.getByRole('textbox', { name: 'Full name', exact: true }).fill('Private name canary');
  await page.getByRole('textbox', { name: 'Phone', exact: true }).fill('0509876543');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill('private-email-canary@example.com');
  await page.getByLabel('Password', { exact: true }).fill('private-password-canary');
  await page.getByRole('button', { name: 'Create employee', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('The request could not be completed');
  const diagnostics = () => warnings.filter((args) => args.some((value) => value && typeof value === 'object' && 'status' in value));
  await expect.poll(diagnostics).toEqual([[{ status: 503, code: 'configuration_error' }]]);

  // Browser CORS/network failures cannot expose the upstream status or body.
  await page.route('**/functions/v1/create-employee', (route) => route.abort('failed'));
  await page.getByRole('button', { name: 'Create employee', exact: true }).click();
  await expect.poll(diagnostics).toEqual([
    [{ status: 503, code: 'configuration_error' }],
    [{ status: null, code: 'fetch_error' }],
  ]);
  expect(JSON.stringify(warnings)).not.toMatch(/private-.*canary|Private name canary|0509876543/);
  await expect(page.getByRole('button', { name: 'Create employee', exact: true })).toBeEnabled();
});

test('device sign-out requires confirmation, disables while running, and refreshes active devices', async ({ page }) => {
  const { state, signIn, defer } = await ownerFixtures(page);
  await signIn();
  await page.getByRole('button', { name: 'View employee Alice Rahman' }).click();
  await expect(page.getByRole('heading', { name: 'Active devices (2)' })).toBeVisible();
  await expect(page.getByText('Old phone', { exact: true })).toBeVisible();
  await expect(page.getByText('Android · Signed out', { exact: true })).toHaveCount(1);
  await expect(page.getByText('Android · Inactive', { exact: true })).toBeVisible();
  await expect(page.getByText('Last seen 11 minutes ago', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out Samsung phone', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: 'Sign out device?' });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(state.requests).toHaveLength(0);
  await page.getByRole('button', { name: 'Sign out Samsung phone', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Sign out device?' });
  const release = defer('signout-device');
  try {
    await dialog.getByRole('button', { name: 'Confirm sign out', exact: true }).click({ clickCount: 2 });
    await expect(dialog.getByRole('button', { name: 'Confirm sign out', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();
    await expect.poll(() => state.requests.length).toBe(1);
  } finally { release(); }
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Active devices (0)' })).toBeVisible();
  await expect(page.getByText('No device has reported in the last 10 minutes', { exact: true })).toBeVisible();
  state.devices.find((row) => row.id === DEVICE_ID)!.status = 'active';
  await page.getByRole('button', { name: 'Refresh employee', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Active devices (1)' })).toBeVisible();
  await page.screenshot({ path: 'test-results/owner-detail-mobile.png', fullPage: true });
  expect(state.requests[0].body.device_id).toBe(DEVICE_ID);
});

test('reset password validates, calls the wrapper once, and gives a secure sharing reminder', async ({ page }) => {
  const { state, signIn, defer } = await ownerFixtures(page);
  await signIn();
  await page.getByRole('button', { name: 'View employee Alice Rahman' }).click();
  await page.getByRole('button', { name: 'Reset password', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Reset employee password' });
  await dialog.getByRole('button', { name: 'Save new password', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('at least 8 characters');
  expect(state.requests).toHaveLength(0);
  await dialog.getByLabel('New password', { exact: true }).fill('replacement-password');
  const release = defer('reset-employee-password');
  try {
    await dialog.getByRole('button', { name: 'Save new password', exact: true }).click({ clickCount: 2 });
    await expect(dialog.getByRole('button', { name: 'Save new password', exact: true })).toBeDisabled();
    await expect.poll(() => state.requests.length).toBe(1);
  } finally { release(); }
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Share the new password securely');
  expect(state.requests[0].body).toEqual({ employee_id: ALICE_ID, new_password: 'replacement-password' });
});

test('removal preserves the employee and history under Disabled, with cancellation and double-tap protection', async ({ page }) => {
  const { state, signIn, defer } = await ownerFixtures(page);
  await signIn();
  await page.getByRole('button', { name: 'View employee Alice Rahman' }).click();
  await page.getByRole('button', { name: 'Remove employee', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: 'Remove employee?' });
  await expect(dialog).toContainText('history will be kept');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(state.requests).toHaveLength(0);
  await page.getByRole('button', { name: 'Remove employee', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Remove employee?' });
  const release = defer('remove-employee');
  try {
    await dialog.getByRole('button', { name: 'Confirm removal', exact: true }).click({ clickCount: 2 });
    await expect(dialog.getByRole('button', { name: 'Confirm removal', exact: true })).toBeDisabled();
    await expect.poll(() => state.requests.length).toBe(1);
    // The confirmed result must remain Disabled even if the follow-up read fails.
    state.profileReadFails = true;
  } finally { release(); }
  await expect(page.getByRole('status')).toContainText('Employee disabled');
  await expect(page.getByRole('button', { name: 'Employee disabled', exact: true })).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText('The employee could not be loaded');
  state.profileReadFails = false;
  await page.getByRole('button', { name: 'Back to employees', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Disabled', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'View employee Alice Rahman' })).toContainText('Disabled');
  expect(state.profiles.some((row) => row.id === ALICE_ID)).toBe(true);
  expect(state.attendance.some((row) => row.employee_id === ALICE_ID)).toBe(true);
  await page.getByRole('tab', { name: 'Active', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View employee Alice Rahman' })).toHaveCount(0);
});

test('fetch/action failures show recoverable errors, and detail deep links work on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 1000 });
  const { state, signIn } = await ownerFixtures(page);
  await signIn();
  state.profileReadFails = true;
  await page.getByRole('button', { name: 'Refresh employees', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Employees could not be loaded');
  state.profileReadFails = false;
  await page.getByRole('button', { name: 'Refresh employees', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.goto(`/employees/${BOB_ID}`);
  await expect(page.getByRole('heading', { name: 'Bob Khan', exact: true })).toBeVisible();
  state.failure = { name: 'remove-employee', status: 503, code: 'employee_ban_failed', message: 'backend-trace-canary: private upstream details must not be displayed' };
  await page.getByRole('button', { name: 'Remove employee', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove employee?' });
  await dialog.getByRole('button', { name: 'Confirm removal', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('The request could not be completed');
  await expect(page.getByText(/backend-trace-canary/)).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Confirm removal', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.screenshot({ path: 'test-results/owner-detail-desktop.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
