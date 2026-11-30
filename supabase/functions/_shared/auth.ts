// Keep independently deployed entries self-contained with one pinned dependency.
// deno-lint-ignore no-import-prefix
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';

const corsHeaders = {
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
};

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, options?: ErrorOptions) {
    super(message, options);
  }
}

function logServerError(code: string, error: unknown): void {
  const detail = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const field = (name: string) => typeof detail[name] === 'string' ? detail[name] : undefined;
  // Server logs retain database diagnostics, never request bodies, headers or credentials.
  console.error('owner_endpoint_failed', {
    code,
    cause: {
      name: field('name'),
      code: field('code'),
      status: typeof detail.status === 'number' ? detail.status : undefined,
      message: field('message'),
      details: field('details'),
      hint: field('hint'),
    },
  });
}

export type Runtime = {
  env: (name: string) => string | undefined;
  fetch: typeof fetch;
  now: () => number;
};
export type OwnerContext = {
  callerId: string;
  admin: SupabaseClient;
  userClient: SupabaseClient;
  runtime: Runtime;
};
export type OwnerAction = (
  body: Record<string, unknown>,
  context: OwnerContext,
) => Promise<{ body: unknown; status?: number }>;

export function projectApiKey(dependencies: Runtime, kind: 'publishable' | 'secret') {
  const current = kind === 'secret' ? 'SUPABASE_SECRET_KEYS' : 'SUPABASE_PUBLISHABLE_KEYS';
  const legacy = kind === 'secret' ? 'SUPABASE_SERVICE_ROLE_KEY' : 'SUPABASE_ANON_KEY';
  const configured = dependencies.env(current);
  if (configured) {
    try {
      const key = JSON.parse(configured)?.default;
      if (typeof key === 'string' && key.trim()) return key.trim();
    } catch { /* Older installations can still have the legacy variable. */ }
  }
  return dependencies.env(legacy)?.trim();
}

const runtime: Runtime = {
  env: (name) => Deno.env.get(name),
  fetch: (...args) => fetch(...args),
  now: () => Date.now(),
};

export function jsonResponse(
  body: unknown,
  status = 200,
  originHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...originHeaders,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return jsonResponse({ error: { code, message } }, status, headers);
}

export function allowedCors(request: Request, dependencies: Runtime): Record<string, string> {
  const configured = dependencies.env('ALLOWED_ORIGIN');
  let allowed: string[];
  try {
    allowed = (configured ?? '').split(',').map((entry) => entry.trim());
    for (const entry of allowed) {
      const url = new URL(entry);
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (
        url.origin !== entry || url.username || url.password || url.hostname.includes('*') ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
      ) throw new Error('Invalid origin configuration');
    }
  } catch {
    throw new HttpError(503, 'configuration_error', 'The service is not configured.');
  }
  const origin = request.headers.get('Origin');
  if (origin !== null && !allowed.includes(origin)) {
    throw new HttpError(403, 'origin_not_allowed', 'This origin is not allowed.');
  }
  // Native clients have no Origin; JWT + owner/session verification still apply.
  return { ...corsHeaders, ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}) };
}

export async function requireOwner(request: Request, dependencies: Runtime = runtime): Promise<OwnerContext> {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization')?.trim() ?? '');
  if (!match) throw new HttpError(401, 'unauthorized', 'A valid sign-in is required.');
  const url = dependencies.env('SUPABASE_URL');
  const serviceKey = projectApiKey(dependencies, 'secret');
  const publicKey = projectApiKey(dependencies, 'publishable');
  if (!url || !serviceKey || !publicKey) {
    throw new HttpError(500, 'configuration_error', 'The service is not configured.');
  }

  // Request-scoped clients: never persist a user's session on the admin client.
  const options = {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: dependencies.fetch },
  };
  const admin = createClient(url, serviceKey, options);
  const { data: { user }, error } = await admin.auth.getUser(match[1]);
  if (error) {
    if ([400, 401, 403, 422].includes(error.status ?? 0)) {
      throw new HttpError(401, 'unauthorized', 'A valid sign-in is required.');
    }
    throw new HttpError(500, 'authentication_failed', 'Sign-in could not be checked.', { cause: error });
  }
  if (!user) throw new HttpError(401, 'unauthorized', 'A valid sign-in is required.');

  const { data: profile, error: profileError } = await admin.from('profiles')
    .select('id, role, active').eq('id', user.id).maybeSingle();
  if (profileError) {
    throw new HttpError(500, 'authorization_failed', 'Account access could not be checked.', {
      cause: profileError,
    });
  }
  if (!profile || profile.role !== 'owner' || profile.active !== true) {
    throw new HttpError(403, 'forbidden', 'Active owner access is required.');
  }

  // RPCs such as nearest_employees must retain the owner's JWT and RLS context.
  const userClient = createClient(url, publicKey, {
    ...options,
    global: { fetch: dependencies.fetch, headers: { Authorization: `Bearer ${match[1]}` } },
  });
  const sessionAccess = await userClient.rpc('is_owner');
  if (sessionAccess.error) {
    if (sessionAccess.status === 401) {
      throw new HttpError(401, 'unauthorized', 'A valid sign-in is required.');
    }
    throw new HttpError(500, 'authorization_failed', 'Account access could not be checked.', {
      cause: sessionAccess.error,
    });
  }
  if (sessionAccess.data !== true) {
    throw new HttpError(401, 'unauthorized', 'A valid sign-in is required.');
  }
  return { callerId: user.id, admin, userClient, runtime: dependencies };
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  if (reader) {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 16384) {
          await reader.cancel();
          throw new HttpError(413, 'body_too_large', 'The request is too large.');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  const text = new TextDecoder().decode(bytes);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'invalid_json', 'Send a valid JSON object.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'invalid_input', 'Send a valid JSON object.');
  }
  return body as Record<string, unknown>;
}

export function ownerEndpoint(action: OwnerAction, dependencies: Runtime = runtime) {
  return async (request: Request): Promise<Response> => {
    let headers: Record<string, string> = { Vary: 'Origin' };
    try {
      headers = allowedCors(request, dependencies);
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      if (request.method !== 'POST') {
        return jsonError(405, 'method_not_allowed', 'Use POST for this endpoint.', headers);
      }
      // Authorization precedes parsing/validation and every privileged operation.
      const context = await requireOwner(request, dependencies);
      const result = await action(await readJson(request), context);
      return jsonResponse(result.body, result.status ?? 200, headers);
    } catch (error) {
      if (error instanceof HttpError) {
        if (error.status >= 500) logServerError(error.code, error.cause ?? error);
        return jsonError(error.status, error.code, error.message, headers);
      }
      logServerError('internal_error', error);
      // Never echo SDK errors, request bodies, provider responses, or stack traces.
      return jsonError(500, 'internal_error', 'The request could not be completed.', headers);
    }
  };
}
