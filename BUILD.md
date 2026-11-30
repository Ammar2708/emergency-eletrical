# Production builds — Windows PowerShell

Run these commands from `workforce-app` with Node.js 22.13 or newer. Use `npx.cmd`/`npm.cmd` so PowerShell execution policy does not block the command shims. These instructions prepare/build the existing app; no features, database rules or authentication settings are changed.

| Profile | Android output | Expo environment | Purpose |
| --- | --- | --- | --- |
| `preview` | `.apk` | `preview` | Install directly on a phone |
| `production` | `.aab` | `production` | Upload to Google Play |

The preview environment must contain **EXPO_PUBLIC_SUPABASE_URL** and **EXPO_PUBLIC_SUPABASE_ANON_KEY**. These are public values embedded in the app. Use your Supabase **publishable key**; server/service-role keys and ORS secrets stay in Supabase. The production profile uses its separate production environment, which must be configured separately before an AAB build. Values are selected through `eas.json`'s `environment` field, not committed into the profiles.

The app identity is **Emergency Electrical Service**, slug **emergency-electrical-service**, and Android package **com.emergencyelectrical.service**. The app config specifies version **1.1.0** and Android version code **2**. Both Android build profiles increment the EAS remote version code. Confirm the remote counter is at least as high as the newest APK you have distributed. To initialize the counter so the next APK uses code 2 after an APK with code 1, set the remote Android counter to 1 before building. A new remote counter bootstrapped from the local code 2 can produce code 3. Keep updating the user-visible version in `app.json` for future releases.

## 1. Install and configure the public values

Run all blocks in the same PowerShell window so the variables remain available. The URL below is the already-linked Supabase project; replace it if intentionally targeting another project.

```powershell
Set-Location 'C:\Users\ABC\Desktop\Emergency\workforce-app'
npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }

$buildSupabaseUrl = 'https://lrbtilnkcigfagbqvwnn.supabase.co'
$buildSupabaseAnonKey = (Read-Host 'Paste the public Supabase publishable key (sb_publishable_...)').Trim()
if ($buildSupabaseAnonKey -notmatch '^sb_publishable_[A-Za-z0-9_-]{20,}$') { throw 'Use the public publishable key, never a secret or service key.' }
$env:EXPO_PUBLIC_SUPABASE_URL = $buildSupabaseUrl
$env:EXPO_PUBLIC_SUPABASE_ANON_KEY = $buildSupabaseAnonKey
```

Before using a build, apply the existing migrations through 011 and deploy the current Supabase functions. See [PASSWORD_LOGIN.md](PASSWORD_LOGIN.md), [PHOTO_CAPTURE.md](PHOTO_CAPTURE.md) and [the function deployment guide](supabase/functions/README.md). This build preparation adds no migration or new server secret.

## 2. Check the existing Expo account and project

The project is already linked to **@mujahidakhtar/emergency-electrical-service**. Keep that link. `whoami` must show **mujahidakhtar** before continuing. If an Expo token variable is present, stop and open a terminal without it; use your interactive CLI login. Never paste an Expo token into the repository or these instructions.

```powershell
if (Test-Path Env:EXPO_TOKEN) { throw 'Open a terminal without EXPO_TOKEN before continuing.' }
npx.cmd eas-cli whoami
npx.cmd eas-cli project:info
```

If not logged in, run `npx.cmd eas-cli login` yourself and log in as **mujahidakhtar**, then repeat the checks. Do not run `eas init`, create another project, or change the owner/project ID for a rebuild.

## 3. Set the two public variables in the existing preview environment

Use the public values entered in step 1. No Expo token is needed. Check `project:info` first so the variables target the existing linked project.

```powershell
npx.cmd eas-cli env:create --environment preview --name EXPO_PUBLIC_SUPABASE_URL --value $buildSupabaseUrl --visibility plaintext --force --non-interactive
if ($LASTEXITCODE -ne 0) { throw 'Preview URL setup failed.' }
npx.cmd eas-cli env:create --environment preview --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value $buildSupabaseAnonKey --visibility plaintext --force --non-interactive
if ($LASTEXITCODE -ne 0) { throw 'Preview public key setup failed.' }
```

**This build uses the existing location lists and Google Maps links.** No Google Maps key is configured, so `react-native-maps`, its plugin, and its native component imports have been removed. Address search, manual coordinates, pasted Maps links and external Maps navigation keep working. Setting `GOOGLE_MAPS_API_KEY` alone no longer enables a native map.

The preview profile explicitly selects the `preview` Expo environment, internal distribution, and `android.buildType: apk`. It is not a development client. Native auth uses AsyncStorage with startup validation and a root error boundary. Updating an APK that formerly used SecureStore requires signing in once again; web sessions keep the same localStorage keys.

## 4. Build the preview APK

```powershell
# Directly installable Android APK:
npx.cmd eas-cli build --platform android --profile preview --clear-cache

# View the latest build/download links:
npx.cmd eas-cli@latest build:list --platform android --limit 2
```

For the first preview build in this new team project, answer **Yes** to **Generate a new Android Keystore?** Choose EAS-managed/remote Android credentials if asked. Leave the Android package name as **com.emergencyelectrical.service**; it is already configured. Reuse this new team's keystore for later builds. Install the APK from the build link. The optional AAB command requires the production environment to be configured separately. This repository contains no generated `android/` or `ios/` tree; Expo generates native projects from the config during the cloud build.

After the startup fixes, use `npx.cmd eas-cli build --platform android --profile preview --clear-cache` for the replacement APK. See [STARTUP_REVIEW.md](STARTUP_REVIEW.md) for the native import audit, recovery behavior and device-log instructions. No build was started during that review.

For a separate future Google Play release, configure the two public variables in the production environment first, then run the AAB command separately:

```powershell
npx.cmd eas-cli build --platform android --profile production
```

Android requests camera and foreground location as needed. Shift recording uses background location, a location foreground service and notification permission. The service displays a notification while recording. Test the preview APK on a physical device, including permission denial, locked-screen recording, reconnecting with queued points, clock-out, sign-out and camera capture/retake.

## 5. Export and deploy the web app to Vercel

`vercel.json` uses `npm run build:web`, serves **dist**, preserves SPA deep links and checks CSP against the configured Supabase HTTPS/WebSocket origin. The image policy also allows the owner route map’s tiles from `tile.openstreetmap.org`. Vercel supplies HTTPS for browser camera and location access.

```powershell
# Generate/check headers for the SAME public Supabase URL used by Vercel.
node .\scripts\configure-web-security.mjs
if ($LASTEXITCODE -ne 0) { throw 'Vercel header configuration failed.' }
npm.cmd run build:web
if ($LASTEXITCODE -ne 0) { throw 'Production web export failed.' }

npx.cmd vercel@latest login
npx.cmd vercel@latest link

# Select the existing Vercel project. Its root is this workforce-app directory.
# Set the same public values for production and preview builds:
npx.cmd vercel@latest env add EXPO_PUBLIC_SUPABASE_URL --environment 'production,preview' --value $buildSupabaseUrl --type config --force --yes
if ($LASTEXITCODE -ne 0) { throw 'Vercel URL setup failed.' }
npx.cmd vercel@latest env add EXPO_PUBLIC_SUPABASE_ANON_KEY --environment 'production,preview' --value $buildSupabaseAnonKey --type config --force --yes
if ($LASTEXITCODE -ne 0) { throw 'Vercel public key setup failed.' }

npx.cmd vercel@latest --prod
if ($LASTEXITCODE -ne 0) { throw 'Vercel deployment failed.' }
```

Include the updated `vercel.json` in the release: Vercel reads headers before running its build command. Do not deploy a test export built with `workforce-test.supabase.co`. When deploying from Git instead of the CLI, use `workforce-app` as the Vercel Root Directory and the same public variables/settings.

## 6. Allow the exact localhost and Vercel origins in Supabase

No linked Vercel project or actual Vercel hostname was present locally when this guide was written. Paste the **stable Production Domain shown by Vercel** below, such as `https://your-project.vercel.app`, rather than guessing a deployment hostname. If you use a custom domain, include its exact HTTPS origin too. Keep any existing, still-used origins in the array when updating this secret.

```powershell
$buildLocalOrigin = 'http://localhost:8081'
$buildVercelOrigin = (Read-Host 'Paste the exact production origin from Vercel, without a path').Trim().TrimEnd('/')
$buildOriginUri = [Uri]$buildVercelOrigin
if (-not $buildOriginUri.IsAbsoluteUri -or $buildOriginUri.Scheme -ne 'https' -or $buildOriginUri.AbsolutePath -ne '/' -or $buildOriginUri.Query -or $buildOriginUri.Fragment -or $buildOriginUri.UserInfo) {
    throw 'Use an HTTPS origin only, for example https://your-project.vercel.app.'
}

$buildAllowedOrigins = @($buildLocalOrigin, $buildVercelOrigin)
# Add a custom domain or a particular preview URL only when you use it:
# $buildAllowedOrigins += 'https://your-custom-domain.example'
# $buildAllowedOrigins += 'https://your-exact-preview-deployment.vercel.app'

# Only if the Supabase CLI is not already signed in/linked:
npx.cmd supabase login
npx.cmd supabase link --project-ref lrbtilnkcigfagbqvwnn

npx.cmd supabase secrets set "ALLOWED_ORIGIN=$($buildAllowedOrigins -join ',')" --remote --yes
if ($LASTEXITCODE -ne 0) { throw 'Allowed-origin configuration failed.' }

# Use the listed localhost port during local web development:
npx.cmd expo start --web --localhost --port 8081
```

`ALLOWED_ORIGIN` is one comma-separated secret, for example `http://localhost:8081,https://your-project.vercel.app`. No wildcard, path or trailing slash is allowed. `localhost` and `127.0.0.1`, different ports, and individual preview deployments are distinct origins. Existing functions already support exact-origin lists; changing this secret needs no code change. A new project must first deploy the current Edge Functions using the function guide. Keep `verify_jwt = true`, owner authorization, signup disabled and existing password rules.

## Local validation

```powershell
npx.cmd tsc --noEmit
npx.cmd expo lint
node .\scripts\configure-web-security.mjs --check
npm.cmd run build:web
npx.cmd expo export --platform android --output-dir dist-android
```

The local Android export checks JavaScript/assets; it is not a signed APK/AAB or a physical-device test. Cloud builds, account linking, Vercel publishing and setting remote variables/secrets are performed only when you run the commands above.

References: [Expo build profiles](https://docs.expo.dev/eas/json/), [Expo environment selection](https://docs.expo.dev/eas/environment-variables/usage/), [EAS CLI commands](https://docs.expo.dev/eas/cli/), [Expo permissions](https://docs.expo.dev/guides/permissions/), [Vercel deploy](https://vercel.com/docs/cli/deploy), [Vercel environment variables](https://vercel.com/docs/cli/env).
