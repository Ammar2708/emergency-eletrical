import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { ADDRESS_SEARCH } from '@/config/company';
import { cleanAddressQuery, prepareAddressQuery, rankAddressCandidates } from '@/lib/addressQuery';
import type {
  AddressAutocompleteResult, AddressLookupResult, AddressResolveResult, GoogleAddressPrediction, CreateEmployeeInput, CreateEmployeeResult, RemoveEmployeeInput, RemoveEmployeeResult,
  ResetEmployeePasswordInput, ResetEmployeePasswordResult, SignoutDeviceInput, SignoutDeviceResult,
  TravelTimeInput, TravelTimeResult,
} from '@/types/adminApi';

export class AdminApiError extends Error {
  constructor(message: string, public status?: number, public code?: string, public reason?: string) {
    super(message);
    this.name = 'AdminApiError';
  }
}

function requestError(message: string, status?: number, code?: string, reason?: string): AdminApiError {
  // Temporary development diagnostics. Never log bodies, SDK errors, tokens or input.
  // A CORS/network failure has no browser-readable HTTP status or server error code.
  if (__DEV__) console.warn({ status: status ?? null, code: code ?? 'http_error' });
  return new AdminApiError(message, status, code, reason);
}

async function invoke<T>(name: string, body: object, signal?: AbortSignal): Promise<T> {
  if (!supabase) throw new AdminApiError('The app is not configured.');
  // supabase-js attaches the signed-in user's access token. No privileged key
  // belongs in this module or anywhere else in the Expo application.
  const { data, error } = await supabase.functions.invoke<T>(name, { body, signal });
  if (signal?.aborted) {
    const cancelled = new Error('Request cancelled.');
    cancelled.name = 'AbortError';
    throw cancelled;
  }
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const response = error.context as Response;
      let code: string | undefined;
      let reason: string | undefined;
      try {
        const payload: unknown = await response.json();
        if (payload && typeof payload === 'object') {
          // Application errors nest the code; gateway errors use a top-level code.
          const detail = 'error' in payload ? payload.error : payload;
          if (detail && typeof detail === 'object') {
            if ('code' in detail && typeof detail.code === 'string' && /^[a-zA-Z0-9_]{1,64}$/.test(detail.code)) code = detail.code;
            if (name === 'search-address' && code === 'not_configured' && 'reason' in detail &&
              (detail.reason === 'provider_key_missing' || detail.reason === 'provider_access_denied')) reason = detail.reason;
          }
        }
      } catch { /* Gateway errors may not be JSON. */ }
      // Never retain arbitrary gateway/provider messages in client exceptions.
      throw requestError('The administrative request could not be completed.', response.status, code, reason);
    }
    if (error instanceof FunctionsRelayError) {
      throw requestError('The service could not be reached. Please try again.', (error.context as Response).status, 'relay_error');
    }
    throw requestError('The service could not be reached. Please try again.', undefined,
      error instanceof FunctionsFetchError ? 'fetch_error' : 'invoke_error');
  }
  if (!data) throw new AdminApiError('The service returned an empty response.');
  return data;
}

export const createEmployee = (input: CreateEmployeeInput) => invoke<CreateEmployeeResult>('create-employee', input);
export const removeEmployee = (input: RemoveEmployeeInput) => invoke<RemoveEmployeeResult>('remove-employee', input);
export const resetEmployeePassword = (input: ResetEmployeePasswordInput) => invoke<ResetEmployeePasswordResult>('reset-employee-password', input);
export const signoutDevice = (input: SignoutDeviceInput) => invoke<SignoutDeviceResult>('signout-device', input);
export const getTravelTime = (input: TravelTimeInput) => invoke<TravelTimeResult>('get-travel-time', input);
export const getAddressSuggestions = (query: string, signal: AbortSignal) =>
  invoke<AddressAutocompleteResult>('address-autocomplete', { query }, signal);
export const searchAddress = async (query: string, signal: AbortSignal, sessionToken: string): Promise<AddressLookupResult> => {
  const prepared = prepareAddressQuery(query, ADDRESS_SEARCH.bias, ADDRESS_SEARCH.country);
  const result = await invoke<AddressLookupResult>('search-address', { query: cleanAddressQuery(query), session_token: sessionToken, ...ADDRESS_SEARCH }, signal);
  if (result.provider === 'google') return result;
  return { ...result, suggestions: rankAddressCandidates(result.suggestions, prepared).slice(0, 6) };
};
export const resolveAddress = (query: string, prediction: GoogleAddressPrediction, sessionToken: string, signal: AbortSignal) =>
  invoke<AddressResolveResult>('search-address', {
    action: 'resolve', query: cleanAddressQuery(query), ...ADDRESS_SEARCH,
    place_id: prediction.place_id, selection: prediction.selection, session_token: sessionToken,
  }, signal);

export type * from '@/types/adminApi';
