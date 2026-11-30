# Android launch review

No APK/EAS build, Expo project/account change, deployment or database migration was run for this review.

## 2026-11-28: latest APK and native dependency audit

This follow-up supersedes the earlier optional native Maps setup below. The exact exception on the phone remains unconfirmed because no runtime crash log is available.

Confirmed findings and fixes:

- The latest cloud preview compiled `react-native-maps` even though its resolved configuration had `nativeMapsEnabled: false` and no Maps plugin/key. A JavaScript guard does not remove an autolinked native library. Removed Maps 1.29.11 from the package/lockfile, the conditional plugin config, and all native component imports. The existing employee list, external Google Maps links, address search, pasted links and manual coordinates remain available.
- Reanimated 4.8.0 and Worklets 0.14.0 were installed as transitive peers without direct declarations. SDK 58's local compatibility table specifies 4.7.1 and 0.13.0. `npx.cmd expo install react-native-reanimated react-native-worklets` installed and pinned that pair. The initial online `expo install --check` reported declared dependencies up to date; the final online check also passed after these changes.
- A subsequent scan of every installed package listed in `expo/bundledNativeModules.json` found Gesture Handler 3.5.0 against the SDK's `~3.3.0` requirement. `npx.cmd expo install react-native-gesture-handler` aligned it to 3.3.0 and added a direct declaration. All 38 installed SDK-listed packages now satisfy their expected ranges. Direct declarations keep future clean installs within the SDK's validated native peer versions.

These are confirmed configuration/dependency findings. Native Maps initialization or SDK/native animation/gesture incompatibility are probable crash contributors; none is a proven phone crash cause. No unsupported startup import or incorrect app identity was found.

Installed versions after the fixes:

| Package | Exact version |
| --- | --- |
| expo | 58.1.0 |
| react-native | 0.88.1 |
| expo-router | 58.0.33 |
| react-native-reanimated | 4.7.1 |
| react-native-worklets | 0.13.0 |
| react-native-gesture-handler | 3.3.0 |
| react-native-screens | 4.30.1 |
| react-native-maps | Removed (previously 1.29.11) |
| expo-camera | 58.0.14 |
| expo-location | 58.0.23 |
| expo-secure-store | 58.0.3 |
| expo-print | 58.0.9 |
| expo-sharing | 58.0.24 |
| expo-device | 58.0.5 |

`newArchEnabled` and `jsEngine` are not explicitly overridden in app config. Generated `gradle.properties` confirms `newArchEnabled=true` and `hermesEnabled=true` (effective `jsEngine: hermes`). SDK 58 requires the New Architecture; no architecture downgrade or engine switch was made.

The temporary Android prebuild completed outside the project. Inspection of AndroidManifest.xml, both build.gradle files and MainApplication.kt confirmed:

- Namespace, application ID and Kotlin package are `com.emergencyelectrical.service`; the deep-link scheme is `workforceapp`. The launcher activity is exported and has MAIN/LAUNCHER.
- MainApplication uses the standard Expo ReactHost, PackageList, loadReactNative and lifecycle dispatcher. Gradle resolves the Router entry with Expo's resolver, uses `export:embed` and autolinks packages. No duplicate application/React/Kotlin plugin application was found.
- Active app permissions are INTERNET, CAMERA, ACCESS_COARSE_LOCATION and ACCESS_FINE_LOCATION. Other configured permissions have `tools:node="remove"`. Foreground camera/location behavior and the existing permission prompts are retained. No Maps API metadata is present.
- The resolved React Native autolinking configuration contains Reanimated and Worklets and excludes `react-native-maps`. Expo's internal unversioned compatibility fallback in plugin history is not an installed Maps package or an app-configured Maps plugin.
- The successful local generation needed a process-only Windows glob separator workaround after Expo stalled in package refactoring. It did not alter app dependencies or generated native behavior and is not required for Linux cloud builds. A debug message about a missing legacy BUCK file is harmless; the Expo source explicitly treats that obsolete file as optional.

Router uses the standard `expo-router/entry`. No custom Babel or Metro file is present, so Expo supplies `babel-preset-expo` and its default Metro config. The preset automatically configures Worklets when installed; an extra manual Reanimated/Worklets Babel plugin would be redundant. Web browser globals are confined to `.web` implementations or guarded by `Platform.OS === 'web'`. App startup imports contain no Node built-ins. Native camera/location/print/storage operations retain their existing lazy loading and recovery paths.

Latest existing cloud build: [044585cf-f46d-4c2e-9e08-04243c5992b0](https://expo.dev/accounts/mujahidakhtar/projects/emergency-electrical-service/builds/044585cf-f46d-4c2e-9e08-04243c5992b0), profile preview, SDK 58, version 1.0.0/code 1. Created 27 November 2026 at 23:55:59 and completed 28 November at 00:11:50, Dubai time. Its signed log URL was read privately and is not reproduced here.

Bundling completed in 11.55 seconds with 1,344 modules and no bundling warnings/errors. Gradle ended `BUILD SUCCESSFUL in 14m 58s`. Nonfatal warnings covered AGP/Kotlin flags and old variant APIs, deprecated React Native APIs in third-party libraries, view-shot annotation retention, manifest remove/replace entries with no matching declaration, and Gradle features incompatible with a future Gradle 10. There was no failed Gradle task, native compilation error or build-time crash stack. Cloud build success does not verify a launch on the phone.

Current verification:

- Android production export passed, generating a 3.6 MB Hermes bundle (1,304 modules).
- Online `expo install --check`, typecheck and lint passed.
- Final Expo Doctor: 19/20 passed. Schema lookups consistently failed with connection reset/TLS disconnection; the remote schema check could not be completed. No schema validation error was returned.
- All 126 Edge Function tests passed; fresh and upgrade in-memory schema/RLS tests passed. No live database connection or migration edit was made.
- Hermes scanner regression tests passed after allowing execution of the local compiler.
- Browser regression verification is recorded after the current run finishes.
- Both temporary native projects were deleted after inspection; the real project has no generated Android/iOS folder.

References: [SDK 58 Reanimated installation](https://docs.expo.dev/versions/v58.0.0/sdk/reanimated/), [Router standard setup](https://docs.expo.dev/router/installation/), [New Architecture requirement](https://docs.expo.dev/guides/new-architecture/), [Google Maps native configuration](https://docs.expo.dev/versions/v58.0.0/sdk/map-view/).

From `workforce-app`, the requested replacement-build command is:

```powershell
npx.cmd eas-cli build --platform android --profile preview --clear-cache
```

This command was not executed. The remaining sections describe earlier work and its historical validation results.

## Follow-up: SDK alignment and requested AsyncStorage adapter

The new Expo Doctor run reported six compatibility mismatches. `npx.cmd expo install --fix` aligned Expo to `~58.1.0`, crypto to `~58.0.9`, location to `~58.0.23`, router to `~58.0.33`, sharing to `~58.0.24` and splash screen to `~58.0.15`. AsyncStorage `2.2.0` already matched SDK 58. The repeat Doctor run passed all 20 checks. These were confirmed dependency issues; identifying the exception in an installed APK still requires a device crash log.

Native Supabase persistence now uses AsyncStorage as requested. No client construction or storage module import runs during module evaluation. Missing/invalid public environment variables show **App configuration error**; storage/SDK failures show fixed, sanitized retry messages. The URL polyfill, literal public-variable reads and root error boundaries remain in place.

Read-only EAS checks confirmed the CLI account is **mujahidakhtar**, both required variables exist in the `preview` environment, the URL matches the intended project and the key is publishable. EXPO_TOKEN was absent; no Expo token was supplied or printed. `eas.json` selects this environment, internal APK distribution and explicitly sets `developmentClient: false`. App identity and camera/location plugin/permission settings are unchanged. See [BUILD.md](BUILD.md) for the exact variable update commands.

## Diagnosis

No device crash log was available and Android Debug Bridge (`adb`) was not installed in this environment, so the exact exception in the installed APK cannot be confirmed. The strongest native-specific risk found was eager loading of native feature modules while Expo Router discovers routes. In particular, both map components imported `react-native-maps` before checking whether a Google Maps key was configured. Its module graph uses `TurboModuleRegistry.getEnforcing`; an absent/incompatible native module can fail before a React screen exists. The old key guard protected rendering only, not module loading.

Supabase client construction also ran during module evaluation, outside any error boundary. Its SDK constructor, native SecureStore import, storage reads, auth subscription and foreground refresh could fail without a recoverable startup screen. Missing variables already prevented client construction, but only produced a disabled sign-in form. Static environment reads were already correct.

| Startup/import path reviewed | Previous failure risk | Current protection |
| --- | --- | --- |
| `src/lib/supabase.ts` | Constructor error; eager native lookup; URL validation/storage failures | No client construction or native storage loading at import time. Validate public configuration and open AsyncStorage before creating the client. Catch constructor/module/storage failures with fixed messages. Native auth intentionally uses AsyncStorage as requested; web uses its localStorage adapter. |
| `app/_layout.tsx` | Root providers/auth imported before an error boundary | Minimal root with global boundary, timed initialization, dynamic Supabase/navigation loading and retry. Missing/invalid configuration shows **App configuration error**. |
| `src/lib/auth.tsx` | Subscription, session restore, secure storage or async refresh failure; indefinite restore | Catch/sanitize failures, bound session restore, retain token-specific profile checks and fail-closed role routing. |
| `src/components/attendance/AttendanceMap.tsx`, `src/components/tasks/DestinationPicker.tsx`, `src/components/AppMap.tsx` | Native Maps import occurred even without a key | Check generated `nativeMapsEnabled` before invoking any loader; defer imports and catch failures. No-key builds always use the existing lists/links/manual destination controls. No Expo Go bypass. |
| `src/components/tasks/PhotoUpload.tsx` → `TaskCamera.tsx` | Eager camera, image manipulator and view-shot native module imports | Load the camera screen only after Take photo. Module/render failures have retry and Close camera controls. Live capture remains mandatory. |
| `src/lib/location.ts` | Eager native location import through attendance/photo helpers | Load inside the existing GPS operation and retain its permission checks, timeout and friendly failure handling. |
| `src/lib/reportExport.ts` | Eager print/sharing imports through report routes | Load when exporting a report. |
| `src/lib/employeeForms.ts` | Eager crypto import through employee forms | Load when generating a password; cryptographically secure generation is unchanged. |
| `expo-device` | Installed native library | No runtime import exists in app/source; it is not part of the startup graph. |
| Router, status bar, safe area, React Native screens | Required navigation/native UI can fail if the binary is inconsistent | App providers/navigation load under the startup boundary. Expo Router has a root ErrorBoundary with sanitized retry. Core Java/Kotlin/C++ crashes still require a device log. |

The global boundary handles React render/lifecycle errors and uncaught native JavaScript errors, plus browser runtime errors/rejected promises. Async startup and auth operations also catch their own failures. Production error screens never display SDK exception strings, stack traces, keys or tokens; Expo's development overlay still displays developer diagnostics. Retrying remounts startup; it never grants access or skips a server check.

The current native auth adapter uses AsyncStorage, not SecureStore. It retains static public environment reads, the URL polyfill, session persistence, foreground auto-refresh and the native process lock. AsyncStorage is not encrypted by the library. Existing SecureStore sessions are not migrated; employees sign in once after updating from that adapter. The web adapter retains the existing localStorage key. Supabase data access, RLS and server session checks are unchanged.

## Configuration and native modules

SDK 58 uses the New Architecture exclusively; disabling it is unsupported. Expo Doctor checks dependency compatibility. Installed `react-native-maps` 1.29.11 documents support for Fabric on React Native >=0.81.1; this project uses 0.88.1. No architecture override or downgrade was introduced.

`app.json` and `app.config.ts` needed no plugin or permission changes: camera, location, SecureStore, sharing, router and splash plugins are present; the Maps plugin is added only with a nonblank `GOOGLE_MAPS_API_KEY`. Print, device, image manipulator and view-shot are autolinked modules without an app config plugin. Resolved Android permissions remain only INTERNET, CAMERA, ACCESS_COARSE_LOCATION and ACCESS_FINE_LOCATION. Other manifest entries have `tools:node="remove"`. App identity, version, EAS linkage and preview APK profile are unchanged.

The local production Android export contains `https://lrbtilnkcigfagbqvwnn.supabase.co` and the expected public key. The key was compared in memory and never printed. Continue using literal `process.env.EXPO_PUBLIC_SUPABASE_URL` and `process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY` reads so Expo can inline them. A local export proves this checkout's configuration, not the contents of an older installed APK.

The secret scanner now reads Hermes artifacts through the installed compiler's string-preserving bytecode dump. Raw HBC places unrelated strings next to one another; the SDK's literal secret-key prefix otherwise produced a false positive. No credential patterns or files were excluded. Synthetic tests confirm that complete secret strings and JWTs remain detectable and failed inspection blocks the audit.

References: [Supabase React Native auth](https://supabase.com/docs/guides/auth/quickstarts/react-native), [SDK 58 AsyncStorage](https://docs.expo.dev/versions/v58.0.0/sdk/async-storage/), [Expo New Architecture requirements](https://docs.expo.dev/guides/new-architecture/), [Maps Fabric compatibility](https://github.com/react-native-maps/react-native-maps#compatibility), [Expo environment inlining](https://docs.expo.dev/guides/environment-variables/), [Router error boundaries](https://docs.expo.dev/router/error-handling/).

## Verification results

- Production Android/Hermes export passed; project URL and expected publishable key were both verified in the final bytecode without printing the key.
- Expo Doctor: 20/20 checks passed.
- Typecheck and lint passed after the SDK alignment, AsyncStorage adapter and updated tests.
- All 20 startup/authentication tests passed sequentially: native AsyncStorage persistence/removal, deferred construction, storage/SDK failures, missing configuration, retries, role isolation, account removal and password/consent flows. An earlier concurrent-export run exceeded browser timeouts; the isolated run passed with the original timeout and assertions.
- All five production CSP/camera/security/startup tests passed, including global runtime errors, rejected promises, sanitized messages and successful retry. The former approval-review blockage is resolved. The uncaught-error tests run in production because Expo's development overlay intentionally displays exception details.
- Production web export passed. Test configuration was removed; the final export and Vercel CSP target the actual Supabase project.
- Complete secret audit passed with no findings. Earlier Hermes scanner synthetic tests also passed.
- The prior broader review passed 84 browser regressions, fresh/upgrade database tests and all 126 Edge Function tests. Server code/schema were unchanged and were not redeployed during the SDK/storage follow-up.

To rerun the production-browser verification in your own PowerShell terminal (Edge installed), run this block. It uses fake public configuration solely for test fixtures and restores the actual Vercel configuration afterward:

```powershell
$startupOriginalVercel = [System.IO.File]::ReadAllText((Join-Path (Get-Location) 'vercel.json'))
$startupOriginalUrl = $env:EXPO_PUBLIC_SUPABASE_URL
$startupOriginalKey = $env:EXPO_PUBLIC_SUPABASE_ANON_KEY
$startupOriginalChannel = $env:PLAYWRIGHT_CHANNEL
try {
  $env:EXPO_PUBLIC_SUPABASE_URL = 'https://workforce-test.supabase.co'
  $env:EXPO_PUBLIC_SUPABASE_ANON_KEY = 'sb_publishable_00000000000000000000000000000000'
  $env:PLAYWRIGHT_CHANNEL = 'msedge'
  node scripts/configure-web-security.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Test header configuration failed.' }
  npm.cmd run build:web
  if ($LASTEXITCODE -ne 0) { throw 'Test web export failed.' }
  npx.cmd playwright test --config playwright.security.config.ts
  if ($LASTEXITCODE -ne 0) { throw 'Production browser tests failed.' }
} finally {
  [System.IO.File]::WriteAllText((Join-Path (Get-Location) 'vercel.json'), $startupOriginalVercel)
  $env:EXPO_PUBLIC_SUPABASE_URL = $startupOriginalUrl
  $env:EXPO_PUBLIC_SUPABASE_ANON_KEY = $startupOriginalKey
  $env:PLAYWRIGHT_CHANNEL = $startupOriginalChannel
  # Restore a real-config export after the fake test bundle.
  npx.cmd expo export --platform web
}
```

## Rebuild and device confirmation

Run from `C:\Users\ABC\Desktop\Emergency\workforce-app` after the checks pass:

```powershell
npx.cmd eas-cli build --platform android --profile preview --clear-cache
```

This command has **not** been run. Reuse the existing project and keystore. If no keystore exists and EAS asks to generate one, answer Yes. Install the new APK and test a cold start signed out, persisted login, denied permissions, camera capture, PDF export and the no-key map list.

If the new binary still closes, capture a local device log with Android platform-tools. Launch the app, then save the crash buffer:

```powershell
adb.exe logcat -b crash -d > android-crash.txt
```

Review/redact logs before sharing them. A JavaScript boundary cannot recover an operating-system/native process crash.
