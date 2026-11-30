import { HttpError, type OwnerContext } from './auth.ts';
import type { AddressQuery } from './addressQuery.ts';
import type { AddressSearchSuggestion, GoogleAddressPrediction } from './contracts.ts';
import { GoogleFailure, googleRequest } from './googleMaps.ts';

const PLACES = 'https://places.googleapis.com/v1';
const AUTOCOMPLETE_FIELDS = 'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text';
const DETAILS_FIELDS = 'id,displayName,formattedAddress,location';
const PLACE_ID = /^[a-zA-Z0-9_-]{1,512}$/;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SELECTION_MS = 10 * 60_000;
const encoder = new TextEncoder();

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function invalid(): never {
  throw new GoogleFailure('provider_down', 'invalid_response');
}

function label(value: unknown) {
  return typeof value === 'string' ? value.replace(/\p{Cc}/gu, ' ').trim().slice(0, 1000) : '';
}

export function googleSession(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !SESSION_ID.test(value)) {
    throw new HttpError(400, 'bad_request', 'Start a new address search and try again.');
  }
  return value;
}

async function signingKey(key: string) {
  return await crypto.subtle.importKey('raw', encoder.encode(`address-selection-v1:${key}`),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function selectionInput(ownerId: string, session: string, placeId: string, expires: number) {
  return encoder.encode(JSON.stringify([ownerId, session, placeId, expires]));
}

export async function googlePredictions(
  prepared: AddressQuery, session: string, context: OwnerContext, key: string, timeoutMs: number,
): Promise<GoogleAddressPrediction[]> {
  const payload = await googleRequest(context, key, `${PLACES}/places:autocomplete`, AUTOCOMPLETE_FIELDS, (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
    const suggestions = record(value).suggestions ?? [];
    if (!Array.isArray(suggestions)) return invalid();
    const rows = suggestions.flatMap((raw) => {
      const prediction = record(record(raw).placePrediction);
      const id = prediction.placeId;
      const text = label(record(prediction.text).text);
      return typeof id === 'string' && PLACE_ID.test(id) && text ? [{ place_id: id, label: text }] : [];
    });
    if (suggestions.length && !rows.length) return invalid();
    return rows.slice(0, 6);
  }, timeoutMs, {
    input: prepared.text, sessionToken: session, languageCode: 'en',
    ...(prepared.country ? { includedRegionCodes: [prepared.country === 'GB' ? 'uk' : prepared.country.toLowerCase()] } : {
      regionCode: 'AE',
      locationBias: { rectangle: {
        low: { latitude: 22.6, longitude: 51.4 },
        high: { latitude: 26.2, longitude: 56.5 },
      } },
    }),
  });
  if (!payload.length) return [];
  const signer = await signingKey(key);
  const expires = context.runtime.now() + SELECTION_MS;
  return await Promise.all(payload.map(async (row) => {
    const bytes = new Uint8Array(await crypto.subtle.sign(
      'HMAC', signer, selectionInput(context.callerId, session, row.place_id, expires),
    ));
    const proof = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return { ...row, selection: `${expires}.${proof}` };
  }));
}

export async function googlePlace(
  body: Record<string, unknown>, session: string | undefined, context: OwnerContext, key: string, timeoutMs: number,
): Promise<AddressSearchSuggestion> {
  const placeId = body.place_id;
  const match = typeof body.selection === 'string' ? /^(\d{1,16})\.([a-f0-9]{64})$/.exec(body.selection) : null;
  if (!session || typeof placeId !== 'string' || !PLACE_ID.test(placeId) || !match ||
    +match[1] <= context.runtime.now() || !await crypto.subtle.verify(
      'HMAC', await signingKey(key), Uint8Array.from(match[2].match(/../g)!, (byte) => parseInt(byte, 16)),
      selectionInput(context.callerId, session, placeId, +match[1]),
    )) {
    throw new HttpError(400, 'bad_request', 'Search again and select a current address suggestion.');
  }
  const url = new URL(`${PLACES}/places/${encodeURIComponent(placeId)}`);
  url.searchParams.set('sessionToken', session);
  return await googleRequest(context, key, url, DETAILS_FIELDS, (value) => {
    const place = record(value);
    const { latitude: lat, longitude: lng } = record(place.location);
    const name = label(place.formattedAddress) || label(record(place.displayName).text);
    if (place.id !== placeId || !name || typeof lat !== 'number' || typeof lng !== 'number' ||
      !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return invalid();
    return { label: name, lat, lng, source: 'google' };
  }, timeoutMs);
}
