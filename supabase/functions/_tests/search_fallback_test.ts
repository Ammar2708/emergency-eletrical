import assert from 'node:assert/strict';
import { createAddressSearch } from '../_shared/searchAddress.ts';
import { HttpError, type OwnerContext } from '../_shared/auth.ts';
import type { AddressSearchResult } from '../_shared/contracts.ts';

function setup(providers?: string, key?: string, preferred?: string) {
  const state = {
    hosts: [] as string[],
    settled: [] as boolean[],
    hangs: false,
    primaryStatus: 500,
    orsStatus: 200,
    secondaryStatus: 200,
    limit: true,
  };
  const action = createAddressSearch(15);
  const context = {
    callerId: 'owner',
    admin: {
      rpc: (name: string, body: { p_success?: boolean }) => {
        if (name === 'reserve_address_search') {
          return Promise.resolve({
            data: { allowed: state.limit, reservation_id: 'test' },
            error: null,
          });
        }
        state.settled.push(body.p_success!);
        return Promise.resolve({ data: true, error: null });
      },
    },
    runtime: {
      now: Date.now,
      env: (name: string) =>
        name === 'GEOCODER_PROVIDER' ? preferred : name === 'GEOCODER_PROVIDERS' ? providers : name === 'ORS_API_KEY' ? key : undefined,
      fetch: (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        state.hosts.push(url.hostname);
        assert.equal(request.redirect, 'error');
        assert.match(request.headers.get('User-Agent')!, /EmergencyElectricalService/);
        if (url.hostname === 'photon.komoot.io') {
          if (state.hangs) return new Promise<Response>(() => {});
          return Promise.resolve(new Response('{}', { status: state.primaryStatus }));
        }
        if (url.hostname === 'api.heigit.org') {
          assert.equal(request.headers.get('Authorization'), key);
          return Promise.resolve(
            new Response(
              JSON.stringify({
                features: [{
                  properties: { label: 'ORS site, Dubai, United Arab Emirates' },
                  geometry: { type: 'Point', coordinates: [55.3, 25.2] },
                }],
              }),
              { status: state.orsStatus },
            ),
          );
        }
        assert.equal(url.hostname, 'api.mygeocode.com');
        assert.equal(url.pathname, '/v1/autocomplete');
        assert.equal(url.searchParams.get('proximity'), '25.2048,55.2708');
        return Promise.resolve(
          new Response(JSON.stringify({ suggestions: [{ text: 'Free fallback site, Dubai, United Arab Emirates', lat: 25.2, lon: 55.3 }] }), {
            status: state.secondaryStatus,
          }),
        );
      },
    },
  } as unknown as OwnerContext;
  const call = async () => (await action({ query: 'Dubai' }, context)).body as AddressSearchResult;
  return { state, call };
}

for (const failure of [403, 429, 500, 'timeout'] as const) {
  Deno.test(`Photon ${failure} falls back to ORS and consumes only one successful owner slot`, async () => {
    const { state, call } = setup(undefined, 'server-key');
    if (failure === 'timeout') state.hangs = true;
    else state.primaryStatus = failure;
    assert.equal((await call()).provider, 'openrouteservice');
    assert.deepEqual(state.hosts, ['photon.komoot.io', 'api.heigit.org']);
    assert.deepEqual(state.settled, [true]);
  });
}

Deno.test('missing ORS key selects the keyless autocomplete provider with clean coordinates and labels', async () => {
  const { state, call } = setup();
  assert.deepEqual(await call(), {
    provider: 'mygeocode',
    suggestions: [{ label: 'Free fallback site, Dubai, United Arab Emirates', lat: 25.2, lng: 55.3 }],
  });
  assert.deepEqual(state.hosts, ['photon.komoot.io', 'api.mygeocode.com']);
  assert.deepEqual(state.settled, [true]);
});

Deno.test('explicit provider order is respected and successful cached results do not repeat provider calls', async () => {
  const { state, call } = setup('mygeocode,photon');
  await call();
  await call();
  assert.deepEqual(state.hosts, ['api.mygeocode.com']);
  assert.deepEqual(state.settled, [true, true]);
});

Deno.test('the preferred provider goes first even when the configured fallback list puts Photon first', async () => {
  const { state, call } = setup('photon,openrouteservice,mygeocode', 'mock-key', 'openrouteservice');
  assert.equal((await call()).provider, 'openrouteservice');
  assert.deepEqual(state.hosts, ['api.heigit.org']);
  assert.deepEqual(state.settled, [true]);
});

Deno.test('rejected preferred ORS access falls back in configured order and uses one owner slot', async () => {
  const { state, call } = setup('photon,openrouteservice,mygeocode', 'mock-key', 'openrouteservice');
  state.orsStatus = 403;
  state.primaryStatus = 403;
  assert.equal((await call()).provider, 'mygeocode');
  assert.deepEqual(state.hosts, ['api.heigit.org', 'photon.komoot.io', 'api.mygeocode.com']);
  assert.deepEqual(state.settled, [true]);
});

Deno.test('a missing preferred key does not mask an outage of configured fallbacks or use an owner slot', async () => {
  const { state, call } = setup('photon,mygeocode', undefined, 'openrouteservice');
  state.secondaryStatus = 503;
  await assert.rejects(
    call,
    (error) => error instanceof HttpError && error.status === 503 && error.code === 'provider_down',
  );
  assert.deepEqual(state.hosts, ['photon.komoot.io', 'api.mygeocode.com']);
  assert.deepEqual(state.settled, [false]);
});

Deno.test('an upstream bad request releases the owner slot and remains distinct from an outage', async () => {
  const { state, call } = setup('photon');
  state.primaryStatus = 400;
  await assert.rejects(
    call,
    (error) => error instanceof HttpError && error.status === 400 && error.code === 'bad_request',
  );
  assert.deepEqual(state.settled, [false]);
});

Deno.test('all providers down release the reservation; an owner limit blocks all provider calls', async () => {
  const { state, call } = setup();
  state.secondaryStatus = 503;
  await assert.rejects(
    call,
    (error) => error instanceof HttpError && error.status === 503 && error.code === 'provider_down',
  );
  assert.deepEqual(state.settled, [false]);
  state.limit = false;
  await assert.rejects(
    call,
    (error) => error instanceof HttpError && error.status === 429 && error.code === 'rate_limited',
  );
  assert.equal(state.hosts.length, 2);
});

Deno.test('all provider quotas exhausted return rate_limited, without consuming owner allowance', async () => {
  const { state, call } = setup();
  state.primaryStatus = 429;
  state.secondaryStatus = 429;
  await assert.rejects(
    call,
    (error) => error instanceof HttpError && error.status === 429 && error.code === 'rate_limited',
  );
  assert.deepEqual(state.settled, [false]);
});
