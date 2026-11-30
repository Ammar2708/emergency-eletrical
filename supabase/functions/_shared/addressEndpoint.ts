import { jsonError, jsonResponse, type OwnerAction, ownerEndpoint, type Runtime } from './auth.ts';
import { searchAddress } from './searchAddress.ts';

// Normalize only this endpoint's error contract; all owner, live-session and
// exact-origin checks still run in the unchanged shared security boundary.
export function addressEndpoint(action: OwnerAction = searchAddress, runtime?: Runtime) {
  const handle = ownerEndpoint(action, runtime);
  return async (request: Request): Promise<Response> => {
    const response = await handle(request);
    if (response.ok) return response;
    const payload = await response.clone().json();
    const code = payload?.error?.code;
    const headers = Object.fromEntries(response.headers);
    if (['configuration_error', 'authentication_failed', 'authorization_failed'].includes(code)) {
      return jsonError(503, 'not_configured', 'Address search setup could not be verified.', headers);
    }
    if (code === 'provider_key_missing' || code === 'provider_access_denied') {
      return jsonResponse(
        { error: { code: 'not_configured', reason: code, message: payload.error.message } },
        503,
        headers,
      );
    }
    if (code === 'forbidden') {
      return jsonError(403, 'unauthorized', 'Active owner access is required.', headers);
    }
    if (code === 'origin_not_allowed') {
      return jsonError(403, 'unauthorized', 'Address search is blocked from this site.', headers);
    }
    if (['invalid_input', 'invalid_json', 'body_too_large', 'method_not_allowed'].includes(code)) {
      return jsonError(response.status, 'bad_request', payload.error.message, headers);
    }
    return response;
  };
}
