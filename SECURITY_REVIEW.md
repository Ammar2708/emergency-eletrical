# Security review — updated 26 November 2026

The removal of forced password changes is implemented in the repository; migration **011** and the matching function/client changes have **not been deployed in this change**. Earlier entries describe the original review, not a fresh certification of hosted settings.

## Checked and changed

| Area | Findings and changes |
| --- | --- |
| Secrets | No actual privileged credentials found in the local scan of source, `.env`, app config, exported builds and all 52 local Git blobs (including unreachable objects; one reachable commit). `.env` is ignored/untracked. Added ignores for signing keys, credential files and Vercel local config. Scanner reports paths/types, never values. Client/runtime and web builds accept only Supabase publishable or legacy `anon` keys. |
| RLS | New `006_security.sql` adds restrictive boundaries to all seven application tables and private task objects, preserving existing attendance/task rules. Broad permissive policies cannot override them. Internal blocked-session records have RLS and no API-role privileges. Privileged helpers use fixed search paths and restricted grants. |
| Sessions | Database access verifies that the JWT's actual `auth.sessions` row exists, has not expired and is not banned/password-blocked. Device sign-out, disabling and password resets deny old workforce JWTs immediately rather than waiting for token expiry. |
| Passwords | Employees sign in directly with the email/password assigned or reset by their owner. Migration 011 clears the legacy `must_change_password` flag, retains the column with default false, and removes it from authorization helpers and the address limiter. Profile creation and password changes/resets leave it false. Role/active-field protection, restrictive RLS and live-session checks remain. Password changes and owner resets still block every pre-change session; a protected nonce preserves revocation even for a reset to the same password. Optional employee Settings → Change password verifies the current password with an isolated, nonpersistent Supabase Auth session before updating it; success signs the employee out. Owners can set/reset a password but cannot retrieve an existing password or Auth hash through the app. Client/Edge validation still requires at least eight characters and at most 72 UTF-8 bytes. Local Auth minimum length and disabled signup are unchanged; hosted Auth must retain those settings. |
| Disabled accounts | A profile change atomically bans Auth login, revokes sessions and deactivates devices, retaining history. Client checks on foreground/focus and every 15 visible seconds clear disabled/revoked credentials and close the workspace. Database denial is immediate. |
| Edge Functions | All five verify JWT with `auth.getUser`, check the database's active owner profile, then recheck owner/session access using the caller's JWT. Authorization precedes parsing/actions. Inputs are validated; streamed JSON is capped at 16 KiB. Fixed errors contain no stack/provider bodies. Required `ALLOWED_ORIGIN` is now a comma-separated exact-origin allowlist: HTTPS for production, explicitly listed HTTP loopback for development. Missing/invalid configuration fails closed. Native requests without Origin still need JWT/owner/session checks. Routing rejects insecure OSRM URLs and redirects. |
| Storage | Private `task-photos`, JPEG/PNG/WebP only, 5 MiB maximum, authenticated employee/task folder and assigned in-progress task. Foreign writes, public reads, overwrites and deletes are denied. Registration verifies actual object metadata. Previews request 3,600-second signed URLs, kept in memory. Already-issued bearer links remain usable until expiry; copies cannot be revoked. MIME/size validation is not malware scanning. |
| Client | Unknown SDK/provider messages are sanitized. Application logs contain no staff details, coordinates, passwords or tokens. Native auth sessions persist in AsyncStorage as requested; this storage is not encrypted by the library. The web adapter uses localStorage. Passwords are not persisted by the app. Missing configuration or storage initialization failures fail closed with a retry screen. Browser authenticated fetches use `no-store`. App navigation uses opaque IDs, with no names/emails/passwords in URLs. Requested Maps links necessarily include coordinates; private photo URLs include bearer tokens. They are not logged; referrers are disabled. |
| Web/PDF | Added CSP, DENY framing, no-referrer, nosniff, camera/geolocation restrictions, HSTS and COOP. Scripts are same-origin only, with no inline JS/eval; connections/images allow only the exact Supabase project as needed. Inline styles remain required for React Native Web/print. PDF text is escaped and loads no external assets. Builds reject committed CSP headers that do not match the configured Supabase origin. |
| Dependencies/privacy | Scoped `@expo/fingerprint` minimatch override fixes the audit findings without changing Expo SDK 58. npm reported zero known vulnerabilities; actual Android fingerprint generation succeeded. Added `PRIVACY.md` covering collected data, access, routing/Maps/PDF sharing, actual retention and deletion. |

Only public configuration belongs in Expo `.env`. Privileged/ORS secrets belong in Edge Function settings. An optional Android Maps key is intentionally embedded and must be restricted by package/signing certificate and API; no actual Maps key was found locally.

## Attack tests and validation

`supabase/tests/011_no_forced_password_change.sql` is the current dashboard-compatible attack block after migrations 001–011. It uses real employee/owner SQL roles, JWT claims and Auth session fixtures, with no key/scratch/temp table. A nested sentinel exception rolls back fixtures and intentionally broad test policies. The migration runner retains 006/007 tests against their historical schema before applying later migrations; their former rotation assertions do not describe the current contract.

It tests denial of another employee's attendance, tasks, photo metadata/objects, devices, location and profile; own role/active/password-flag edits; closed attendance editing/reopening/location changes/deletion; attendance insertion for another employee; company settings/owner reports; foreign-folder and foreign-task uploads. Positive controls cover direct assigned-password access, ignored legacy true flags for both roles, clocking and owner history reads. It also tests old-session denial, immediate fresh-session access after owner reset, same-password reset revocation, owner denial of Auth password-hash reads, atomic banning/revocation, RLS and private bucket limits. The runner compares all policies/bucket settings before and after migration 011 and checks that clearing flags neither changes password hashes nor revokes sessions/history.

Passed for this change: fresh and upgrade PostgreSQL/PostGIS suites, including the new migration/attack checks and all earlier regressions; TypeScript, Expo lint, Deno checks/lint and **126 function tests**. Function tests retain owner-only, JWT/CORS, minimum-password, removal/ban and session-revocation coverage. Database tests use PGlite with managed Auth/Storage schema stubs; real hosted Auth/Storage HTTP behavior still needs deployment checks.

Passed: **31 browser tests** for login, attendance and owner management, plus **3 exported-web checks** under the existing CSP. They cover direct login with a legacy true flag, one-time consent, optional current-password verification, password rules, cancellation, sanitized update failures, sign-out after success, role isolation, and disabled/revoked accounts. Web and Android exports passed; the local secret scan reported no findings. The attendance timer test now installs its simulated clock before mounting and restores the wall clock before Auth requests; application attendance behavior is unchanged. Physical Android/iPhone Safari remain device checks.

## Production findings

The original 23 November inventory found missing migration-003–006 objects and absent bucket MIME/size limits. A later read-only inspection, recorded in `supabase/functions/README.md`, confirmed the employee-creation columns, live-session helpers and security triggers were present. These are historical snapshots. No remote inventory or hosted Auth-setting change was performed for this password-flow update, and migration 011 remains unapplied remotely until rollout.

Inventory command (schema/policy/bucket metadata only):

```powershell
npx.cmd supabase db query --remote --read-only --file supabase/tests/security-status.sql
```

Hosted Auth password/signup settings, deployed function versions/CORS, Vercel settings/artifacts and unfetched remote Git objects were not inspected. The secret scan covers local workspace/builds/Git objects, not provider logs, other machines or copies.

## Rollout

1. Review/apply migrations in numeric order. The original security boundary is in **006**; **011_no_forced_password_change.sql** removes only the forced-password gate while keeping the other protections. Version 008 already belongs to address search, so do not add a second 008 file. If earlier SQL was run manually, reconcile history without replaying unrelated migrations. Exact commands for this update are in [PASSWORD_LOGIN.md](PASSWORD_LOGIN.md).
2. Set hosted Supabase Auth minimum password length **8 or stronger**, disable public signup and retain password sign-in. Local `[auth]` config does not automatically update hosted settings. Do not blindly overwrite unrelated existing Auth settings.
3. Apply migration 011 after the earlier migrations, then redeploy only the two employee-password functions. Existing origin, provider and Supabase secrets are unchanged.

```powershell
Set-Location 'C:\Users\ABC\Desktop\Emergency\workforce-app'
npx.cmd supabase migration list --remote
npx.cmd supabase db query --remote --file .\supabase\migrations\011_no_forced_password_change.sql --yes
if ($LASTEXITCODE -ne 0) { throw 'Migration failed; stop here.' }
npx.cmd supabase migration repair 011 --status applied --remote --yes
if ($LASTEXITCODE -ne 0) { throw 'Migration history repair failed; stop here.' }
npx.cmd supabase functions deploy create-employee --remote --use-api --yes
npx.cmd supabase functions deploy reset-employee-password --remote --use-api --yes
```

All functions retain `verify_jwt = true`; confirm the project's signing setup supports gateway verification. Coordinate the database, function and client release. Migration 011 supersedes migration 006's former password-change requirement. For this update, redeploy `create-employee` and `reset-employee-password`; preserve existing secrets and hosted Auth settings.

4. Keep only the two public Supabase variables in Vercel's Expo environment. Run `npm.cmd run security:configure` against that project before release, include `vercel.json`, then `npm.cmd run build:web`. Vercel reads configuration before the build command, so mismatches now fail rather than silently changing already-read headers. Deploy and verify actual HTTPS headers, login, uploads/previews, PDF popups and Safari GPS/camera.
5. Run the current migration-011 attack block. With disposable accounts, verify direct Auth API short-password rejection, first login with the assigned password, consent only once, optional password change with current-password verification, owner reset without a forced change, disabled login refusal, old-token denial, foreign Storage upload denial and native sign-out. Never log credentials.

Local checks:

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run test:db
$env:DENO_DIR=Join-Path (Get-Location) '.deno-cache'
npm.cmd run check:functions
npm.cmd run lint:functions
npm.cmd run test:functions
$env:PLAYWRIGHT_CHANNEL='msedge'
npm.cmd run test:e2e
npm.cmd run check:android
npm.cmd run audit:secrets
```

The separate `test:web-security` suite needs a fake-configuration export with intercepted requests. Run sequentially: set the two public process variables to `https://workforce-test.supabase.co` and `sb_publishable_00000000000000000000000000000000`, run `security:configure`, `build:web`, then `test:web-security`. Afterwards restore/clear those process overrides and run `security:configure` and `build:web` against the real public configuration. Never deploy the test bundle.

`PRIVACY.md` describes actual retention: no automatic purge; disabling retains history. Deletion must remove Storage objects through its API/dashboard before deleting the Auth user and reviewing residual tasks/photos/PDFs/backups.

References: [Supabase sessions](https://supabase.com/docs/guides/auth/sessions), [password security](https://supabase.com/docs/guides/auth/password-security), [Auth triggers](https://supabase.com/docs/guides/auth/managing-user-data), [Vercel configuration](https://vercel.com/docs/project-configuration/vercel-json).
