import type { OwnerContext } from './auth.ts';

// One shared UTC-day budget for Places Autocomplete, Details and Routes.
export const GOOGLE_MAPS_DAILY_CAP = 300;
export const PROVIDER_TIMEOUT_MS = 4_000;
export type GoogleFailureCode = 'rate_limited' | 'provider_down' | 'provider_access_denied' | 'budget_unavailable';

export class GoogleFailure extends Error {
  constructor(public code: GoogleFailureCode, public reason: string) { super(code); }
}

export async function providerDeadline<T>(timeoutMs: number, request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new GoogleFailure('provider_down', 'timeout'));
        controller.abort();
      }, timeoutMs);
    });
    return await Promise.race([request(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function googleRequest<T>(
  { admin, runtime }: OwnerContext,
  key: string,
  url: URL | string,
  fieldMask: string,
  parse: (value: unknown) => T,
  timeoutMs: number,
  body?: object,
): Promise<T> {
  let reservation: string;
  try {
    const limit = await admin.rpc('reserve_google_maps_request', { p_daily_cap: GOOGLE_MAPS_DAILY_CAP });
    if (limit.error || (limit.data !== null && typeof limit.data !== 'string')) throw new Error();
    if (limit.data === null) throw new GoogleFailure('rate_limited', 'daily_cap');
    reservation = limit.data;
  } catch (error) {
    if (error instanceof GoogleFailure) throw error;
    throw new GoogleFailure('budget_unavailable', 'reserve');
  }
  let success = false;
  try {
    const result = await providerDeadline(timeoutMs, async (signal) => {
      const response = await runtime.fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: {
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': fieldMask,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal,
      });
      if (!response.ok) {
        const code = response.status === 429 ? 'rate_limited' :
          [401, 403].includes(response.status) ? 'provider_access_denied' : 'provider_down';
        throw new GoogleFailure(code, `http_${response.status}`);
      }
      const payload: unknown = await response.json();
      // Do not pass through arbitrary provider payloads, including echoed credentials.
      if (JSON.stringify(payload).includes(key)) throw new GoogleFailure('provider_down', 'invalid_response');
      return parse(payload);
    });
    success = true;
    return result;
  } catch (error) {
    if (error instanceof GoogleFailure) throw error;
    throw new GoogleFailure('provider_down', 'request_failed');
  } finally {
    try {
      const result = await admin.rpc('finish_google_maps_request', { p_reservation_id: reservation, p_success: success });
      if (result.error) console.warn('google_maps_budget', { stage: 'finish', success });
    } catch {
      console.warn('google_maps_budget', { stage: 'finish', success });
    }
  }
}
