import assert from 'node:assert/strict';
import { type OwnerAction, ownerEndpoint, type Runtime } from '../_shared/auth.ts';
import {
  createEmployee,
  removeEmployee,
  resetEmployeePassword,
  signoutDevice,
} from '../_shared/employees.ts';
import { getTravelTime } from '../_shared/travel.ts';
import { addressAutocomplete } from '../_shared/addresses.ts';
import { createAddressSearch } from '../_shared/searchAddress.ts';
import { addressEndpoint } from '../_shared/addressEndpoint.ts';

const OWNER = '10000000-0000-4000-8000-000000000001';
const EMPLOYEE = '10000000-0000-4000-8000-000000000002';
const OTHER = '10000000-0000-4000-8000-000000000003';
const INACTIVE = '10000000-0000-4000-8000-000000000004';
const CLOCKED_OUT = '10000000-0000-4000-8000-000000000005';
const DEVICE = '20000000-0000-4000-8000-000000000001';
const validEmployee = {
  email: 'worker@example.com',
  password: 'test-password',
  full_name: 'Test Worker',
  phone: '0501234567',
};
const actions: [string, OwnerAction, Record<string, unknown>][] = [
  ['create-employee', createEmployee, validEmployee],
  ['remove-employee', removeEmployee, { employee_id: EMPLOYEE }],
  ['reset-employee-password', resetEmployeePassword, { employee_id: EMPLOYEE, new_password: 'new-password' }],
  ['signout-device', signoutDevice, { device_id: DEVICE }],
  ['get-travel-time', getTravelTime, { dest_lat: 25.2, dest_lng: 55.3 }],
  ['address-autocomplete', addressAutocomplete, { query: 'Dubai' }],
  ['search-address', createAddressSearch(), { query: 'Dubai' }],
];

function setup() {
  const state = {
    role: 'owner' as string | null,
    active: true,
    invalidJwt: false,
    authServiceFails: false,
    ownerProfileReadFails: false,
    ownerRpcFails: false,
    ownerRpcUnauthorized: false,
    targetRole: 'employee',
    profileInsertFails: false,
    profileInsertCode: '',
    createUserError: null as { status: number; code: string } | null,
    cleanupFails: false,
    routingFails: false,
    geocodingFails: false,
    revocationFails: false,
    sessionValid: true,
    env: {
      SUPABASE_URL: 'https://unit-test.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'fake-server-key',
      SUPABASE_ANON_KEY: 'fake-public-key',
      ORS_API_KEY: 'fake-routing-key',
      ALLOWED_ORIGIN: 'https://staff.example.com',
    } as Record<string, string>,
    calls: [] as {
      method: string;
      url: URL;
      body: Record<string, unknown> | null;
      authorization: string | null;
    }[],
  };
  const json = (body: unknown, status = 200) =>
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  const runtime: Runtime = {
    env: (name) => state.env[name],
    now: () => Date.parse('2026-11-22T12:00:00Z'),
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const text = await request.text();
      const body = text ? JSON.parse(text) : null;
      state.calls.push({
        method: request.method,
        url,
        body,
        authorization: request.headers.get('Authorization'),
      });
      const rows = (value: unknown[]) =>
        json(request.headers.get('Accept')?.includes('vnd.pgrst.object') ? value[0] ?? null : value);
      if (url.pathname === '/rest/v1/rpc/is_owner') {
        assert.equal(request.headers.get('Authorization'), 'Bearer caller-jwt');
        if (state.ownerRpcUnauthorized) return json({ code: 'PGRST303', message: 'JWT expired' }, 401);
        return state.ownerRpcFails
          ? json({ code: '42501', message: 'permission denied for function app_session_valid' }, 403)
          : json(state.sessionValid);
      }
      if (url.pathname === '/rest/v1/rpc/reserve_address_search') {
        assert.equal(request.headers.get('Authorization'), 'Bearer fake-server-key');
        assert.deepEqual(body, { p_owner_id: OWNER });
        return json({ allowed: true, reservation_id: '20000000-0000-4000-8000-000000000099' });
      }
      if (url.pathname === '/rest/v1/rpc/finish_address_search') return json(true);
      if (url.hostname === 'api.mygeocode.com') return state.geocodingFails ? json({}, 500) : json({ suggestions: [] });
      if (url.hostname === 'photon.komoot.io') {
        if (state.geocodingFails) return json({ error: 'private-query-canary' }, 500);
        return json({ features: [{ properties: { name: 'Dubai', country: 'United Arab Emirates' }, geometry: { type: 'Point', coordinates: [55.3, 25.2] } }] });
      }
      if (url.pathname === '/auth/v1/user') {
        if (state.authServiceFails) return json({ code: 'unexpected_failure', message: 'Auth unavailable' }, 500);
        return state.invalidJwt
          ? json({ message: 'Invalid token' }, 401)
          : json({ id: OWNER, aud: 'authenticated', user_metadata: { role: 'owner' } });
      }
      if (url.pathname === '/rest/v1/profiles') {
        if (request.method === 'POST') {
          return state.profileInsertFails
            ? json({ code: state.profileInsertCode, message: 'private database detail: secret=do-not-expose' }, 400)
            : json(null, 201);
        }
        if (request.method === 'PATCH') return rows([{ id: EMPLOYEE }]);
        const id = url.searchParams.get('id');
        if (id === `eq.${OWNER}` && state.ownerProfileReadFails) {
          assert.equal(request.headers.get('Authorization'), 'Bearer fake-server-key');
          return json({
            code: '42501',
            message: 'permission denied for table profiles',
            details: 'private database diagnostic',
            hint: 'grant select on table public.profiles to service_role',
          }, 403);
        }
        if (id?.startsWith('in.')) {
          assert.equal(url.searchParams.get('active'), 'eq.true');
          return rows([EMPLOYEE, OTHER, CLOCKED_OUT].map((id) => ({ id })));
        }
        return id === `eq.${OWNER}`
          ? rows(state.role ? [{ id: OWNER, role: state.role, active: state.active }] : [])
          : rows([{ id: EMPLOYEE, role: state.targetRole, active: true }]);
      }
      if (url.pathname === '/auth/v1/admin/users' && request.method === 'POST') {
        if (state.createUserError) return json({ error_code: state.createUserError.code, message: 'private account details' }, state.createUserError.status);
        return json({ id: EMPLOYEE, email: validEmployee.email });
      }
      if (url.pathname.startsWith('/auth/v1/admin/users/')) {
        if (request.method === 'DELETE') {
          return state.cleanupFails ? json({ message: 'private cleanup failure' }, 500) : json({});
        }
        return json({ id: EMPLOYEE });
      }
      if (url.pathname === '/rest/v1/devices') {
        if (request.method === 'GET') {
          assert.equal(url.searchParams.get('id'), `eq.${DEVICE}`);
          return rows([{ id: DEVICE, employee_id: EMPLOYEE }]);
        }
        return json(null, 204);
      }
      if (url.pathname === '/rest/v1/rpc/revoke_employee_sessions') {
        assert.equal(request.headers.get('Authorization'), 'Bearer fake-server-key');
        assert.equal(body.p_employee_id, EMPLOYEE);
        return state.revocationFails ? json({ message: 'private SQL error' }, 500) : json(2);
      }
      if (url.pathname === '/rest/v1/rpc/nearest_employees') {
        assert.equal(request.headers.get('Authorization'), 'Bearer caller-jwt');
        assert.deepEqual(body, { task_lat: 25.2, task_lng: 55.3 });
        return rows([EMPLOYEE, OTHER, INACTIVE, CLOCKED_OUT].map((id, index) => ({
          employee_id: id,
          full_name: `Worker ${index}`,
          phone: null,
          email: null,
          lat: 25.2 + index * 0.01,
          lng: 55.3,
          updated_at: '2026-11-22T11:58:00Z',
          distance_meters: (index + 1) * 1000,
        })));
      }
      if (url.pathname === '/rest/v1/attendance') {
        assert.equal(url.searchParams.get('clock_out_at'), 'is.null');
        return rows([EMPLOYEE, OTHER, INACTIVE].map((employee_id) => ({ employee_id })));
      }
      if (url.hostname === 'api.heigit.org' && url.pathname.startsWith('/openrouteservice/v2/directions/')) {
        assert.equal(request.headers.get('Authorization'), 'fake-routing-key');
        assert.equal(url.pathname, '/openrouteservice/v2/directions/driving-car/json');
        assert.deepEqual(body.coordinates[1], [55.3, 25.2]);
        return state.routingFails
          ? json({ error: 'private provider detail' }, 429)
          : json({ routes: [{ summary: { distance: 2500, duration: 300 } }] });
      }
      if (url.hostname === 'api.heigit.org') {
        if (state.geocodingFails) return json({ error: 'private-query-canary' }, 500);
        assert.equal(url.pathname, '/pelias/v1/autocomplete');
        assert.equal(request.headers.get('Authorization'), 'fake-routing-key');
        return json({ features: [{ properties: { gid: 'osm:address:1', label: 'Dubai address' }, geometry: { type: 'Point', coordinates: [55.3, 25.2] } }] });
      }
      if (url.hostname === 'routing.example.com') {
        return json({ routes: [{ distance: 2600, duration: 320 }] });
      }
      throw new Error(`Unexpected test request: ${request.method} ${url.pathname}`);
    },
  };
  const call = (action: OwnerAction, body: unknown, token = 'caller-jwt') =>
    ownerEndpoint(action, runtime)(
      new Request('https://function.example.com', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  const writes = () =>
    state.calls.filter((call) => call.method !== 'GET' && call.url.pathname !== '/rest/v1/rpc/is_owner');
  return { state, runtime, call, writes };
}

for (const [name, action, input] of actions) {
  Deno.test(`${name}: non-owner receives 403 before any privileged operation`, async () => {
    const { state, call, writes } = setup();
    state.role = 'employee';
    const response = await call(action, input);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code, 'forbidden');
    assert.equal(writes().length, 0);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  });
}

Deno.test('an employee cannot create another employee, even with owner in JWT metadata', async () => {
  const { state, call, writes } = setup();
  state.role = 'employee';
  assert.equal((await call(createEmployee, { ...validEmployee, role: 'owner' })).status, 403);
  assert.equal(writes().length, 0);
});

Deno.test('search-address authenticates native owners, handles CORS preflight and rejects a revoked session', async () => {
  const { state, call, runtime } = setup();
  const action = createAddressSearch();
  const result = await call(action, { query: 'Dubai' });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { provider: 'photon', suggestions: [{ label: 'Dubai, United Arab Emirates', lat: 25.2, lng: 55.3 }] });
  const beforePreflight = state.calls.length;
  const response = await ownerEndpoint(action, runtime)(new Request('https://function.example', {
    method: 'OPTIONS', headers: { Origin: 'https://staff.example.com' },
  }));
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://staff.example.com');
  assert.equal(state.calls.length, beforePreflight);
  state.sessionValid = false;
  assert.equal((await call(action, { query: 'Dubai' })).status, 401);
});

Deno.test('search-address provider failures never log the typed address or provider details', async () => {
  const { state, call } = setup();
  state.geocodingFails = true;
  const messages: unknown[][] = [];
  const original = { error: console.error, warn: console.warn, info: console.info };
  console.error = console.warn = console.info = (...args: unknown[]) => { messages.push(args); };
  try {
    const response = await call(createAddressSearch(), { query: 'private-query-canary' });
    assert.equal(response.status, 503);
    assert.ok(!JSON.stringify(await response.json()).includes('private-query-canary'));
    assert.ok(!JSON.stringify(messages).includes('private-query-canary'));
  } finally { Object.assign(console, original); }
});

Deno.test('search endpoint returns unauthorized for non-owners and not_configured for missing CORS setup, without changing access rules', async () => {
  const { state, runtime } = setup();
  const endpoint = addressEndpoint(createAddressSearch(), runtime);
  const request = () => new Request('https://test', { method: 'POST', headers: { Authorization: 'Bearer caller-jwt' }, body: JSON.stringify({ query: 'Dubai' }) });
  state.role = 'employee';
  let response = await endpoint(request());
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error.code, 'unauthorized');
  state.role = 'owner';
  state.env.ALLOWED_ORIGIN = '';
  response = await endpoint(request());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'not_configured');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
});

Deno.test('search endpoint distinguishes malformed requests from a missing provider key', async () => {
  const { state, runtime } = setup();
  const endpoint = addressEndpoint(createAddressSearch(), runtime);
  const request = (body: string) => new Request('https://test', {
    method: 'POST', headers: { Authorization: 'Bearer caller-jwt' }, body,
  });
  for (const body of ['{', '{"query":"Dubai","bias":{"lat":91,"lng":0}}']) {
    const response = await endpoint(request(body));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'bad_request');
  }
  state.env.GEOCODER_PROVIDERS = 'openrouteservice';
  delete state.env.ORS_API_KEY;
  const response = await endpoint(request('{"query":"Dubai"}'));
  assert.equal(response.status, 503);
  assert.deepEqual((await response.json()).error, {
    code: 'not_configured',
    reason: 'provider_key_missing',
    message: 'The address provider key is missing.',
  });
  assert.ok(!state.calls.some(({ url }) => url.pathname.endsWith('/reserve_address_search')));
});

Deno.test('address autocomplete supports native owners and localhost preflight with exact CORS and owner verification', async () => {
  const { state, call, runtime } = setup();
  state.env.ALLOWED_ORIGIN = 'http://localhost:8081,https://staff.example.com';
  assert.equal((await call(addressAutocomplete, { query: 'Dubai' })).status, 200);
  const handler = ownerEndpoint(addressAutocomplete, runtime);
  const beforePreflight = state.calls.length;
  const preflight = await handler(new Request('https://test', { method: 'OPTIONS', headers: { Origin: 'http://localhost:8081' } }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'http://localhost:8081');
  assert.equal(state.calls.length, beforePreflight);
  const response = await handler(new Request('https://test', {
    method: 'POST', headers: { Origin: 'http://localhost:8081', Authorization: 'Bearer caller-jwt' },
    body: JSON.stringify({ query: 'Dubai' }),
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'http://localhost:8081');
  assert.deepEqual(await response.json(), { suggestions: [{ id: 'osm:address:1', address: 'Dubai address', lat: 25.2, lng: 55.3 }] });
});

for (const [role, active] of [['owner', false], [null, true], ['administrator', true]] as const) {
  Deno.test(`inactive/missing/unsupported owner profile is forbidden (${role}, ${active})`, async () => {
    const { state, call } = setup();
    state.role = role;
    state.active = active;
    assert.equal((await call(createEmployee, validEmployee)).status, 403);
  });
}

Deno.test('missing or invalid JWT returns 401; OPTIONS needs no credentials', async () => {
  const { state, runtime, call } = setup();
  const handler = ownerEndpoint(createEmployee, runtime);
  assert.equal((await handler(new Request('https://test', { method: 'POST' }))).status, 401);
  const options = await handler(new Request('https://test', { method: 'OPTIONS' }));
  assert.equal(options.status, 204);
  assert.equal(state.calls.length, 0);
  state.invalidJwt = true;
  assert.equal((await call(createEmployee, validEmployee)).status, 401);
});

for (const [failure, code, underlyingMessage] of [
  ['ownerProfileReadFails', 'authorization_failed', 'permission denied for table profiles'],
  ['ownerRpcFails', 'authorization_failed', 'permission denied for function app_session_valid'],
  ['authServiceFails', 'authentication_failed', 'Auth unavailable'],
] as const) {
  Deno.test(`${failure}: logs the real server error, returns sanitized 500 and creates no account`, async () => {
    const { state, call, writes } = setup();
    state[failure] = true;
    const logs: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => { logs.push(args); };
    try {
      const response = await call(createEmployee, validEmployee);
      assert.equal(response.status, 500);
      const payload = await response.text();
      assert.equal(JSON.parse(payload).error.code, code);
      assert.ok(!payload.includes(underlyingMessage));
      assert.ok(!payload.includes('private database diagnostic'));
      assert.equal(writes().length, 0);
      assert.equal(logs.length, 1);
      assert.ok(JSON.stringify(logs).includes(underlyingMessage));
      if (failure === 'ownerProfileReadFails') {
        assert.ok(JSON.stringify(logs).includes('42501'));
        assert.ok(JSON.stringify(logs).includes('private database diagnostic'));
        assert.ok(JSON.stringify(logs).includes('grant select on table public.profiles'));
        assert.ok(!state.calls.some((call) => call.url.pathname === '/rest/v1/rpc/is_owner'));
      }
      assert.ok(!JSON.stringify(logs).includes(validEmployee.password));
      assert.ok(!JSON.stringify(logs).includes('caller-jwt'));
      assert.ok(!JSON.stringify(logs).includes('fake-server-key'));
    } finally {
      console.error = original;
    }
  });
}

Deno.test('unexpected exceptions are logged server-side with a sanitized 500 response', async () => {
  const { call } = setup();
  const logs: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { logs.push(args); };
  try {
    const response = await call(() => { throw new Error('private unexpected diagnostic'); }, {});
    assert.equal(response.status, 500);
    assert.equal((await response.json()).error.code, 'internal_error');
    assert.ok(JSON.stringify(logs).includes('private unexpected diagnostic'));
  } finally {
    console.error = original;
  }
});

Deno.test('a JWT that expires before the owner RPC returns 401 and creates no account', async () => {
  const { state, call, writes } = setup();
  state.ownerRpcUnauthorized = true;
  const response = await call(createEmployee, validEmployee);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, 'unauthorized');
  assert.equal(writes().length, 0);
});

const invalidInputs: [string, OwnerAction, unknown][] = [
  ['address too short', createAddressSearch(), { query: 'ab' }],
  ['address too long', createAddressSearch(), { query: 'x'.repeat(201) }],
  ['address wrong type', createAddressSearch(), { query: 123 }],
  ['email format', createEmployee, { ...validEmployee, email: 'invalid' }],
  ['short password', createEmployee, { ...validEmployee, password: '1234567' }],
  ['empty full name', createEmployee, { ...validEmployee, full_name: '  ' }],
  ['empty phone', createEmployee, { ...validEmployee, phone: '' }],
  ['non-object input', createEmployee, []],
  ['employee UUID', removeEmployee, { employee_id: 'invalid' }],
  ['new password', resetEmployeePassword, { employee_id: EMPLOYEE, new_password: 'short' }],
  ['device row UUID', signoutDevice, { device_id: 'hardware-id' }],
  ['latitude type', getTravelTime, { dest_lat: '25.2', dest_lng: 55.3 }],
  ['latitude range', getTravelTime, { dest_lat: 91, dest_lng: 55.3 }],
  ['longitude range', getTravelTime, { dest_lat: 25.2, dest_lng: 181 }],
];
for (const [label, action, input] of invalidInputs) {
  Deno.test(`invalid input is rejected: ${label}`, async () => {
    const { call, writes } = setup();
    assert.equal((await call(action, input)).status, 400);
    assert.equal(writes().length, 0);
  });
}

Deno.test('malformed JSON returns a sanitized 400 after owner authorization', async () => {
  const { runtime } = setup();
  const response = await ownerEndpoint(createEmployee, runtime)(
    new Request('https://test', {
      method: 'POST',
      headers: { Authorization: 'Bearer caller-jwt' },
      body: '{bad json',
    }),
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'invalid_json');
});

Deno.test('create confirms email and hardcodes the employee role', async () => {
  const { state, call } = setup();
  const response = await call(createEmployee, { ...validEmployee, role: 'owner', active: false });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { employee_id: EMPLOYEE });
  const auth = state.calls.find((call) => call.url.pathname === '/auth/v1/admin/users')!;
  assert.equal(auth.body?.email_confirm, true);
  const profile = state.calls.find((call) =>
    call.url.pathname === '/rest/v1/profiles' && call.method === 'POST'
  )!;
  assert.equal(profile.body?.role, 'employee');
  assert.equal(profile.body?.active, true);
  assert.equal(profile.body?.email, validEmployee.email);
});

Deno.test('profile insertion failure deletes the Auth user without exposing internal errors', async () => {
  const { state, call } = setup();
  state.profileInsertFails = true;
  const response = await call(createEmployee, validEmployee);
  assert.equal(response.status, 500);
  assert.ok(
    state.calls.some((call) =>
      call.method === 'DELETE' && call.url.pathname === `/auth/v1/admin/users/${EMPLOYEE}`
    ),
  );
  assert.ok(!(await response.text()).includes('do-not-expose'));
});

Deno.test('employee creation works with current project credentials and a native owner request', async () => {
  const { state, runtime } = setup();
  state.env.SUPABASE_SECRET_KEYS = JSON.stringify({ default: state.env.SUPABASE_SERVICE_ROLE_KEY });
  state.env.SUPABASE_PUBLISHABLE_KEYS = JSON.stringify({ default: state.env.SUPABASE_ANON_KEY });
  delete state.env.SUPABASE_SERVICE_ROLE_KEY;
  delete state.env.SUPABASE_ANON_KEY;
  const response = await ownerEndpoint(createEmployee, runtime)(new Request('https://test', {
    method: 'POST', headers: { Authorization: 'Bearer caller-jwt' }, body: JSON.stringify(validEmployee),
  }));
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { employee_id: EMPLOYEE });
});

Deno.test('employee creation reports provider rejection and missing profile permissions with safe codes', async () => {
  const { state, call } = setup();
  state.createUserError = { status: 422, code: 'user_already_exists' };
  let response = await call(createEmployee, validEmployee);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error.code, 'email_exists');
  state.createUserError = { status: 503, code: 'unexpected_failure' };
  response = await call(createEmployee, validEmployee);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'employee_auth_unavailable');
  state.createUserError = null;
  state.profileInsertFails = true;
  state.profileInsertCode = '42501';
  response = await call(createEmployee, validEmployee);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'employee_schema_not_ready');
});

Deno.test('removal refuses self-removal and refuses owner targets', async () => {
  const { state, call, writes } = setup();
  assert.equal((await call(removeEmployee, { employee_id: OWNER })).status, 400);
  state.targetRole = 'owner';
  assert.equal((await call(removeEmployee, { employee_id: EMPLOYEE })).status, 403);
  assert.equal(writes().length, 0);
});

Deno.test('removal deactivates profile/devices, bans Auth, revokes sessions, and deletes no history', async () => {
  const { state, call } = setup();
  const response = await call(removeEmployee, { employee_id: EMPLOYEE });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).revoked_sessions, 2);
  assert.ok(
    state.calls.some((call) => call.url.pathname === '/rest/v1/profiles' && call.body?.active === false),
  );
  assert.ok(
    state.calls.some((call) => call.url.pathname === '/rest/v1/devices' && call.body?.active === false),
  );
  assert.ok(
    state.calls.some((call) =>
      call.url.pathname === `/auth/v1/admin/users/${EMPLOYEE}` && call.body?.ban_duration === '876000h'
    ),
  );
  assert.ok(!state.calls.some((call) => call.method === 'DELETE'));
});

Deno.test('password reset changes the password and revokes employee sessions', async () => {
  const { state, call } = setup();
  assert.equal(
    (await call(resetEmployeePassword, { employee_id: EMPLOYEE, new_password: 'replacement-password' }))
      .status,
    200,
  );
  assert.ok(state.calls.some((call) => call.body?.password === 'replacement-password'));
  assert.ok(state.calls.some((call) => call.url.pathname.endsWith('/revoke_employee_sessions')));
});

Deno.test('signout-device uses devices.id and revokes the employee sessions, never owner sessions', async () => {
  const { state, call } = setup();
  const response = await call(signoutDevice, { device_id: DEVICE });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).scope, 'employee_all_sessions');
  assert.ok(
    state.calls.some((call) => call.url.pathname === '/rest/v1/devices' && call.body?.active === false),
  );
  assert.ok(!state.calls.some((call) => call.url.pathname === '/auth/v1/logout'));
});

Deno.test('revocation failure is reported, not falsely returned as successful sign-out', async () => {
  const { state, call } = setup();
  state.revocationFails = true;
  const response = await call(signoutDevice, { device_id: DEVICE });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'session_revocation_failed');
});

Deno.test('travel uses caller JWT, excludes inactive/clocked-out employees, and returns location age', async () => {
  const { call } = setup();
  const response = await call(getTravelTime, { dest_lat: 25.2, dest_lng: 55.3 });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.employees.map((row: { employee_id: string }) => row.employee_id), [
    EMPLOYEE,
    OTHER,
  ]);
  assert.equal(result.employees[0].location_age_seconds, 120);
  assert.equal(result.employees[0].duration_seconds, 300);
  assert.equal(result.employees[0].distance_meters, 2500);
  assert.equal(result.employees[0].estimated, false);
});

Deno.test('routing failure returns marked straight-line estimates without provider details', async () => {
  const { state, call } = setup();
  state.routingFails = true;
  const response = await call(getTravelTime, { dest_lat: 25.2, dest_lng: 55.3 });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.employees[0].estimated, true);
  assert.equal(result.employees[0].routing_source, 'estimated');
  assert.equal(result.employees[0].distance_meters, 1000);
  assert.equal(result.employees[0].duration_seconds, 90);
  assert.ok(!JSON.stringify(result).includes('private provider detail'));
});

Deno.test('ROUTING_PROVIDER switches to OSRM; missing ORS key skips to OSRM, then estimates if none are configured', async () => {
  const { state, call } = setup();
  state.env.ROUTING_PROVIDER = 'osrm';
  state.env.OSRM_BASE_URL = 'https://routing.example.com';
  let result = await (await call(getTravelTime, { dest_lat: 25.2, dest_lng: 55.3 })).json();
  assert.equal(result.employees[0].routing_source, 'osrm');
  state.env.ROUTING_PROVIDER = 'openrouteservice';
  delete state.env.ORS_API_KEY;
  result = await (await call(getTravelTime, { dest_lat: 25.2, dest_lng: 55.3 })).json();
  assert.equal(result.employees[0].routing_source, 'osrm');
  delete state.env.OSRM_BASE_URL;
  result = await (await call(getTravelTime, { dest_lat: 25.2, dest_lng: 55.3 })).json();
  assert.equal(result.employees[0].estimated, true);
  assert.equal(result.employees[0].estimate_reason, 'provider_not_configured');
});

Deno.test('CORS permits only the configured production origin, including preflight and errors', async () => {
  const { runtime, state } = setup();
  const handler = ownerEndpoint(createEmployee, runtime);
  const allowed = await handler(
    new Request('https://test', { method: 'OPTIONS', headers: { Origin: 'https://staff.example.com' } }),
  );
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('Access-Control-Allow-Origin'), 'https://staff.example.com');
  assert.equal(allowed.headers.get('Vary'), 'Origin');
  for (const origin of ['https://evil.example.com', 'null', 'https://staff.example.com.evil.test']) {
    const denied = await handler(
      new Request('https://test', { method: 'OPTIONS', headers: { Origin: origin } }),
    );
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('Access-Control-Allow-Origin'), null);
  }
  assert.equal(state.calls.length, 0);
  delete state.env.ALLOWED_ORIGIN;
  assert.equal((await handler(new Request('https://test', { method: 'POST' }))).status, 503);
});
Deno.test('CORS comma-separated origins echo one exact match and keep other origins blocked', async () => {
  const { runtime, state } = setup();
  state.env.ALLOWED_ORIGIN = ' http://localhost:8081, https://staff.example.com ';
  const handler = ownerEndpoint(createEmployee, runtime);
  for (const origin of ['http://localhost:8081', 'https://staff.example.com']) {
    const response = await handler(
      new Request('https://test', {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization,apikey,content-type,x-client-info',
        },
      }),
    );
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(response.headers.get('Access-Control-Allow-Methods'), 'POST, OPTIONS');
    assert.equal(
      response.headers.get('Access-Control-Allow-Headers'),
      'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
    );
    assert.equal(response.headers.get('Vary'), 'Origin');
    assert.equal(await response.text(), '');
    // Preflight grants no application access: POST still requires a JWT.
    const unauthorized = await handler(
      new Request('https://test', { method: 'POST', headers: { Origin: origin } }),
    );
    assert.equal(unauthorized.status, 401);
    assert.equal(unauthorized.headers.get('Access-Control-Allow-Origin'), origin);
  }
  for (
    const origin of [
      'http://localhost:8082',
      'http://127.0.0.1:8081',
      'http://localhost',
      'https://localhost:8081',
      'http://localhost.evil.test:8081',
      'https://staff.example.com.evil.test',
      'http://staff.example.com',
      'https://evil.test',
      'null',
      '',
    ]
  ) {
    for (const method of ['OPTIONS', 'POST']) {
      const denied = await handler(new Request('https://test', { method, headers: { Origin: origin } }));
      assert.equal(denied.status, 403, `${method} ${origin} must be denied`);
      assert.equal(denied.headers.get('Access-Control-Allow-Origin'), null);
    }
  }
  assert.equal(state.calls.length, 0);
});
Deno.test('CORS invalid list entries fail closed, including when another entry matches', async () => {
  const { runtime, state } = setup();
  const handler = ownerEndpoint(createEmployee, runtime);
  for (
    const invalid of [
      '',
      '*',
      'null',
      'http://staff.example.com',
      'https://*.example.com',
      'https://staff.example.com/',
      'https://staff.example.com/path',
      'https://user:password@staff.example.com',
      'https://staff.example.com?query=1',
      'https://staff.example.com#fragment',
    ]
  ) {
    state.env.ALLOWED_ORIGIN = `http://localhost:8081,${invalid}`;
    const response = await handler(
      new Request('https://test', { method: 'OPTIONS', headers: { Origin: 'http://localhost:8081' } }),
    );
    assert.equal(response.status, 503, `Invalid configuration must fail closed: ${invalid}`);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  }
  assert.equal(state.calls.length, 0);
});
Deno.test('OSRM refuses insecure endpoints before sending employee coordinates', async () => {
  const { state, call } = setup();
  state.env.ROUTING_PROVIDER = 'osrm';
  state.env.OSRM_BASE_URL = 'http://routing.example.com';
  const result = await (await call(getTravelTime, { dest_lat: 25.2, dest_lng: 55.3 })).json();
  assert.equal(result.employees[0].routing_source, 'openrouteservice');
  assert.ok(!state.calls.some((item) => item.url.hostname === 'routing.example.com'));
});
Deno.test('revoked owner session is rejected even when getUser and profile still succeed', async () => {
  const { state, call, writes } = setup();
  state.sessionValid = false;
  assert.equal((await call(createEmployee, validEmployee)).status, 401);
  assert.equal(writes().length, 0);
});
Deno.test('oversized streamed input is bounded and sanitized', async () => {
  const { runtime, writes } = setup();
  const response = await ownerEndpoint(createEmployee, runtime)(
    new Request('https://test', {
      method: 'POST',
      headers: { Authorization: 'Bearer caller-jwt' },
      body: JSON.stringify({ payload: 'x'.repeat(20000) }),
    }),
  );
  assert.equal(response.status, 413);
  assert.equal(writes().length, 0);
  assert.ok(!(await response.text()).includes('xxxx'));
});
Deno.test('owner-created and reset passwords are usable directly, with session revocation preserved', async () => {
  const { state, call } = setup();
  await call(createEmployee, validEmployee);
  assert.equal(
    state.calls.find((call) => call.url.pathname === '/rest/v1/profiles' && call.method === 'POST')?.body
      ?.must_change_password,
    false,
  );
  assert.ok(state.calls.find((call) => call.url.pathname === '/auth/v1/admin/users')?.body?.app_metadata);
  await call(resetEmployeePassword, { employee_id: EMPLOYEE, new_password: 'new-private-password' });
  assert.ok(
    state.calls.find((call) => call.url.pathname === `/auth/v1/admin/users/${EMPLOYEE}`)?.body?.app_metadata,
  );
  assert.ok(state.calls.some((call) => call.url.pathname === '/rest/v1/rpc/revoke_employee_sessions'));
  assert.ok(!state.calls.some((call) => call.body?.must_change_password === true));
});
Deno.test('multi-byte passwords above bcrypt limit are rejected', async () => {
  const { call } = setup();
  assert.equal((await call(createEmployee, { ...validEmployee, password: '🔒'.repeat(20) })).status, 400);
});
