import assert from 'node:assert/strict';
import { createAddressSearch } from '../_shared/searchAddress.ts';
import { HttpError, type OwnerContext, type Runtime } from '../_shared/auth.ts';
import type { AddressSearchResult } from '../_shared/contracts.ts';

const point = (properties: object, lat = 25.2, lng = 55.3) => ({
  properties,
  geometry: { type: 'Point', coordinates: [lng, lat] },
});
function setup() {
  const state = {
    env: { GEOCODER_PROVIDERS: 'photon' } as Record<string, string>,
    now: 0,
    allowed: true,
    limitFails: false,
    status: 200,
    networkError: false,
    invalidJson: false,
    payload: {
      features: [
        point({
          name: 'Site',
          housenumber: '12',
          street: 'Al Wasl Road',
          district: 'Jumeirah',
          city: 'Dubai',
          postcode: '12345',
          country: 'United Arab Emirates',
        }),
      ],
    } as unknown,
    requests: [] as Request[],
    owners: [] as string[],
    settlements: [] as boolean[],
    responses: {} as Record<string, { status?: number; payload?: unknown; hang?: boolean }>,
  };
  const runtime: Runtime = {
    env: (name) => state.env[name],
    now: () => state.now,
    fetch: (input, init) => {
      const request = new Request(input, init);
      state.requests.push(request);
      const override = state.responses[new URL(request.url).hostname];
      if (override?.hang) return new Promise<Response>(() => {});
      if (state.networkError) return Promise.reject(new Error('private-query-provider-canary'));
      return Promise.resolve(
        new Response(state.invalidJson ? '{' : JSON.stringify(override?.payload ?? state.payload), {
          status: override?.status ?? state.status,
        }),
      );
    },
  };
  const action = createAddressSearch(25);
  const context = {
    callerId: 'owner-one',
    runtime,
    admin: {
      rpc: (name: string, body: { p_owner_id: string; p_success?: boolean }) => {
        if (name === 'finish_address_search') {
          state.settlements.push(body.p_success!);
          return Promise.resolve({ data: true, error: null });
        }
        assert.equal(name, 'reserve_address_search');
        state.owners.push(body.p_owner_id);
        return Promise.resolve({
          data: { allowed: state.allowed, reservation_id: 'reservation-test' },
          error: state.limitFails ? { message: 'private-query-canary' } : null,
        });
      },
    },
  } as unknown as OwnerContext;
  const call = async (body: Record<string, unknown> = { query: 'Dubai' }, callerId = 'owner-one') =>
    (await action(body, { ...context, callerId })).body as AddressSearchResult;
  return { state, call };
}

Deno.test('Photon is keyless, identifies the app, uses a soft UAE focus and returns all readable address parts', async () => {
  const { state, call } = setup();
  assert.deepEqual(await call({ query: ' Dubai ' }), {
    provider: 'photon',
    suggestions: [{
      label: 'Site, 12 Al Wasl Road, Jumeirah, Dubai, 12345, United Arab Emirates',
      lat: 25.2,
      lng: 55.3,
    }],
  });
  const request = state.requests[0];
  const url = new URL(request.url);
  assert.equal(url.origin, 'https://photon.komoot.io');
  assert.equal(url.pathname, '/api/');
  assert.equal(url.searchParams.get('q'), 'Dubai');
  assert.equal(url.searchParams.get('limit'), '10');
  assert.equal(url.searchParams.get('lat'), '25.2048');
  assert.equal(url.searchParams.get('lon'), '55.2708');
  assert.equal(url.searchParams.get('countrycode'), null);
  assert.match(request.headers.get('User-Agent')!, /EmergencyElectricalService/);
  assert.equal(request.headers.has('Authorization'), false);
  assert.equal(request.redirect, 'error');
});

Deno.test('configured focus and country are passed to Photon and ORS autocomplete; ORS credentials stay in headers', async () => {
  for (const provider of ['photon', 'openrouteservice', 'ors']) {
    const { state, call } = setup();
    state.env = { GEOCODER_PROVIDERS: provider, ORS_API_KEY: 'private-ors-canary' };
    state.payload = { features: [point({ name: 'Sydney', country: 'Australia' }, -33.8688, 151.2093)] };
    const result = await call({ query: 'Sydney', bias: { lat: -33.8, lng: 151.2 }, country: 'au' });
    const request = state.requests[0];
    const url = new URL(request.url);
    if (provider === 'photon') {
      assert.equal(url.searchParams.get('countrycode'), 'AU');
      assert.equal(url.searchParams.get('lat'), '-33.8688');
      assert.equal(url.searchParams.get('lon'), '151.2093');
    } else {
      assert.equal(url.origin, 'https://api.heigit.org');
      assert.equal(url.pathname, '/pelias/v1/autocomplete');
      assert.equal(url.searchParams.get('text'), 'Sydney');
      assert.equal(url.searchParams.get('size'), '10');
      assert.equal(url.searchParams.get('focus.point.lat'), '-33.8688');
      assert.equal(url.searchParams.get('focus.point.lon'), '151.2093');
      assert.equal(url.searchParams.get('boundary.country'), 'AU');
      assert.equal(request.headers.get('Authorization'), 'private-ors-canary');
      assert.equal(result.provider, 'openrouteservice');
    }
    assert.ok(!request.url.includes('private-ors-canary'));
    assert.ok(!JSON.stringify(result).includes('private-ors-canary'));
  }
});

Deno.test('filter malformed features, deduplicate, keep worldwide/zero coordinates and return at most six clean results', async () => {
  const { state, call } = setup();
  state.payload = {
    features: [
      null,
      {},
      point({ name: 'Bad' }, 91),
      point({ name: 'Zero site' }, 0, -0.5),
      point({ name: 'Zero site' }, 0, -0.5),
      ...Array.from({ length: 8 }, (_, i) => point({ name: `World site ${i}` }, -33.8, 151.2)),
    ],
  };
  const { suggestions } = await call({ query: 'Site', bias: { lat: 0, lng: -0.5 } });
  assert.equal(suggestions.length, 6);
  assert.deepEqual(suggestions[0], { label: 'Zero site', lat: 0, lng: -0.5 });
  assert.deepEqual(Object.keys(suggestions[0]).sort(), ['label', 'lat', 'lng']);
  assert.equal(suggestions[1].lat, -33.8);
});

Deno.test('empty provider results are successful and cached, scoped by owner, bias and country, with a 60-second TTL', async () => {
  const { state, call } = setup();
  state.payload = { features: [] };
  assert.deepEqual((await call()).suggestions, []);
  await call({ query: ' dubai ' });
  assert.equal(state.requests.length, 1);
  assert.equal(state.owners.length, 2, 'cache hits still count against the owner limit');
  await call({ query: 'Dubai' }, 'owner-two');
  await call({ query: 'Dubai', country: 'AE' });
  await call({ query: 'Dubai', bias: { lat: 0, lng: 0 } });
  assert.equal(
    state.requests.length,
    3,
    'the inferred city focus shares a cache entry, and an explicit country filter gets its own entry',
  );
  await call({ query: 'Other site', country: 'AE' });
  await call({ query: 'Other site', bias: { lat: 0, lng: 0 } });
  assert.equal(state.requests.length, 5);
  state.now = 60_001;
  await call();
  assert.equal(state.requests.length, 6);
});

for (
  const body of [
    {},
    { query: 1 },
    { query: null },
    { query: 'ab' },
    { query: 'x'.repeat(201) },
    { query: 'bad\naddress' },
    { query: 'Dubai', bias: { lat: 91, lng: 0 } },
    { query: 'Dubai', bias: null },
    { query: 'Dubai', country: 'UAE' },
  ]
) {
  Deno.test(`invalid search input is rejected before the limiter or provider: ${JSON.stringify(body).slice(0, 65)}`, async () => {
    const { state, call } = setup();
    await assert.rejects(() => call(body), (error) => error instanceof HttpError && error.status === 400);
    assert.equal(state.requests.length, 0);
    assert.equal(state.owners.length, 0);
  });
}

Deno.test('owner limit denies cached requests and fails closed when the limiter is unavailable', async () => {
  const { state, call } = setup();
  await call();
  state.allowed = false;
  await assert.rejects(() => call(), (error) => error instanceof HttpError && error.status === 429);
  state.limitFails = true;
  await assert.rejects(
    () => call(),
    (error) => error instanceof HttpError && error.status === 503 && !error.message.includes('private-query'),
  );
  assert.equal(state.requests.length, 1);
});

Deno.test('unknown provider and missing ORS key fail before fetching', async () => {
  for (const [provider, code] of [['nominatim', 'not_configured'], ['openrouteservice', 'provider_key_missing']]) {
    const { state, call } = setup();
    state.env.GEOCODER_PROVIDERS = provider;
    await assert.rejects(
      () => call(),
      (error) => error instanceof HttpError && error.status === 503 && error.code === code,
    );
    assert.equal(state.requests.length, 0);
  }
});

for (const failure of ['network', 'json', 'shape', 'coordinates', '429', '401', '403', '500']) {
  Deno.test(`provider failure ${failure} is sanitized and retryable`, async () => {
    const { state, call } = setup();
    if (failure === 'network') state.networkError = true;
    else if (failure === 'json') state.invalidJson = true;
    else if (failure === 'shape') state.payload = { private: 'private-query-provider-canary' };
    else if (failure === 'coordinates') {
      state.payload = { features: [point({ name: 'private-query-provider-canary' }, 95)] };
    } else {
      state.status = Number(failure);
      state.payload = { error: 'private-query-provider-canary' };
    }
    await assert.rejects(() => call(), (error) =>
      error instanceof HttpError && error.status ===
        (failure === '429' ? 429 : 503) &&
      !error.message.includes('private-query'));
    assert.deepEqual(state.settlements, [false], 'failed provider calls release their owner slot');
    state.networkError = false;
    state.invalidJson = false;
    state.status = 200;
    state.payload = { features: [] };
    assert.deepEqual((await call()).suggestions, []);
    assert.equal(state.requests.length, 2, 'failures must not be cached');
  });
}
