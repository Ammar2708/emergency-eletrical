import { createPhotoGateway, photoUploadEndpoint, type PhotoGateway } from '../upload-task-photo/index.ts';
import { HttpError, type Runtime } from '../_shared/auth.ts';

const capture = '60000000-0000-4000-8000-000000000015';
const runtime: Runtime = { env: (name: string) => name === 'ALLOWED_ORIGIN' ? 'https://workforce.example' : undefined,
  fetch, now: () => 0 };
const jpeg = new Uint8Array([255, 216, 255, 224, 6, 255, 217]);
const webp = new Uint8Array([
  82, 73, 70, 70, 12, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 76, 0, 0, 0, 0,
]);

function request(bytes: Uint8Array<ArrayBuffer>, contentType: string, origin: string | null = 'https://workforce.example') {
  return new Request('https://workforce.example/upload-task-photo?capture_id=' + capture, {
    method: 'POST',
    headers: { Authorization: 'Bearer test-session', ...(origin ? { Origin: origin } : {}), 'Content-Type': contentType },
    body: bytes,
  });
}

function gateway(mime: string, max_bytes: number) {
  const stored: Uint8Array[] = [];
  const service: PhotoGateway = {
    authorize: (_authorization, id) => {
      if (id !== capture) throw new Error('Wrong capture id');
      return Promise.resolve({ mime_type: mime, max_bytes, storage_path: 'assigned/photo' });
    },
    store: (_ticket, bytes) => { stored.push(bytes); return Promise.resolve(); },
  };
  return { stored, service };
}

Deno.test('task photo upload accepts JPEG and WebP only at or under the ticket limit', async () => {
  for (const [mime, bytes] of [['image/jpeg', jpeg], ['image/webp', webp]] as const) {
    const { service, stored } = gateway(mime, bytes.length);
    const handler = photoUploadEndpoint(service, runtime);
    const response = await handler(request(bytes, mime));
    if (response.status !== 200 || stored.length !== 1 || stored[0].length !== bytes.length) {
      throw new Error('Valid photo did not upload');
    }
    const larger = new Uint8Array(bytes.length + 1);
    const oversized = await handler(request(larger, mime));
    if (oversized.status !== 413 || (await oversized.json()).error.code !== 'TOO_LARGE') {
      throw new Error('Oversize photo was not reported distinctly');
    }
  }
});

Deno.test('task photo upload rejects a mismatched type, disguised bytes and unauthorized captures', async () => {
  const { service, stored } = gateway('image/jpeg', 32);
  const handler = photoUploadEndpoint(service, runtime);
  for (const upload of [request(jpeg, 'image/png'), request(webp, 'image/jpeg'), request(new Uint8Array(), 'image/jpeg')]) {
    const response = await handler(upload);
    if (response.status !== 415 || (await response.json()).error.code !== 'UNSUPPORTED_TYPE') {
      throw new Error('Invalid photo bytes or type was accepted');
    }
  }
  let checked = 0;
  const forbidden = photoUploadEndpoint({ ...service, authorize: () => {
    checked++;
    throw new HttpError(403, 'TICKET_INVALID', 'Capture denied.');
  } }, runtime);
  for (const origin of ['https://other.example', 'null']) {
    const denied = await forbidden(request(jpeg, 'image/jpeg', origin));
    if (denied.status !== 403 || (await denied.json()).error.code !== 'ORIGIN_NOT_ALLOWED' ||
        denied.headers.has('Access-Control-Allow-Origin') || checked !== 0) {
      throw new Error('A browser origin bypassed the allowlist');
    }
  }
  const denied = await forbidden(request(jpeg, 'image/jpeg'));
  if (denied.status !== 403 || (await denied.json()).error.code !== 'TICKET_INVALID' || stored.length) {
    throw new Error('An unauthorized upload reached storage');
  }
});

Deno.test('native uploads authorize and store the JPEG independently of browser origin configuration', async () => {
  const { service, stored } = gateway('image/jpeg', 32);
  const handler = photoUploadEndpoint(service, { ...runtime, env: () => undefined });
  const native = request(jpeg, 'image/jpeg', null);
  const unauthenticated = native.clone();
  unauthenticated.headers.delete('Authorization');
  const denied = await handler(unauthenticated);
  if (denied.status !== 401 || (await denied.json()).error.code !== 'UNAUTHORIZED' || stored.length !== 0) {
    throw new Error('Native upload bypassed authorization');
  }
  const accepted = await handler(native);
  if (accepted.status !== 200 || accepted.headers.has('Access-Control-Allow-Origin') || Number(stored.length) !== 1) {
    throw new Error('Browser configuration blocked a native request');
  }
  const web = await handler(request(jpeg, 'image/jpeg'));
  if (web.status !== 503 || web.headers.has('Access-Control-Allow-Origin')) {
    throw new Error('The web upload allowlist was bypassed');
  }
});

Deno.test('the upload gateway maps employee and ticket failures before touching storage', async () => {
  for (const [rpcCode, rpcStatus, code, status] of [
    ['PT401', 401, 'UNAUTHORIZED', 401],
    ['PT404', 404, 'TICKET_INVALID', 403],
    ['PT410', 410, 'TICKET_EXPIRED', 410],
    ['PT409', 409, 'LIMIT_REACHED', 409],
  ] as const) {
    const env = new Map([['SUPABASE_URL', 'https://workforce.example'], ['SUPABASE_ANON_KEY', 'fixture-public']]);
    const dependencies: Runtime = { ...runtime, env: (name) => env.get(name), fetch: (input) => {
      if (!String(input).endsWith('/rpc/authorize_task_photo_upload')) throw new Error('Unexpected gateway request');
      return Promise.resolve(Response.json({ code: rpcCode, message: 'private database diagnostic' }, { status: rpcStatus }));
    } };
    const response = await photoUploadEndpoint(createPhotoGateway(dependencies), dependencies)(request(jpeg, 'image/jpeg', null));
    const { error } = await response.json();
    if (response.status !== status || error.code !== code || error.message.includes('private')) {
      throw new Error('Unexpected employee or ticket error');
    }
  }
});

Deno.test('the upload gateway supports current credentials and safely retries existing storage objects', async () => {
  const publicCredential = 'fixture-public';
  const privateCredential = 'fixture-private';
  const env = new Map([
    ['SUPABASE_URL', 'https://workforce.example'],
    ['SUPABASE_PUBLISHABLE_KEYS', JSON.stringify({ default: publicCredential })],
    ['SUPABASE_SECRET_KEYS', JSON.stringify({ default: privateCredential })],
  ]);
  let objectStatus = 409;
  let objectError: { code?: string; statusCode?: string } = { code: 'KeyAlreadyExists' };
  let storageRequests = 0;
  const dependencies: Runtime = {
    ...runtime,
    env: (name) => env.get(name),
    fetch: async (input, init) => {
      const incoming = new Request(input, init);
      const path = new URL(incoming.url).pathname;
      if (path === '/rest/v1/rpc/authorize_task_photo_upload') {
        const body = await incoming.json();
        if (incoming.headers.get('apikey') !== publicCredential ||
          incoming.headers.get('Authorization') !== 'Bearer test-session' || body.p_capture_id !== capture) {
          throw new Error('Ticket validation did not use the employee session');
        }
        return Response.json({ mime_type: 'image/jpeg', max_bytes: 32, storage_path: 'assigned/photo.jpg' });
      }
      if (path !== '/storage/v1/object/task-photos/assigned/photo.jpg' ||
        incoming.headers.get('apikey') !== privateCredential || incoming.headers.get('x-upsert') !== 'false' ||
        incoming.headers.get('Content-Type') !== 'image/jpeg' ||
        String(new Uint8Array(await incoming.arrayBuffer())) !== String(jpeg)) {
        throw new Error('The gateway did not send the verified image to its assigned path');
      }
      storageRequests++;
      return Response.json({ ...objectError, message: 'private storage details' }, { status: objectStatus });
    },
  };
  const handler = photoUploadEndpoint(createPhotoGateway(dependencies), dependencies);
  for (const [status, payload] of [
    [409, { code: 'KeyAlreadyExists' }],
    [400, { statusCode: '409' }],
  ] as const) {
    objectStatus = status;
    objectError = payload;
    const response = await handler(request(jpeg, 'image/jpeg', null));
    if (response.status !== 200 || !(await response.json()).uploaded) {
      throw new Error('An existing object prevented the registration retry');
    }
  }
  objectStatus = 404;
  objectError = { code: 'NoSuchBucket' };
  const missing = await handler(request(jpeg, 'image/jpeg', null));
  if (missing.status !== 404 || (await missing.json()).error.code !== 'NOT_FOUND') {
    throw new Error('The missing bucket was not distinguished from a retryable upload failure');
  }
  objectStatus = 403;
  objectError = { code: 'AccessDenied' };
  const denied = await handler(request(jpeg, 'image/jpeg', null));
  const deniedBody = await denied.text();
  if (storageRequests !== 4 || denied.status !== 502 || !deniedBody.includes('photo_storage_failed') ||
    [publicCredential, privateCredential, 'private storage details'].some((value) => deniedBody.includes(value))) {
    throw new Error('Unexpected storage error response');
  }
});

