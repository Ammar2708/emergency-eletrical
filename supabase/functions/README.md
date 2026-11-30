# Administrative Edge Functions

## Owner address search

`search-address` uses the shared owner/session authentication and exact-origin CORS helper. The client sends
`{ query, bias: { lat, lng }, country: null | "AE" }`; the response is
`{ suggestions: [{ label, lat, lng }], provider: "photon" | "openrouteservice" | "mygeocode" }`. Query text must contain
3–200 characters. The soft focus defaults to Dubai, UAE; the client configuration is `ADDRESS_SEARCH` in
`src/config/company.ts`. `country: null` leaves worldwide results available. A two-letter country code
enables an explicit hard country filter.

`GEOCODER_PROVIDER` selects the first provider. `GEOCODER_PROVIDERS` controls which other providers
are tried and in what order, defaulting to `photon,openrouteservice,mygeocode`. Duplicate providers are
tried once. The first provider with usable results wins. Errors and empty or irrelevant results move
the search to the next provider. If any provider returned a valid empty search and none returned usable
results, the highest-priority empty response supplies the provider field. ORS is skipped when
`ORS_API_KEY` is absent. [My Geocode autocomplete](https://www.mygeocode.com/docs/address-autocomplete/)
[permits keyless autocomplete within its free daily allowance](https://www.mygeocode.com/terms/).
My Geocode accepts searches up to 128 characters; longer queries skip that provider without truncation.
The ORS option uses the existing
`ORS_API_KEY` with the current ORS-hosted Pelias autocomplete endpoint at
`https://api.heigit.org/pelias/v1/autocomplete`. See the [HeiGIT API documentation](https://api.heigit.org/)
and [Photon API documentation](https://github.com/komoot/photon/blob/master/docs/api-v1.md).
Every provider request identifies Emergency Electrical Service in its User-Agent, times out after four
seconds, and returns sanitized errors. Nominatim is never used. The app still connects only to Supabase;
no Vercel CSP change is needed.

Migrations **008_address_search_limit.sql** and **009_address_search_reservations.sql** add private counters,
reservations and service-role-only RPCs. Each owner gets 60 successful searches per 60-second window across
all Edge instances, including cache hits. In-flight requests reserve a slot, and all-provider failures
release it. Finishing a reservation is idempotent, old-window refunds cannot affect a new window, and
abandoned reservations expire after 30 seconds. No query text is
stored in the database or logged. A bounded cache inside each warm Edge instance reuses identical queries
for 60 seconds, scoped by owner, provider order, query, focus and country. Cold starts may miss the cache. The
public Photon service has no availability guarantee; the UI offers retry and manual destination entry.

From the already linked project, deploy `search-address` in Windows PowerShell (CLI 3.x).

```powershell
npx.cmd supabase functions deploy search-address --remote --use-api --yes
```

Use the usual app release process to make the new Create Task messages available. The legacy
`address-autocomplete` endpoint remains available for older app versions.

The error contract distinguishes `429 rate_limited`, `503 provider_down`, `503 not_configured`,
`401/403 unauthorized`, and `bad_request` (normally HTTP 400). `provider_down` is the only code
that shows "temporarily unavailable". `not_configured` includes a safe reason when the provider
key is missing or the preferred or only reachable provider denied access. Rate-limit and owner-auth
setup failures have their own setup message. Logs record provider, outcome, status, duration,
and result count, or a fixed rate-limit stage. They omit queries, labels, and provider payloads.

For a smoke test, open Create Task in the deployed web app's signed-in owner session. In DevTools
Network, filter by `search-address` and enter `chruch lane, london, uk` in Site address. Open the
request's Response tab. Expect HTTP 200, a `provider` field, and a Church Lane suggestion in
London, United Kingdom. Also try `Dubai Mall` to check the UAE focus.

Geocoding attribution: [openrouteservice.org by HeiGIT](https://openrouteservice.org/) and
[OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Pelias also uses
[OpenAddresses](https://openaddresses.io/), [GeoNames](https://www.geonames.org/), and
[Who's On First](https://whosonfirst.org/). [My Geocode data sources](https://www.mygeocode.com/attributions/).

### Live diagnosis and rollout — 25 November 2026

The original `search-address` v1 was ACTIVE and its downloaded runtime source matched the repository,
but migration 008 was absent: both the private rate-limit table and the consume RPC were missing. Function
logs showed HTTP 503 `address_search_unavailable`; the old code used that same error for an unavailable
rate-limit RPC and an unavailable geocoder. Migrations 008 and 009 were applied directly from their SQL
files and recorded as applied. Older manually installed schema history was not changed or replayed.

A temporary startup probe used a fixed public landmark without adding an endpoint or bypassing owner
authentication. From Supabase, Photon returned HTTP 403 in 528 ms. My Geocode first exceeded four seconds,
then returned HTTP 200 with three usable suggestions in 1,741 ms on a subsequent runtime probe. The latter
measurement allowed twelve seconds for diagnosis but completed within the production four-second limit.
No `ORS_API_KEY` was present. The configured order is `photon,openrouteservice,mygeocode`, so ORS is skipped
until a key is set. Provider logs contain only outcome/status/timing, never typed address text.

The final v5 deployment is ACTIVE with `verify_jwt=true`; downloaded runtime files match the tested source
and its entry contains no startup probe. Invalid-token testing returned HTTP 401
`UNAUTHORIZED_INVALID_JWT_FORMAT` from the Supabase gateway. The gateway error format is preserved and the
client maps HTTP 401 to the sign-in message. The exact-origin preflight returned 204, and an unlisted
origin returned 403. Tests passed: 102 Edge Function tests, 24 task-screen browser tests, fresh/upgrade
database suites, lint and type checking. The owner-authenticated live request is left to the user, who
chose to run that test themselves; no diagnostic owner session or privileged credential was obtained.

### Search quality

The client and Edge Function share the pure `addressQuery.ts` module. It trims/collapses whitespace, spaces
commas, separates lowercase-to-uppercase joins (`LnLondon` → `Ln London`), and expands Ln/St/Rd/Ave/Blvd/Dr.
A maintained `COUNTRY_ALIASES` table removes trailing country names/codes from provider text and sends a
canonical country filter instead. Explicit query countries and recognized cities override company defaults;
an unresolved comma-qualified city disables the UAE focus rather than guessing a coordinate. Common-city
defaults and coordinates are listed with the query helper and can be extended for additional service areas.

Candidates are filtered before limiting the list to six. They must match at least half the meaningful words
as whole words (only a sufficiently long final unfinished word permits a prefix), match the requested
locality and address name, and respect the query country. A locality-distance check rejects remote places
that reuse a city name. Exact street/city matches rank first, followed by matched-word count and the soft
focus. The client applies the same guard when reading results, including responses from older deployments.
The response still contains `{ suggestions: [{ label, lat, lng }], provider }`; `address_search_result` logs
the actual provider, count and cache flag without recording query text or labels. The screen
shows OpenStreetMap attribution and keeps the answering provider in the response.

The five fixed regression examples all passed live provider checks from this machine and from Supabase:

| Case | Expected country | Supabase answering provider | Relevant suggestions |
| --- | --- | --- | --- |
| `Church LnLondon, Uk` | GB | My Geocode | 3 |
| `church lane london uk` | GB | My Geocode | 3 |
| `church lane, london` | GB | My Geocode | 1 |
| `Sheikh Zayed Road Dubai` | AE | My Geocode | 1 |
| `Al Majaz Sharjah` | AE | My Geocode | 1 |

Every returned label in those runtime probes matched the expected country. The Australian Uki/Ukatjupu/Ukaka
regressions are included as negative candidates in server and client tests. Photon still returned HTTP 403
from Supabase with an identifying User-Agent, app URL, English language header, and either documented
`/api` path spelling. Shortening the timeout cannot resolve an HTTP rejection. Photon remains first in the
configured chain; ORS precedes My Geocode when its key is present. The temporary fixed-example probe is
removed from the final deployment and never accepts a caller-provided diagnostic query.

The final quality deployment is **v8, ACTIVE, verify_jwt=true**. All six downloaded runtime sources match
the checked repository files, including the entry with no probe. Validation passed: **126 function tests,
29 browser tests, Deno/Expo lint, and TypeScript checking**. No migration or security-policy change was
needed. Client source changes require the normal app rebuild/release process when distributing a build.

Repeat deployment and checks in PowerShell (no new database migration is needed for this quality change):

```powershell
npx.cmd supabase secrets set 'GEOCODER_PROVIDERS=photon,openrouteservice,mygeocode' --remote --yes
npx.cmd supabase functions deploy search-address --remote --use-api --yes
$env:DENO_DIR = Join-Path $PWD '.deno-cache'
npx.cmd deno task --config supabase/functions/deno.json test
npx.cmd tsc --noEmit
npx.cmd expo lint
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npx.cmd playwright test tests/tasks.spec.ts tests/address-quality.spec.ts
```

These Deno/TypeScript endpoints require a valid user JWT, a database profile with `role = 'owner'`, and
`active = true`. OPTIONS is handled before authentication; every POST authorizes before parsing input or
performing privileged work. The shared helper verifies the caller with `auth.getUser(jwt)` and reads their
actual profile, ignoring editable user metadata. SDK/provider errors, stack traces, passwords, and keys are
not returned to clients.

Supabase automatically injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. The admin
client exists only inside Edge Functions. Do not set these manually and never copy them into Expo environment
variables. `ALLOWED_ORIGIN` is required: a comma-separated list of exact origins, without trailing slashes, paths or wildcards. Entries are trimmed. Production origins require HTTPS; HTTP is permitted only for explicitly listed loopback hosts (`localhost`, `127.0.0.1`, `[::1]`). Ports/schemes/hosts must match exactly; listing localhost does not also allow 127.0.0.1 or another port. Missing/invalid configuration fails closed for the whole list, including for native callers. ORS and routing-provider settings are additional secrets.

## Apply the session migration first

Apply `supabase/migrations/002_admin_sessions.sql` in the Supabase SQL Editor as postgres, or use
`npx.cmd supabase db push --remote` after confirming migration history matches your database. If
`001_schema.sql` was applied manually in the SQL Editor, record it before pushing pending migrations:

```powershell
npx.cmd supabase migration repair 001 --status applied --remote
npx.cmd supabase db push --remote
```

Do not mark 001 applied unless its schema is already present. The new migration creates
`revoke_employee_sessions(uuid)`, executable only by `service_role`; authenticated/anonymous callers cannot
invoke it. It deletes only the target employee's `auth.sessions` and refresh tokens, preserving users,
profiles, attendance, tasks, and photos. It is necessary because `auth.admin.signOut` accepts a user's JWT,
not a user ID.

## Secrets and deployment (Windows PowerShell)

Run from the linked `workforce-app` directory, replacing the routing-key placeholder:

```powershell
npx.cmd supabase secrets set "ORS_API_KEY=YOUR_ORS_API_KEY" "ROUTING_PROVIDER=openrouteservice" --remote --yes
# For current local development:
npx.cmd supabase secrets set "ALLOWED_ORIGIN=http://localhost:8081" --remote --yes
# Once the production domain is known, replace the list (substitute the real domain):
npx.cmd supabase secrets set "ALLOWED_ORIGIN=http://localhost:8081,https://YOUR-PRODUCTION-DOMAIN" --remote --yes

npx.cmd supabase functions deploy create-employee --remote --use-api --yes
npx.cmd supabase functions deploy remove-employee --remote --use-api --yes
npx.cmd supabase functions deploy reset-employee-password --remote --use-api --yes
npx.cmd supabase functions deploy signout-device --remote --use-api --yes
npx.cmd supabase functions deploy get-travel-time --remote --use-api --yes
```

The comma-separated parser is a shared code change: redeploy **all five functions** before relying on a list or HTTP localhost. Merely setting the new secret while old code is deployed still returns a configuration error. Future allowlist changes only need `secrets set` once this code is deployed. Remove development origins from the list when no longer needed.

### Verify CORS preflight

Verified on 23 November 2026 against project `lrbtilnkcigfagbqvwnn`: the initial localhost preflight returned `503 configuration_error` without an allow-origin header. The secret inventory contained no `ALLOWED_ORIGIN`, and the downloaded version-2 helper accepted only a single HTTPS origin. Setting localhost without redeploying that helper would still fail. All five functions were redeployed with the exact-origin list parser, then the missing secret was set:

```powershell
npx.cmd supabase secrets set "ALLOWED_ORIGIN=http://localhost:8081" --remote=lrbtilnkcigfagbqvwnn --yes
```

All five functions are now `ACTIVE` (version 4 after deployment/secret rollout), with `verify_jwt = true`. Live checks return `204` and exactly `Access-Control-Allow-Origin: http://localhost:8081` for localhost; port 8082, an unlisted HTTPS origin and `Origin: null` return `403 origin_not_allowed` without an allow-origin header. An unauthenticated create-employee POST returns `401`. No employee account was created by these probes.

Read-only production metadata checks confirmed the create path's columns and migration-006 dependencies, including `profiles.must_change_password`, `app_session_valid`, the live-session/password-aware `is_owner`, blocked sessions, and enabled profile/password/account-access triggers. Migrations 003–006 are not missing their required objects; the earlier production inventory in `SECURITY_REVIEW.md` describes an older snapshot. No database migration or security policy was changed during this fix.

### Development diagnostics

The Add Employee screen calls `createEmployee` in `src/lib/adminApi.ts`, which invokes `create-employee`. Its `ownerEndpoint` checks CORS before authenticating or creating records. A failed CORS preflight prevents the browser from reading the underlying `503 configuration_error`; Supabase reports `FunctionsFetchError`, which `adminErrorMessage` maps to the generic connection message.

Temporary `__DEV__`-guarded console diagnostics now print only `{ status, code }`. Readable HTTP errors retain the sanitized nested application or top-level gateway code. A blocked fetch prints `{ status: null, code: 'fetch_error' }` because JavaScript cannot read the upstream status/body. Provider messages, request input, credentials and error objects are never logged; production emits no diagnostic logs. Validation passed: lint, typecheck, 40 function tests, three focused browser tests, and 12 development/production diagnostic checks.

After deploying and setting the secret, test without a user JWT in Windows PowerShell (replace the project reference):

```powershell
curl.exe -i -X OPTIONS "https://YOUR-PROJECT-REF.supabase.co/functions/v1/create-employee" `
  -H "Origin: http://localhost:8081" `
  -H "Access-Control-Request-Method: POST" `
  -H "Access-Control-Request-Headers: authorization,apikey,content-type,x-client-info"
```

An allowed origin must return **204**, an empty body and these headers (header name casing may differ):

```http
Access-Control-Allow-Origin: http://localhost:8081
Access-Control-Allow-Methods: POST, OPTIONS
Access-Control-Allow-Headers: authorization, x-client-info, apikey, content-type, x-supabase-api-version
Vary: Origin
```

For the listed production origin, the allow-origin value is that origin only, never the entire list or `*`. Supabase's gateway may add `Accept-Encoding` to `Vary`; it must still include `Origin`. Repeat with `Origin: https://unlisted-origin.example`: expect **403** and no allow-origin header. POST from an allowed origin still requires a valid active-owner JWT/session; OPTIONS performs no privileged operation. Requests with `Origin: null`, empty Origin, wrong port or lookalike hostname are denied.

All five functions have `verify_jwt = true` in `supabase/config.toml`. Do not pass `--no-verify-jwt`. This
preserves the requested gateway check in addition to application verification. Supabase's legacy gateway check
can reject asymmetric signing-key JWTs before function code runs; the project's signing setup must support
gateway JWT verification. See the
[Supabase gateway authentication guidance](https://supabase.com/kb/troubleshooting/edge-function-401-error-response).

To switch to your own OSRM server:

```powershell
npx.cmd supabase secrets set "ROUTING_PROVIDER=osrm" "OSRM_BASE_URL=https://YOUR_OSRM_SERVER" --remote --yes
```

No public demo routing server is used. Changing a routing secret takes effect without changing client code.
Supported providers are `openrouteservice` (alias `ors`) and `osrm`; missing/unsupported configuration
produces marked estimates.

## Requests and results

Use the typed functions in `src/lib/adminApi.ts`; `supabase.functions.invoke` attaches the signed-in user's
JWT. API errors become `AdminApiError` with `status` and a stable `code`.

| Function                  | JSON input                                | Main result                                      |
| ------------------------- | ----------------------------------------- | ------------------------------------------------ |
| `create-employee`         | `email`, `password`, `full_name`, `phone` | `employee_id`                                    |
| `remove-employee`         | `employee_id`                             | ID, `active: false`, `revoked_sessions`          |
| `reset-employee-password` | `employee_id`, `new_password`             | ID and `revoked_sessions`                        |
| `signout-device`          | `device_id` (the UUID `devices.id`)       | Device/employee IDs, `revoked_sessions`, `scope` |
| `get-travel-time`         | Numeric `dest_lat`, `dest_lng`            | `destination`, `generated_at`, `employees`       |

Passwords require at least eight characters; configured Supabase password rules may be stricter. Names and
phone numbers cannot be blank. Create confirms the Auth email and hardcodes the profile role to employee. If
profile insertion fails, it deletes the new Auth account. If that compensation fails, it attempts a ban, logs
only a fixed event name, and returns `employee_cleanup_failed` for administrator follow-up
rather than reporting success.

Removal refuses the caller and all owner targets. It deactivates the profile and devices, applies a 100-year
Auth ban, and revokes sessions without deleting history. Cross-service operations are not a single
transaction; incomplete operations return an error and are safe to retry. Password reset changes the Auth
password and then revokes sessions.

`signout-device` deactivates the selected row and revokes **all sessions for that employee**. The devices
table has no Auth session mapping, and the owner's current session is never used to sign out the employee.
Migration 006 makes workforce RLS verify actual Auth sessions and password blocks, immediately denying revoked JWTs. Removal also sets
`profiles.active = false` and bans Auth login. See
[Supabase sign-out semantics](https://supabase.com/docs/guides/auth/signout).

Travel time calls `nearest_employees` with the owner's JWT so the SQL owner check and RLS apply. It then
filters for active employees with at least one open attendance row (`clock_out_at is null`). Queries are
paginated. Each employee includes the last location timestamp and its age in seconds. Results are ordered by
travel duration. Coordinates are sent to the configured routing provider, not to the browser.

ORS uses driving-car directions with `[longitude, latitude]` coordinates, returning meters and seconds. At
most four routing requests run concurrently, each with a four-second timeout and a shared 20-second routing
budget. A provider failure, malformed response, missing key, or timeout falls back to the PostGIS
straight-line distance and an estimate at 40 km/h. Such results explicitly have `estimated: true`,
`routing_source: 'estimated'`, and an `estimate_reason`. Estimates are not road distances or live traffic
predictions. No employee is dropped simply because their routing call failed.

## Local checks

```powershell
npm.cmd run check:functions
npm.cmd run lint:functions
npm.cmd run test:functions
npm.cmd run test:db
```

Function tests use the real Supabase SDK with intercepted HTTP requests and no credentials/network access.
They cover non-owner 403s on every endpoint, blocked employee creation by employees, missing/invalid JWTs,
inactive owners, invalid input, creation cleanup, removal/reset/device revocation, active/clocked-in
filtering, routing fallback, and provider switching. Database tests exercise the service-only session RPC in
PostgreSQL/PostGIS, including denial for anon/authenticated and isolation from another employee's sessions.
Actual hosted Auth, gateway, routing, and Storage services still need deployment smoke testing.

## Security migration

Apply migrations through **011_no_forced_password_change.sql** before this password-flow release. Migration 006's live-session validation, session revocation and account-ban synchronization remain; migration 011 removes its former forced-password requirement. New employees and owner resets can sign in directly with the owner's assigned password. The legacy profile column remains false and is ignored by authorization. Resets retain the protected `password_issue_id` nonce and session revocation, including resets to the same password. Each endpoint still rechecks `is_owner` with the caller's JWT. Minimum password length, bounded JSON, strict CORS and sanitized provider/SDK errors are unchanged. Redeploy `create-employee` and `reset-employee-password` using [the PowerShell rollout commands](../../PASSWORD_LOGIN.md); no new secrets or signup-setting changes are required.
