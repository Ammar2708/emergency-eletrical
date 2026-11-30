import { HttpError, type OwnerAction, type Runtime } from './auth.ts';
import type { AddressLookupResult, AddressSearchResult, AddressSearchSuggestion, GeocoderProvider } from './contracts.ts';
import { GoogleFailure, PROVIDER_TIMEOUT_MS } from './googleMaps.ts';
import { googlePlace, googlePredictions, googleSession } from './googlePlaces.ts';
import { coordinateInput } from './validation.ts';
import {
  type AddressCandidate,
  countryFromText,
  prepareAddressQuery,
  rankAddressCandidates,
  type SearchPoint,
} from './addressQuery.ts';

const CACHE_MS = 60_000;
const CACHE_ENTRIES = 256;
const USER_AGENT = 'EmergencyElectricalService/1.0 (owner site address search)';
const DEFAULT_PROVIDERS: GeocoderProvider[] = ['photon', 'openrouteservice', 'mygeocode'];
type SearchProvider = GeocoderProvider | 'google';
type FailureCode = 'rate_limited' | 'provider_down' | 'bad_request' | 'provider_access_denied';
class ProviderFailure extends Error {
  constructor(public code: FailureCode, public reason: string, public status?: number) {
    super(code);
  }
}

function invalidResponse(): never {
  throw new ProviderFailure('provider_down', 'invalid_response');
}

function readable(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\p{Cc}/gu, ' ').trim() : '';
}

function suggestionsFrom(payload: unknown, provider: GeocoderProvider): AddressCandidate[] {
  if (provider === 'mygeocode') {
    if (
      !payload || typeof payload !== 'object' || !('suggestions' in payload) ||
      !Array.isArray(payload.suggestions)
    ) return invalidResponse();
    payload = {
      features: payload.suggestions.map((row) => ({
        properties: {
          label: row?.text,
          countrycode: row?.country_code ?? row?.components?.country_code,
          street: row?.components?.road,
          city: row?.components?.city,
        },
        geometry: { type: 'Point', coordinates: [row?.lon, row?.lat] },
      })),
    };
  }
  if (
    !payload || typeof payload !== 'object' || !('features' in payload) || !Array.isArray(payload.features)
  ) return invalidResponse();
  const suggestions: AddressCandidate[] = [];
  const seen = new Set<string>();
  for (const feature of payload.features) {
    if (!feature || typeof feature !== 'object') continue;
    const p = feature.properties;
    const geometry = feature.geometry;
    if (!p || geometry?.type !== 'Point' || !Array.isArray(geometry.coordinates)) continue;
    const [lng, lat] = geometry.coordinates;
    if (
      typeof lat !== 'number' || !Number.isFinite(lat) || Math.abs(lat) > 90 ||
      typeof lng !== 'number' || !Number.isFinite(lng) || Math.abs(lng) > 180
    ) continue;
    const street = [readable(p.housenumber), readable(p.street)].filter(Boolean).join(' ');
    // Include every available address part. Photon does not supply a ready-made label.
    const parts = provider === 'photon'
      ? [
        p.name,
        street,
        p.neighbourhood,
        p.suburb,
        p.district,
        p.locality,
        p.city,
        p.town,
        p.village,
        p.county,
        p.state,
        p.postcode,
        p.country,
      ]
      : [
        p.name,
        street,
        p.neighbourhood,
        p.borough,
        p.locality,
        p.localadmin,
        p.county,
        p.region,
        p.postalcode,
        p.country,
      ];
    const unique = new Map<string, string>();
    for (const part of parts) {
      const text = readable(part);
      if (text) unique.set(text.toLocaleLowerCase('en'), text);
    }
    const label = [...unique.values()].join(', ') || readable(p.label);
    if (!label || label.length > 1000) continue;
    const identity = JSON.stringify([label, lat, lng]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    suggestions.push({
      label,
      lat,
      lng,
      countryCode: countryFromText(p.countrycode ?? p.country_a ?? p.country_code ?? p.country ?? '') ??
        countryFromText(label),
      street: readable(p.street),
      city: readable(p.city ?? p.locality),
    });
  }
  if (payload.features.length && !suggestions.length) return invalidResponse();
  return suggestions;
}

function providerOrder(runtime: Runtime): SearchProvider[] {
  const preferred = runtime.env('GEOCODER_PROVIDER')?.trim().toLowerCase();
  const defaults = preferred === 'google' ? ['openrouteservice', 'photon', 'mygeocode'] : DEFAULT_PROVIDERS;
  const fallback = runtime.env('GEOCODER_PROVIDERS')?.split(',') ?? [...defaults, 'google'];
  const providers = (preferred ? [preferred, ...fallback] : fallback).map((entry) => {
    const name = entry.trim().toLowerCase();
    return name === 'ors' ? 'openrouteservice' : name;
  });
  if (
    !providers.length ||
    providers.some((provider) => provider !== 'google' && !DEFAULT_PROVIDERS.includes(provider as GeocoderProvider))
  ) {
    throw new HttpError(503, 'not_configured', 'Address search provider order is not configured correctly.');
  }
  return [...new Set(providers)] as SearchProvider[];
}

export type SearchInput = { query: string; bias: SearchPoint | null; country: string | null };

// Also used by a one-off deployment probe with a fixed public landmark. This is
// an internal helper, never an unauthenticated HTTP endpoint.
export async function fetchAddressProvider(
  provider: GeocoderProvider,
  input: SearchInput,
  runtime: Runtime,
  timeoutMs = PROVIDER_TIMEOUT_MS,
): Promise<AddressSearchSuggestion[]> {
  const prepared = prepareAddressQuery(input.query, input.bias, input.country);
  const { text: query, bias, country } = prepared;
  if ([...query].length < 3 || !prepared.words.length) {
    throw new ProviderFailure('bad_request', 'missing_search_text');
  }
  const key = provider === 'openrouteservice' ? runtime.env('ORS_API_KEY')?.trim() : undefined;
  if (provider === 'openrouteservice' && !key) {
    throw new HttpError(503, 'provider_key_missing', 'The address provider key is missing.');
  }
  if (provider === 'mygeocode' && [...query].length > 128) {
    throw new ProviderFailure('bad_request', 'query_length');
  }
  const url = new URL(
    provider === 'photon'
      ? 'https://photon.komoot.io/api/'
      : provider === 'openrouteservice'
      ? 'https://api.heigit.org/pelias/v1/autocomplete'
      : 'https://api.mygeocode.com/v1/autocomplete',
  );
  if (provider === 'photon') {
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '10');
    url.searchParams.set('lang', 'en');
    if (bias) {
      url.searchParams.set('lat', String(bias.lat));
      url.searchParams.set('lon', String(bias.lng));
    }
    if (country) url.searchParams.set('countrycode', country);
  } else if (provider === 'openrouteservice') {
    url.searchParams.set('text', query);
    url.searchParams.set('size', '10');
    if (bias) {
      url.searchParams.set('focus.point.lat', String(bias.lat));
      url.searchParams.set('focus.point.lon', String(bias.lng));
    }
    if (country) url.searchParams.set('boundary.country', country);
  } else {
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '10');
    url.searchParams.set('lang', 'en');
    if (bias) url.searchParams.set('proximity', `${bias.lat},${bias.lng}`);
    if (country) url.searchParams.set('countries', country);
  }
  const started = runtime.now();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let status: number | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new ProviderFailure('provider_down', 'timeout'));
      }, timeoutMs);
    });
    const request = (async () => {
      const response = await runtime.fetch(url, {
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'en',
          'User-Agent': `${USER_AGENT}${
            runtime.env('SUPABASE_URL')?.startsWith('https://') ? ` (+${runtime.env('SUPABASE_URL')})` : ''
          }`,
          ...(key ? { Authorization: key } : {}),
        },
        signal: controller.signal,
        redirect: 'error',
      });
      status = response.status;
      if (!response.ok) {
        const code = response.status === 429
          ? 'rate_limited'
          : provider === 'openrouteservice' && [401, 403].includes(response.status)
          ? 'provider_access_denied'
          : [400, 414, 422].includes(response.status)
          ? 'bad_request'
          : 'provider_down';
        throw new ProviderFailure(code, 'http_error', response.status);
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        return invalidResponse();
      }
      const candidates = suggestionsFrom(payload, provider);
      return rankAddressCandidates(candidates, prepared).slice(0, 6).map(({ label, lat, lng }) => ({
        label,
        lat,
        lng,
      }));
    })();
    const suggestions = await Promise.race([request, timeout]);
    console.info('address_search_provider', {
      provider,
      outcome: 'success',
      status,
      duration_ms: runtime.now() - started,
      result_count: suggestions.length,
    });
    return suggestions;
  } catch (error) {
    const failure = error instanceof ProviderFailure
      ? error
      : new ProviderFailure('provider_down', controller.signal.aborted ? 'timeout' : 'network');
    // Never log URLs, queries, response bodies, error objects or keys.
    console.warn('address_search_provider', {
      provider,
      outcome: failure.reason,
      status: failure.status ?? status ?? null,
      duration_ms: runtime.now() - started,
    });
    throw failure;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function createAddressSearch(providerTimeoutMs = PROVIDER_TIMEOUT_MS): OwnerAction {
  const cache = new Map<string, { expires: number; result: AddressSearchResult }>();
  return async (body, context) => {
    const { callerId, admin, runtime } = context;
    const resolve = body.action === 'resolve';
    if (body.action !== undefined && body.action !== 'search' && !resolve) {
      throw new HttpError(400, 'bad_request', 'Use search or resolve.');
    }
    const session = googleSession(body.session_token);
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if ([...query].length < 3 || [...query].length > 200 || /\p{Cc}/u.test(query)) {
      throw new HttpError(400, 'invalid_input', 'query must contain 3 to 200 characters.');
    }
    let bias = { lat: 25.2048, lng: 55.2708 };
    if (body.bias !== undefined) {
      if (!body.bias || typeof body.bias !== 'object' || Array.isArray(body.bias)) {
        throw new HttpError(400, 'invalid_input', 'bias must contain valid latitude and longitude.');
      }
      const input = body.bias as Record<string, unknown>;
      bias = { lat: coordinateInput(input, 'lat', 90), lng: coordinateInput(input, 'lng', 180) };
    }
    let country: string | null = null;
    if (body.country !== undefined && body.country !== null) {
      if (typeof body.country !== 'string' || !/^[a-z]{2}$/i.test(body.country)) {
        throw new HttpError(400, 'invalid_input', 'country must be a two-letter country code or null.');
      }
      country = body.country.toUpperCase();
    }
    const prepared = prepareAddressQuery(query, bias, country);
    if ([...prepared.text].length < 3 || !prepared.words.length) {
      throw new HttpError(
        400,
        'invalid_input',
        'Enter a street, building or city, followed by an optional country.',
      );
    }
    const providers = providerOrder(runtime);
    const hasOrsKey = Boolean(runtime.env('ORS_API_KEY')?.trim());
    const googleKey = runtime.env('GOOGLE_MAPS_API_KEY')?.trim();
    const availableProviders = providers.filter((provider) => {
      if (provider === 'openrouteservice') return hasOrsKey;
      if (provider === 'google') return Boolean(googleKey && session);
      return true;
    });
    if (!availableProviders.length && !resolve) {
      throw new HttpError(503, 'provider_key_missing', 'The address provider key is missing.');
    }
    const reservation = await admin.rpc('reserve_address_search', { p_owner_id: callerId });
    if (
      reservation.error || typeof reservation.data?.allowed !== 'boolean' ||
      (reservation.data.allowed && typeof reservation.data.reservation_id !== 'string')
    ) {
      console.error('address_search_state_failed', { stage: 'reserve' });
      throw new HttpError(503, 'not_configured', 'Address search rate-limit setup is incomplete.');
    }
    if (!reservation.data.allowed) {
      throw new HttpError(429, 'rate_limited', 'Too many address searches. Please wait a minute.');
    }
    let success = false;
    const findResult = async () => {
      const failures = new Set<FailureCode>();
      const captureFailure = (error: unknown) => {
        if (error instanceof HttpError) throw error;
        if (error instanceof GoogleFailure) {
          console.warn('address_search_provider', { provider: 'google', outcome: error.reason });
          failures.add(error.code === 'budget_unavailable' ? 'provider_down' : error.code);
        } else {
          failures.add(error instanceof ProviderFailure ? error.code : 'provider_down');
        }
      };
      if (resolve && googleKey && providers.includes('google')) {
        try {
          const resolved = await googlePlace(body, session, context, googleKey, providerTimeoutMs);
          success = true;
          return { body: { provider: 'google', resolved } };
        } catch (error) {
          captureFailure(error);
        }
      }
      const candidates = resolve ? availableProviders.filter((provider) => provider !== 'google') : availableProviders;
      if (!candidates.length && !failures.size) {
        throw new HttpError(503, 'provider_key_missing', 'The address provider key is missing.');
      }
      const useCache = !candidates.includes('google');
      const now = runtime.now();
      for (const [id, entry] of cache) if (entry.expires <= now) cache.delete(id);
      const cacheKey = JSON.stringify([
        callerId,
        candidates,
        prepared.text.toLocaleLowerCase('en'),
        prepared.bias,
        prepared.country,
      ]);
      const cached = useCache ? cache.get(cacheKey) : undefined;
      if (cached) {
        success = true;
        console.info('address_search_result', {
          provider: cached.result.provider,
          cached: true,
          result_count: cached.result.suggestions.length,
        });
        return { body: cached.result };
      }
      let emptyResult: AddressLookupResult | null = null;
      for (const provider of candidates) {
        try {
          const result = provider === 'google'
            ? { provider, suggestions: await googlePredictions(prepared, session!, context, googleKey!, providerTimeoutMs) }
            : { provider, suggestions: await fetchAddressProvider(provider, { query, bias, country }, runtime, providerTimeoutMs) };
          if (!result.suggestions.length) {
            emptyResult ??= result;
            continue;
          }
          if (useCache && result.provider !== 'google') {
            if (cache.size >= CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
            cache.set(cacheKey, { expires: runtime.now() + CACHE_MS, result });
          }
          success = true;
          console.info('address_search_result', {
            provider,
            cached: false,
            result_count: result.suggestions.length,
          });
          return { body: result };
        } catch (error) {
          captureFailure(error);
        }
      }
      if (emptyResult) {
        if (useCache && emptyResult.provider !== 'google') {
          if (cache.size >= CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
          cache.set(cacheKey, { expires: runtime.now() + CACHE_MS, result: emptyResult });
        }
        success = true;
        console.info('address_search_result', {
          provider: emptyResult.provider,
          cached: false,
          result_count: 0,
        });
        return { body: emptyResult };
      }
      if (failures.has('rate_limited')) {
        throw new HttpError(
          429,
          'rate_limited',
          'The address search rate limit has been reached. Please try again later.',
        );
      }
      if (failures.has('provider_down') || failures.has('provider_access_denied')) {
        throw new HttpError(
          503,
          'provider_down',
          'Address search is temporarily unavailable. Please try again.',
        );
      }
      throw new HttpError(
        400,
        'bad_request',
        'The address search was rejected. Check the address or try a shorter search.',
      );
    };
    let result;
    let failed = false;
    let failure: unknown;
    try {
      result = await findResult();
    } catch (error) {
      failed = true;
      failure = error;
    }
    const finished = await admin.rpc('finish_address_search', {
      p_owner_id: callerId,
      p_reservation_id: reservation.data.reservation_id,
      p_success: success,
    });
    if (finished.error || finished.data !== true) {
      console.error('address_search_state_failed', { stage: 'finish' });
      throw new HttpError(503, 'not_configured', 'Address search rate-limit setup could not be verified.');
    }
    if (failed) throw failure;
    return result!;
  };
}

export const searchAddress = createAddressSearch();
