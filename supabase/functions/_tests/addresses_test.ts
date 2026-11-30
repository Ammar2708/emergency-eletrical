import assert from 'node:assert/strict';
import { addressAutocomplete } from '../_shared/addresses.ts';
import { HttpError, type OwnerContext, type Runtime } from '../_shared/auth.ts';

const feature = (id: string, lat = 25.2, lng = 55.3) => ({
  properties: { gid: id, label: `Address ${id}, Dubai` },
  geometry: { type: 'Point', coordinates: [lng, lat] },
});

function setup() {
  const state = {
    key: 'private-ors-test-key' as string | undefined,
    status: 200,
    payload: { features: [feature('one')] } as unknown,
    networkError: false,
    invalidJson: false,
    requests: [] as Request[],
  };
  const runtime: Runtime = {
    now: () => 0,
    env: (name) => name === 'ORS_API_KEY' ? state.key : undefined,
    fetch: (input, init) => {
      const request = new Request(input, init);
      state.requests.push(request);
      if (state.networkError) return Promise.reject(new Error('private network detail'));
      return Promise.resolve(new Response(state.invalidJson ? '{bad json' : JSON.stringify(state.payload), {
        status: state.status, headers: { 'Content-Type': 'application/json' },
      }));
    },
  };
  const call = (query: unknown) => addressAutocomplete({ query }, { runtime } as OwnerContext);
  return { state, call };
}

Deno.test('address autocomplete uses the current Pelias endpoint, server-only header key and validated coordinates', async () => {
  const { state, call } = setup();
  const result = await call(' Dubai ');
  assert.deepEqual(result.body, { suggestions: [{ id: 'one', address: 'Address one, Dubai', lat: 25.2, lng: 55.3 }] });
  assert.equal(state.requests.length, 1);
  const request = state.requests[0];
  const url = new URL(request.url);
  assert.equal(url.origin, 'https://api.heigit.org');
  assert.equal(url.pathname, '/pelias/v1/autocomplete');
  assert.equal(url.searchParams.get('text'), 'Dubai');
  assert.equal(url.searchParams.get('size'), '5');
  assert.equal(request.headers.get('Authorization'), state.key);
  assert.ok(!request.url.includes(state.key!));
  assert.ok(!JSON.stringify(result).includes(state.key!));
  assert.equal(request.redirect, 'error');
});

Deno.test('address autocomplete filters invalid features, deduplicates, preserves zero/south-west coordinates and caps at five', async () => {
  const { state, call } = setup();
  state.payload = { features: [null, {}, feature('bad', 91), feature('zero', 0, -0.5), feature('zero'),
    ...Array.from({ length: 8 }, (_, index) => feature(String(index)))] };
  const result = await call('Dubai');
  const suggestions = (result.body as { suggestions: { lat: number; lng: number; id: string }[] }).suggestions;
  assert.equal(suggestions.length, 5);
  assert.deepEqual(suggestions[0], { id: 'zero', address: 'Address zero, Dubai', lat: 0, lng: -0.5 });
  assert.equal(new Set(suggestions.map((item) => item.id)).size, 5);
});

Deno.test('no address matches is a successful empty result', async () => {
  const { state, call } = setup();
  state.payload = { features: [] };
  assert.deepEqual((await call('Unknown')).body, { suggestions: [] });
});

for (const query of ['', 'ab', 'x'.repeat(201), 123, null]) {
  Deno.test(`invalid address query is rejected before provider access (${String(query).slice(0, 8)})`, async () => {
    const { state, call } = setup();
    await assert.rejects(() => call(query), (error) => error instanceof HttpError && error.status === 400);
    assert.equal(state.requests.length, 0);
  });
}

Deno.test('missing ORS key fails closed without provider access', async () => {
  const { state, call } = setup();
  state.key = undefined;
  await assert.rejects(() => call('Dubai'), (error) => error instanceof HttpError && error.status === 503 && error.code === 'address_search_configuration');
  assert.equal(state.requests.length, 0);
});

for (const [providerStatus, expectedStatus, code] of [
  [429, 429, 'address_search_rate_limited'],
  [401, 503, 'address_search_configuration'],
  [403, 503, 'address_search_configuration'],
  [500, 503, 'address_search_unavailable'],
] as const) {
  Deno.test(`provider ${providerStatus} becomes sanitized ${expectedStatus} ${code}`, async () => {
    const { state, call } = setup();
    state.status = providerStatus;
    state.payload = { error: 'private-provider-canary' };
    await assert.rejects(() => call('Dubai'), (error) => error instanceof HttpError && error.status === expectedStatus && error.code === code && !error.message.includes('private-provider-canary'));
  });
}

for (const failure of ['networkError', 'invalidJson', 'invalidShape', 'invalidCoordinates'] as const) {
  Deno.test(`provider ${failure} is sanitized`, async () => {
    const { state, call } = setup();
    if (failure === 'networkError' || failure === 'invalidJson') state[failure] = true;
    if (failure === 'invalidShape') state.payload = { private: 'provider detail' };
    if (failure === 'invalidCoordinates') state.payload = { features: [feature('invalid', 95)] };
    await assert.rejects(() => call('Dubai'), (error) => error instanceof HttpError && error.status === (failure === 'networkError' ? 503 : 502) && !error.message.includes('private'));
  });
}
