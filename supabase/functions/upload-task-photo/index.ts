// deno-lint-ignore no-import-prefix
import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { allowedCors, HttpError, jsonError, jsonResponse, projectApiKey, type Runtime } from '../_shared/auth.ts';

type UploadTicket = { storage_path: string; mime_type: string; max_bytes: number };
const PHOTO_SCHEMA_CODES = new Set(['PGRST202', 'PGRST203', 'PGRST204', 'PGRST205', '42883', '42703', '42P01']);
const PHOTO_UPDATE_MESSAGE =
  'The server is not updated for photos yet. Ask the administrator to apply the latest database update.';
export type PhotoGateway = {
  authorize: (authorization: string, captureId: string) => Promise<UploadTicket>;
  store: (ticket: UploadTicket, bytes: Uint8Array<ArrayBuffer>) => Promise<void>;
};

async function readPhoto(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(request.headers.get('Content-Length')) > limit) {
    throw new HttpError(413, 'TOO_LARGE', 'The photo exceeds the size limit.');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(415, 'UNSUPPORTED_TYPE', 'Send a JPEG or WebP camera photo.');
  const bytes = new Uint8Array(limit);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.length > bytes.length - length) {
        void reader.cancel().catch(() => {});
        throw new HttpError(413, 'TOO_LARGE', 'The photo exceeds the size limit.');
      }
      bytes.set(value, length);
      length += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  return bytes.subarray(0, length);
}

function detectPhotoType(bytes: Uint8Array) {
  if (bytes.length >= 5 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9) return 'image/jpeg';
  if (bytes.length < 20) return null;
  const kind = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true);
  return kind(0) === 'RIFF' && kind(8) === 'WEBP' && ['VP8 ', 'VP8L', 'VP8X'].includes(kind(12)) &&
    size === bytes.length - 8 ? 'image/webp' : null;
}

export function photoUploadEndpoint(gateway: PhotoGateway, runtime: Runtime) {
  return async (request: Request): Promise<Response> => {
    let headers: Record<string, string> = { Vary: 'Origin' };
    try {
      // Native requests have no Origin. They still need a live employee JWT
      // and a valid ticket, but do not depend on the browser allowlist.
      if (request.headers.has('Origin')) headers = allowedCors(request, runtime);
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST.');
      const authorization = request.headers.get('Authorization') ?? '';
      if (!/^Bearer\s+\S+$/i.test(authorization)) throw new HttpError(401, 'UNAUTHORIZED', 'Sign in again.');
      const captureId = new URL(request.url).searchParams.get('capture_id') ?? '';
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(captureId)) {
        throw new HttpError(400, 'TICKET_INVALID', 'A capture ticket is required.');
      }
      const ticket = await gateway.authorize(authorization, captureId);
      const bytes = await readPhoto(request, ticket.max_bytes);
      const mime = detectPhotoType(bytes);
      if (!mime || mime !== ticket.mime_type || mime !== request.headers.get('Content-Type')) {
        throw new HttpError(415, 'UNSUPPORTED_TYPE', 'Use a JPEG or WebP photo matching the capture ticket.');
      }
      await gateway.store({ ...ticket, mime_type: mime }, bytes);
      return jsonResponse({ uploaded: true }, 200, headers);
    } catch (error) {
      if (error instanceof HttpError) {
        const code = error.code === 'origin_not_allowed' ? 'ORIGIN_NOT_ALLOWED' : error.code;
        return jsonError(error.status, code, error.message, headers);
      }
      return jsonError(500, 'photo_upload_failed', 'The photo could not be uploaded.', headers);
    }
  };
}

const runtime: Runtime = {
  env: (name) => Deno.env.get(name),
  fetch: (...args) => fetch(...args),
  now: () => Date.now(),
};

const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
function requireConfig(value: string | undefined): string {
  if (value) return value;
  throw new HttpError(503, 'configuration_error', 'Photo storage is not configured.');
}

export function createPhotoGateway(runtime: Runtime): PhotoGateway {
  return {
    async authorize(authorization, captureId) {
      const client = createClient(requireConfig(runtime.env('SUPABASE_URL')),
        requireConfig(projectApiKey(runtime, 'publishable')), {
          auth, global: { fetch: runtime.fetch, headers: { Authorization: authorization } },
        });
      const { data, error, status } = await client.rpc('authorize_task_photo_upload', { p_capture_id: captureId });
      if (error?.code && PHOTO_SCHEMA_CODES.has(error.code)) {
        throw new HttpError(503, error.code, PHOTO_UPDATE_MESSAGE);
      }
      if (error?.code === 'PT409') throw new HttpError(409, 'LIMIT_REACHED', 'The photo set is full.');
      if (error?.code === 'PT410') throw new HttpError(410, 'TICKET_EXPIRED', 'The capture ticket has expired.');
      if (status === 401) throw new HttpError(401, 'UNAUTHORIZED', 'Sign in again.');
      if (error?.code === 'PT404' || error?.code === '42501') {
        throw new HttpError(403, 'TICKET_INVALID', 'This capture ticket cannot be used.');
      }
      if (status === 404) throw new HttpError(404, 'NOT_FOUND', PHOTO_UPDATE_MESSAGE);
      if (error || !data) throw new HttpError(503, 'capture_unavailable', 'The capture ticket could not be checked.');
      return data as UploadTicket;
    },
    async store(ticket, bytes) {
      const client = createClient(requireConfig(runtime.env('SUPABASE_URL')),
        requireConfig(projectApiKey(runtime, 'secret')), {
          auth, global: { fetch: runtime.fetch },
        });
      const { error } = await client.storage.from('task-photos').upload(ticket.storage_path, bytes, {
        upsert: false, contentType: ticket.mime_type,
      });
      if (!error) return;
      // Storage can send a symbolic code alongside its numeric HTTP status,
      // or return HTTP 400 with a legacy numeric statusCode.
      const legacyStatus = Number(error.statusCode);
      if (error.status === 409 || legacyStatus === 409) return;
      if (error.status === 404 || legacyStatus === 404) {
        throw new HttpError(404, 'NOT_FOUND', PHOTO_UPDATE_MESSAGE);
      }
      throw new HttpError(502, 'photo_storage_failed', 'The photo could not be stored.');
    },
  };
}

if (import.meta.main) Deno.serve(photoUploadEndpoint(createPhotoGateway(runtime), runtime));

