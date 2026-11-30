import { HttpError } from './auth.ts';

export function requiredText(body: Record<string, unknown>, name: string, maxLength = 200): string {
  const value = body[name];
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw new HttpError(
      400,
      'invalid_input',
      `${name} must be non-empty text of at most ${maxLength} characters.`,
    );
  }
  return value.trim();
}

export function emailInput(body: Record<string, unknown>): string {
  const email = requiredText(body, 'email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'invalid_input', 'email must be a valid email address.');
  }
  return email;
}

export function passwordInput(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== 'string' || [...value].length < 8 || new TextEncoder().encode(value).byteLength > 72) {
    throw new HttpError(
      400,
      'invalid_input',
      `${name} needs at least 8 characters and at most 72 UTF-8 bytes.`,
    );
  }
  return value; // Passwords are never trimmed or logged.
}

export function uuidInput(body: Record<string, unknown>, name: string): string {
  const id = requiredText(body, name, 36);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new HttpError(400, 'invalid_input', `${name} must be a UUID.`);
  }
  return id.toLowerCase();
}

export function coordinateInput(body: Record<string, unknown>, name: string, limit: number): number {
  const value = body[name];
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > limit) {
    throw new HttpError(400, 'invalid_input', `${name} must be a number between ${-limit} and ${limit}.`);
  }
  return value;
}
