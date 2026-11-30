import assert from 'node:assert/strict';
import { HttpError, type OwnerContext } from '../_shared/auth.ts';
import { createAddressSearch } from '../_shared/searchAddress.ts';
import { createTravelTime } from '../_shared/travel.ts';
import type { AddressLookupResult, TravelTimeResult } from '../_shared/contracts.ts';
import { GOOGLE_MAPS_DAILY_CAP } from '../_shared/googleMaps.ts';

const KEY = 'fixture-private-google-credential';
const SESSION = '12345678-1234-4234-9234-123456789012';
const PLACE = 'google-place-fixture';
const json = (body: unknown, status = 200) => Response.json(body, { status });

function setup() {
  const state = {
    mode: 'ok' as 'ok' | 'empty' | '403' | '429' | 'timeout' | 'echo',
    statusCap: false,
    ownerCap: false,
    urls: [] as string[],
    payloads: [] as Record<string, unknown>[],
    masks: [] as string[],
    budget: [] as boolean[],
    owner: [] as boolean[],
    env: { GOOGLE_MAPS_API_KEY: KEY, GEOCODER_PROVIDER: 'google', ROUTING_PROVIDER: 'google',
      ORS_API_KEY: 'ors-fixture' } as Record<string, string>,
  };
  const admin = {
    rpc: (name: string, body: { p_success?: boolean; p_daily_cap?: number }) => {
      if (name === 'reserve_address_search') return { data: { allowed: !state.ownerCap, reservation_id: 'owner' } };
      if (name === 'finish_address_search') { state.owner.push(body.p_success!); return { data: true }; }
      if (name === 'reserve_google_maps_request') {
        assert.equal(body.p_daily_cap, GOOGLE_MAPS_DAILY_CAP);
        return { data: state.statusCap ? null : 'budget' };
      }
      assert.equal(name, 'finish_google_maps_request');
      state.budget.push(body.p_success!);
      return { data: null };
    },
  };
  const point = { employee_id: 'employee', full_name: 'Employee', lat: 25.2, lng: 55.3,
    updated_at: '2026-11-25T00:00:00Z', distance_meters: 500 };
  const userClient = {
    rpc: () => ({ range: () => ({ data: [point], error: null }) }),
    from: (table: string) => ({
      select: () => ({
        in: () => table === 'attendance'
          ? { is: () => ({ range: () => ({ data: [{ employee_id: 'employee' }] }) }) }
          : { eq: () => ({ eq: () => ({ data: [{ id: 'employee' }] }) }) },
      }),
    }),
  };
  const runtime = {
    env: (name: string) => state.env[name],
    now: Date.now,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      state.urls.push(url.hostname + url.pathname);
      if (url.hostname === 'api.heigit.org') {
        if (url.pathname.includes('/directions/')) return json({ routes: [{ summary: { duration: 180, distance: 600 } }] });
        return json({ features: [{ properties: { label: 'Fallback, Dubai, United Arab Emirates' },
          geometry: { type: 'Point', coordinates: [55.3, 25.2] } }] });
      }
      assert.ok(request.headers.get('X-Goog-Api-Key') === KEY);
      assert.ok(!request.url.includes(KEY));
      assert.equal(request.redirect, 'error');
      state.masks.push(request.headers.get('X-Goog-FieldMask')!);
      if (request.method === 'POST') state.payloads.push(await request.json());
      if (state.mode === '403' || state.mode === '429') return json({ error: { message: KEY } }, Number(state.mode));
      if (state.mode === 'timeout') return await new Promise<Response>(() => {});
      if (state.mode === 'echo') return json({ credential: KEY });
      if (url.hostname === 'routes.googleapis.com') {
        return json(state.mode === 'empty' ? [{ status: {} }] : [{ status: {}, duration: '42.5s', distanceMeters: 125 }]);
      }
      if (url.pathname.endsWith('places:autocomplete')) {
        return json(state.mode === 'empty' ? {} : { suggestions: [
          { placePrediction: { placeId: PLACE, text: { text: 'Google result' } } },
        ] });
      }
      assert.ok(url.searchParams.get('sessionToken') === SESSION);
      return json({ id: PLACE, formattedAddress: 'A selected street', location: { latitude: 25.2, longitude: 55.3 } });
    },
  };
  const context = { callerId: 'owner', admin, userClient, runtime } as unknown as OwnerContext;
  const search = createAddressSearch(35);
  const routes = createTravelTime(35);
  return { state, context, search, routes };
}

Deno.test('Google predictions are never cached and only a signed selection can fetch Details with the same session', async () => {
  const { state, search, context } = setup();
  const input = { query: 'Dubai', session_token: SESSION };
  const result = (await search(input, context)).body as AddressLookupResult;
  assert.equal(result.provider, 'google');
  if (result.provider !== 'google') return;
  const row = result.suggestions[0];
  assert.equal(state.urls.length, 1);
  assert.ok(!('lat' in row));
  assert.ok(!JSON.stringify(result).includes(KEY));
  assert.ok(state.payloads[0].sessionToken === SESSION);
  assert.equal(state.payloads[0].regionCode, 'AE');
  assert.ok(state.payloads[0].locationBias);
  await search({ ...input, query: 'chruch lane, london, uk' }, context);
  assert.deepEqual(state.payloads[1].includedRegionCodes, ['uk']);
  assert.equal(state.payloads[1].regionCode, undefined);
  await search(input, context);
  assert.equal(state.urls.length, 3);
  await assert.rejects(() => search({ ...input, ...row, action: 'resolve' }, { ...context, callerId: 'other' }),
    (error) => error instanceof HttpError && error.status === 400);
  assert.equal(state.urls.length, 3);
  const resolved = (await search({ ...input, ...row, action: 'resolve' }, context)).body;
  assert.deepEqual(resolved, { provider: 'google', resolved: { label: 'A selected street', lat: 25.2, lng: 55.3, source: 'google' } });
  assert.equal(state.masks.at(-1), 'id,displayName,formattedAddress,location');
  assert.deepEqual(state.budget, [true, true, true, true]);
  assert.deepEqual(state.owner, [true, true, true, false, true]);
});

for (const mode of ['empty', '403', '429', 'timeout', 'echo', 'cap'] as const) {
  Deno.test(`Google ${mode} uses ORS fallback without leaking the mock credential`, async () => {
    const { state, search, routes, context } = setup();
    if (mode === 'cap') state.statusCap = true;
    else state.mode = mode;
    const logs: unknown[] = [];
    const original = { info: console.info, warn: console.warn, error: console.error };
    console.info = console.warn = console.error = (...args: unknown[]) => { logs.push(args); };
    try {
      const address = (await search({ query: 'Dubai', session_token: SESSION }, context)).body as AddressLookupResult;
      const travel = (await routes({ dest_lat: 25.2, dest_lng: 55.3 }, context)).body as TravelTimeResult;
      assert.equal(address.provider, 'openrouteservice');
      assert.equal(travel.employees[0].routing_source, 'openrouteservice');
      assert.deepEqual(state.urls.map((url) => url.split('/')[0]), mode === 'cap'
        ? ['api.heigit.org', 'api.heigit.org']
        : ['places.googleapis.com', 'api.heigit.org', 'routes.googleapis.com', 'api.heigit.org']);
      assert.deepEqual(state.budget, mode === 'cap' ? [] : [mode === 'empty', false]);
      assert.ok(!JSON.stringify([address, travel, logs]).includes(KEY));
      assert.ok(!JSON.stringify(logs).includes('Dubai'));
    } finally { Object.assign(console, original); }
  });
}

Deno.test('Google empty results are valid, but a blocked owner cannot call Google', async () => {
  const { state, search, context } = setup();
  state.mode = 'empty';
  state.env.GEOCODER_PROVIDERS = 'google';
  const input = { query: 'Dubai', session_token: SESSION };
  assert.deepEqual((await search(input, context)).body, { suggestions: [], provider: 'google' });
  state.ownerCap = true;
  await assert.rejects(() => search(input, context), (error) => error instanceof HttpError && error.status === 429);
  assert.equal(state.urls.length, 1);
});

Deno.test('Google Routes masks only three fields and defaults to traffic-unaware routing', async () => {
  const { state, routes, context } = setup();
  const input = { dest_lat: 25.2, dest_lng: 55.3 };
  const result = (await routes(input, context)).body as TravelTimeResult;
  assert.equal(result.employees[0].routing_source, 'google');
  assert.equal(result.employees[0].duration_seconds, 42.5);
  assert.equal(result.employees[0].distance_meters, 125);
  assert.equal(state.payloads[0].routingPreference, 'TRAFFIC_UNAWARE');
  assert.equal(state.masks[0], 'duration,distanceMeters,status');
  await routes({ ...input, traffic: true }, context);
  assert.equal(state.payloads[1].routingPreference, 'TRAFFIC_AWARE');
  assert.deepEqual(state.budget, [true, true]);
});
