import { HttpError, type OwnerAction, type OwnerContext } from './auth.ts';
import { emailInput, passwordInput, requiredText, uuidInput } from './validation.ts';

const LONG_BAN = '876000h'; // 100 years; removal preserves Auth and historical rows.

async function requireEmployee(context: OwnerContext, employeeId: string) {
  const { data, error } = await context.admin.from('profiles').select('id, role, active').eq('id', employeeId)
    .maybeSingle();
  if (error) throw new HttpError(500, 'employee_lookup_failed', 'The employee could not be checked.');
  if (!data) throw new HttpError(404, 'employee_not_found', 'The employee was not found.');
  if (data.role !== 'employee') {
    throw new HttpError(403, 'employee_required', 'This operation is limited to employee accounts.');
  }
}

async function revokeSessions(context: OwnerContext, employeeId: string): Promise<number> {
  // auth.admin.signOut expects a user's JWT, NOT a user ID. This RPC is granted
  // only to service_role and deletes that employee's sessions and refresh tokens.
  const { data, error } = await context.admin.rpc('revoke_employee_sessions', { p_employee_id: employeeId });
  if (error || typeof data !== 'number') {
    throw new HttpError(
      503,
      'session_revocation_failed',
      'Session revocation could not be completed. Retry this operation.',
    );
  }
  return data;
}

export const createEmployee: OwnerAction = async (body, context) => {
  const email = emailInput(body);
  const password = passwordInput(body, 'password');
  const fullName = requiredText(body, 'full_name');
  const phone = requiredText(body, 'phone', 50);
  const { data, error } = await context.admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { password_issue_id: crypto.randomUUID() },
  });
  if (error || !data.user) {
    if (error?.status === 409 || error?.code === 'email_exists' || error?.code === 'user_already_exists') {
      throw new HttpError(409, 'email_exists', 'That email address is already used.');
    }
    if (error?.code === 'weak_password') throw new HttpError(400, 'weak_password', 'Choose a stronger employee password.');
    if (error?.status === 429) throw new HttpError(429, 'employee_creation_limited', 'Too many attempts. Wait a moment and try again.');
    if (!error?.status || error.status >= 500) {
      throw new HttpError(503, 'employee_auth_unavailable', 'The account service could not create the employee. Try again later.');
    }
    throw new HttpError(400, 'employee_creation_failed', 'The employee could not be created. Check the email and password.');
  }
  const employeeId = data.user.id;
  try {
    const { error: profileError } = await context.admin.from('profiles').insert({
      id: employeeId,
      role: 'employee',
      active: true,
      email,
      full_name: fullName,
      phone,
      must_change_password: false,
    });
    if (profileError) throw profileError;
  } catch (error) {
    const { error: cleanupError } = await context.admin.auth.admin.deleteUser(employeeId);
    if (cleanupError) {
      // Keep an incomplete account from signing in if cleanup itself fails.
      await context.admin.auth.admin.updateUserById(employeeId, { ban_duration: LONG_BAN });
      console.error('employee_creation_cleanup_failed');
      throw new HttpError(
        503,
        'employee_cleanup_failed',
        'Employee setup failed. An administrator must check the account before retrying.',
      );
    }
    const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
    if (code === '42501' || code === 'PGRST204' || code === '42703') {
      throw new HttpError(503, 'employee_schema_not_ready', 'The database is not ready to save employee profiles.');
    }
    throw new HttpError(
      500,
      'profile_creation_failed',
      'Employee setup failed and the new account was removed.',
    );
  }
  return { status: 201, body: { employee_id: employeeId } };
};

export const removeEmployee: OwnerAction = async (body, context) => {
  const employeeId = uuidInput(body, 'employee_id');
  if (employeeId === context.callerId) {
    throw new HttpError(400, 'self_removal_forbidden', 'You cannot remove your own account.');
  }
  await requireEmployee(context, employeeId);
  const { data, error } = await context.admin.from('profiles').update({ active: false })
    .eq('id', employeeId).eq('role', 'employee').select('id').maybeSingle();
  if (error || !data) {
    throw new HttpError(
      503,
      'employee_deactivation_failed',
      'The employee could not be deactivated. Retry this operation.',
    );
  }
  const devices = await context.admin.from('devices').update({ active: false }).eq('employee_id', employeeId);
  if (devices.error) {
    throw new HttpError(
      503,
      'device_deactivation_failed',
      'Device deactivation could not be completed. Retry this operation.',
    );
  }
  const banned = await context.admin.auth.admin.updateUserById(employeeId, { ban_duration: LONG_BAN });
  if (banned.error) {
    throw new HttpError(
      503,
      'employee_ban_failed',
      'Account removal could not be completed. Retry this operation.',
    );
  }
  const revoked = await revokeSessions(context, employeeId);
  return { body: { employee_id: employeeId, active: false, revoked_sessions: revoked } };
};

export const resetEmployeePassword: OwnerAction = async (body, context) => {
  const employeeId = uuidInput(body, 'employee_id');
  const password = passwordInput(body, 'new_password');
  await requireEmployee(context, employeeId);
  const { error } = await context.admin.auth.admin.updateUserById(employeeId, {
    password,
    app_metadata: { password_issue_id: crypto.randomUUID() },
  });
  if (error) {
    throw new HttpError(
      400,
      'password_update_failed',
      'The password could not be updated. Check the new password.',
    );
  }
  const revoked = await revokeSessions(context, employeeId);
  return { body: { employee_id: employeeId, revoked_sessions: revoked } };
};

export const signoutDevice: OwnerAction = async (body, context) => {
  const deviceId = uuidInput(body, 'device_id');
  const { data: device, error } = await context.admin.from('devices').select('id, employee_id').eq(
    'id',
    deviceId,
  ).maybeSingle();
  if (error) throw new HttpError(500, 'device_lookup_failed', 'The device could not be checked.');
  if (!device) throw new HttpError(404, 'device_not_found', 'The device was not found.');
  await requireEmployee(context, device.employee_id);
  const updated = await context.admin.from('devices').update({ active: false }).eq('id', deviceId);
  if (updated.error) {
    throw new HttpError(
      503,
      'device_deactivation_failed',
      'The device could not be deactivated. Retry this operation.',
    );
  }
  const revoked = await revokeSessions(context, device.employee_id);
  return {
    body: {
      device_id: deviceId,
      employee_id: device.employee_id,
      revoked_sessions: revoked,
      scope: 'employee_all_sessions',
    },
  };
};
