import { AdminApiError } from '@/lib/adminApi';
import type { CreateEmployeeInput } from '@/types/adminApi';
import {validPassword,PASSWORD_HELP} from '@/lib/passwordPolicy';

export type EmployeeFormErrors = Partial<Record<keyof CreateEmployeeInput, string>>;

export function validateEmployee(values: CreateEmployeeInput): EmployeeFormErrors {
  const errors: EmployeeFormErrors = {};
  if (!values.full_name.trim() || values.full_name.trim().length > 200) errors.full_name = 'Enter a full name, up to 200 characters.';
  if (!values.phone.trim() || values.phone.trim().length > 50) errors.phone = 'Enter a phone number, up to 50 characters.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim()) || values.email.trim().length > 254) errors.email = 'Enter a valid email address.';
  if (!validPassword(values.password)) errors.password = PASSWORD_HELP;
  return errors;
}

export function adminErrorMessage(error: unknown): string {
  if (!(error instanceof AdminApiError)) return 'The request could not be completed. Please try again.';
  if (error.status === 409 || error.code === 'email_exists') {
    return 'That email address is already used. Try another email address.';
  }
  switch (error.code) {
    case 'weak_password': return 'Choose a stronger password or use Generate password.';
    case 'employee_creation_failed': return 'Check the employee email and password and try again.';
    case 'employee_creation_limited': return 'Too many attempts. Wait a moment, then try again.';
    case 'employee_auth_unavailable': return 'The account service could not create the employee. Try again later.';
    case 'employee_schema_not_ready': return 'The database cannot save employee profiles yet. Ask the administrator to verify the employee profile grants and database updates.';
    case 'profile_creation_failed': return 'The employee profile could not be saved. The new account was removed, so you can retry.';
    case 'employee_cleanup_failed': return 'Employee setup could not be finished. Ask the administrator to check the account before trying again.';
  }
  if (error.status === 401) return 'Your session has expired. Sign out, then sign in again.';
  if (error.status === 404 && (!error.code || error.code === 'NOT_FOUND')) {
    return 'The employee service could not be found. Ask the administrator to check the server deployment.';
  }
  if (error.status === 403) return 'Active owner access is required for this action.';
  if (error.code === 'authorization_failed' || error.code === 'authentication_failed') {
    return 'The server could not verify your account access. Please contact your administrator.';
  }
  if (error.status !== undefined && error.status >= 500) {
    return 'The request could not be completed because of a server error. Please try again later.';
  }
  if (error.status === undefined && error.code === 'fetch_error') {
    return 'The service could not be reached. Check your connection and try again.';
  }
  return 'The request could not be completed. Please try again.';
}

export async function generateStrongPassword(): Promise<string> {
  const { getRandomBytesAsync } = await import('expo-crypto');
  const groups = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghjkmnpqrstuvwxyz', '23456789', '!@#$%&*?'];
  const alphabet = groups.join('');
  let bytes = await getRandomBytesAsync(128);
  let cursor = 0;
  async function index(max: number): Promise<number> {
    const limit = 256 - (256 % max);
    for (;;) {
      if (cursor === bytes.length) { bytes = await getRandomBytesAsync(128); cursor = 0; }
      const byte = bytes[cursor++];
      if (byte < limit) return byte % max;
    }
  }
  const characters: string[] = [];
  for (const group of groups) characters.push(group[await index(group.length)]);
  while (characters.length < 20) characters.push(alphabet[await index(alphabet.length)]);
  for (let position = characters.length - 1; position > 0; position--) {
    const other = await index(position + 1);
    [characters[position], characters[other]] = [characters[other], characters[position]];
  }
  return characters.join('');
}
