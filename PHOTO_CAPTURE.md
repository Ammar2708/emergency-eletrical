# Live task photos

The current app uses migration 013 and the `upload-task-photo` Edge Function. After applying
the database migrations, run [photo_readiness.sql](supabase/tests/photo_readiness.sql) in the
Supabase SQL editor. Deploy the upload function from the linked project with
`npx.cmd supabase functions deploy upload-task-photo --remote --use-api --yes`.
The upload uses the signed-in employee session and the private `task-photos` bucket.

Chrome permits camera access on `http://localhost`. The upload function uses an exact origin
allowlist, so the localhost origin and port must match its configuration.

## Original migration 010 rollout (PowerShell)

The requested version 007 already belongs to `007_employee_creation_grants.sql`; this change is **010_photo_capture.sql**. Keep existing migration history intact. The following commands apply only the new migration, then record that successful application, so unrelated historical gaps are not automatically replayed. Prerequisite: migrations 001–009 have been applied to the target schema.

```powershell
Set-Location 'C:\Users\ABC\Desktop\Emergency\workforce-app'
npm.cmd ci

# Existing CLI login/link can be reused. Otherwise:
npx.cmd supabase login
npx.cmd supabase link --project-ref lrbtilnkcigfagbqvwnn
npx.cmd supabase migration list --remote

# Run once, only while migration 010 has not yet been applied.
npx.cmd supabase db query --remote --file .\supabase\migrations\010_photo_capture.sql --yes
if ($LASTEXITCODE -ne 0) { throw 'Photo migration failed; do not mark it applied.' }
npx.cmd supabase migration repair 010 --status applied --remote --yes
if ($LASTEXITCODE -ne 0) { throw 'Migration succeeded but history needs repair; do not rerun the SQL.' }
npx.cmd supabase migration list --remote

# Optional remote smoke test: creates temporary fixtures and rolls them all back.
npx.cmd supabase db query --remote --file .\supabase\tests\010_photo_capture.sql --yes
```

For a database whose local/remote migration history already matches, standard `npx.cmd supabase db push --remote` is an alternative to the query/repair pair. Do not run both methods for the same migration.

Build and republish web using the existing Vercel project and existing public Supabase environment variables. Camera access requires HTTPS; Vercel supplies it. The CSP and Permissions-Policy remain unchanged.

```powershell
node .\scripts\configure-web-security.mjs --check
npm.cmd run build:web
# Publish through your existing Vercel deployment workflow.
```

Build a new Android APK. The checked-in `eas.json` preview profile creates an internally distributed APK and uses the preview environment. If this is the first EAS build, `init` links/creates the Expo project. Set the same **public** Supabase URL and publishable/anon key used by the app; no administrative key belongs in the client. Existing configured EAS variables can be reused. The environment commands and APK profile follow the [Expo CLI reference](https://docs.expo.dev/eas/cli/) and [APK guide](https://docs.expo.dev/build-reference/apk/).

```powershell
npx.cmd eas-cli@latest login
# First-time EAS project setup only:
npx.cmd eas-cli@latest init

# Only if these are not already configured in the preview environment:
npx.cmd eas-cli@latest env:set --environment preview --name EXPO_PUBLIC_SUPABASE_URL --value 'https://lrbtilnkcigfagbqvwnn.supabase.co' --visibility plaintext
npx.cmd eas-cli@latest env:set --environment preview --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value 'YOUR_EXISTING_PUBLIC_ANON_OR_PUBLISHABLE_KEY' --visibility plaintext

npx.cmd eas-cli@latest build --platform android --profile preview
```

Download/install the resulting APK on employee phones. The camera module requires a native rebuild; an OTA JavaScript update is insufficient. Coordinate the rollout: the migration retires the former registration RPC and older clients must update to save photos.

Local verification:

```powershell
npx.cmd tsc --noEmit
npx.cmd expo lint
node .\supabase\tests\run-schema-tests.mjs
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npx.cmd playwright test tests/photoCapture.spec.ts tests/tasks.spec.ts
npx.cmd expo export --platform android --output-dir dist-android
```

Browser tests use deterministic live canvas video streams and mocked Supabase HTTP responses; SQL tests execute real PostgreSQL/PostGIS locally. Neither substitutes for checking camera permission prompts, image orientation/quality and the baked-in stamp on a physical Android phone and iPhone Safari. Check Capture → Retake → Use photo, denied camera permission, denied GPS, closing/backgrounding the camera, owner metadata and task completion.
