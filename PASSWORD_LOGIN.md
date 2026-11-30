# Owner-assigned password login — PowerShell rollout

Employees sign in with the email and password assigned or reset by their owner. They see the current location notice until they accept it. Employees request a reset from their owner when needed.

Migration **008 already belongs to address search**, and 009/010 are also present. This update therefore uses **011_no_forced_password_change.sql**. Do not rename deployed migrations or add a second 008. The legacy column remains, defaults to false and no longer gates authorization. Existing flags are cleared without changing passwords or revoking sessions just for that cleanup.

Prerequisite: migrations 001–010 have been applied to the target schema. Use the existing linked project/login; the login/link commands below are only needed if the CLI is not configured. Migration 011 is idempotent, but record its successful application only after the SQL succeeds. The explicit file command avoids replaying unrelated gaps in historical migration bookkeeping.

```powershell
Set-Location 'C:\Users\ABC\Desktop\Emergency\workforce-app'
npm.cmd ci

# Only if not already signed in/linked:
npx.cmd supabase login
npx.cmd supabase link --project-ref lrbtilnkcigfagbqvwnn

npx.cmd supabase migration list --remote
npx.cmd supabase db query --remote --file .\supabase\migrations\011_no_forced_password_change.sql --yes
if ($LASTEXITCODE -ne 0) { throw 'Migration failed; do not mark it applied or deploy the functions.' }
npx.cmd supabase migration repair 011 --status applied --remote --yes
if ($LASTEXITCODE -ne 0) { throw 'The SQL succeeded but migration history needs repair; stop here.' }
npx.cmd supabase migration list --remote

npx.cmd supabase functions deploy create-employee --remote --use-api --yes
if ($LASTEXITCODE -ne 0) { throw 'create-employee deployment failed.' }
npx.cmd supabase functions deploy reset-employee-password --remote --use-api --yes
if ($LASTEXITCODE -ne 0) { throw 'reset-employee-password deployment failed.' }
npx.cmd supabase functions list
```

If all local/remote history already matches, `npx.cmd supabase db push --remote` is an alternative to the file-query/history-repair pair. Do not use `--include-all` to replay unknown historical gaps. No new secrets, JWT changes or signup-setting changes are required. Keep existing hosted Auth minimum password length at least eight, public signup disabled, `verify_jwt = true`, and the current CORS allowlist. The migration keeps the password-reset nonce and old-session denial, profile role/active protection, removed-account bans, and all existing RLS/Storage policies and bucket settings.

Publish the updated client too; a cached older client may still show the retired forced-change route until it receives the new bundle. The migration must precede function rollout because the former profile/Auth triggers otherwise reinstate the flag.

```powershell
node .\scripts\configure-web-security.mjs --check
npm.cmd run build:web
# Republish through the existing Vercel workflow.

# Build/install an updated APK using the existing Expo project/environment:
npx.cmd eas-cli@latest build --platform android --profile preview
```

Local verification commands:

```powershell
npx.cmd tsc --noEmit
npx.cmd expo lint
node .\supabase\tests\run-schema-tests.mjs
$env:DENO_DIR = Join-Path $PWD '.deno-cache'
npm.cmd run check:functions
npm.cmd run lint:functions
npm.cmd run test:functions
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npx.cmd playwright test tests/auth.spec.ts tests/attendance.spec.ts tests/owner.spec.ts
```

For a hosted smoke test, use disposable employee accounts. Sign in with the assigned password and accept the current location notice. Reset the password as owner, confirm the employee can sign in immediately with the new password and that older sessions lose access, then remove the employee and confirm that access is denied. SQL fixtures exercise PostgreSQL locally. Browser and function tests intercept requests.
