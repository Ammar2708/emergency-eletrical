import { HttpError, type OwnerAction } from './auth.ts';
import type { AddressSuggestion } from './contracts.ts';
import { requiredText } from './validation.ts';

// Current HeiGIT endpoint for the ORS-hosted Pelias autocomplete service.
const AUTOCOMPLETE_URL = 'https://api.heigit.org/pelias/v1/autocomplete';

function suggestionsFrom(payload: unknown): AddressSuggestion[] {
  if (!payload || typeof payload !== 'object' || !('features' in payload) || !Array.isArray(payload.features)) {
    throw new HttpError(502, 'address_search_invalid_response', 'Address search returned an invalid response.');
  }
  const suggestions: AddressSuggestion[] = [];
  const seen = new Set<string>();
  for (const feature of payload.features) {
    if (!feature || typeof feature !== 'object') continue;
    const properties = feature.properties;
    const geometry = feature.geometry;
    if (!properties || geometry?.type !== 'Point' || !Array.isArray(geometry.coordinates)) continue;
    const [lng, lat] = geometry.coordinates;
    const id = properties.gid;
    const address = properties.label;
    if (
      typeof id !== 'string' || !id.trim() || id.length > 500 || seen.has(id) ||
      typeof address !== 'string' || !address.trim() || address.length > 1000 ||
      typeof lat !== 'number' || !Number.isFinite(lat) || Math.abs(lat) > 90 ||
      typeof lng !== 'number' || !Number.isFinite(lng) || Math.abs(lng) > 180
    ) continue;
    seen.add(id);
    suggestions.push({ id, address: address.trim(), lat, lng });
    if (suggestions.length === 5) break;
  }
  if (payload.features.length && !suggestions.length) {
    throw new HttpError(502, 'address_search_invalid_response', 'Address search returned no usable locations.');
  }
  return suggestions;
}

export const addressAutocomplete: OwnerAction = async (body, { runtime }) => {
  const query = requiredText(body, 'query', 200);
  if ([...query].length < 3) {
    throw new HttpError(400, 'invalid_input', 'Type at least 3 characters to search for an address.');
  }
  const key = runtime.env('ORS_API_KEY')?.trim();
  if (!key) throw new HttpError(503, 'address_search_configuration', 'Address search is not configured.');

  const url = new URL(AUTOCOMPLETE_URL);
  url.searchParams.set('text', query);
  url.searchParams.set('size', '5');
  let response: Response;
  try {
    response = await runtime.fetch(url, {
      headers: { Authorization: key, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
  } catch {
    // Provider URLs, address queries and credentials never enter logs or client errors.
    throw new HttpError(503, 'address_search_unavailable', 'Address search could not be reached. Please try again.');
  }
  if (!response.ok) {
    console.error('address_autocomplete_provider_failed', { status: response.status });
    if (response.status === 429) {
      throw new HttpError(429, 'address_search_rate_limited', 'Too many address searches. Please wait a moment.');
    }
    if (response.status === 401 || response.status === 403) {
      throw new HttpError(503, 'address_search_configuration', 'Address search is not configured correctly.');
    }
    throw new HttpError(503, 'address_search_unavailable', 'Address search is temporarily unavailable.');
  }
  let payload: unknown;
  try { payload = await response.json(); } catch {
    throw new HttpError(502, 'address_search_invalid_response', 'Address search returned an invalid response.');
  }
  return { body: { suggestions: suggestionsFrom(payload) } };
};
