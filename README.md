# Emergency Electrical Service

Expo SDK 58, React Native, TypeScript, and Expo Router. Includes email/password sign-in, persistent sessions, role-based navigation, owner employee management, attendance, task workflows, reports and PDF export. Employees have a read-only summary of their own hours.

For Android APK/AAB builds, Expo environment setup, the production web export, Vercel deployment and the exact Supabase origin allowlist commands, see [BUILD.md](BUILD.md).

Security changes require migration **006 after 003–005**, updated Edge Functions, the exact `ALLOWED_ORIGIN` secret and hosted Auth password/signup settings. See [SECURITY_REVIEW.md](SECURITY_REVIEW.md) for findings, test status and deployment commands, and [PRIVACY.md](PRIVACY.md) for data handling. The linked production schema has pending migrations; these repository changes are not deployed.

## Run locally

Use Node.js 22.13 or newer and npm. Dependencies are pinned in `package-lock.json`.

```sh
npm ci
```

The local `.env` is already created with empty values. On a fresh clone, copy `.env.example` to `.env` and set:

```dotenv
EXPO_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR_PUBLIC_ANON_KEY
```

Use only the public anon key. Never put a Supabase service role key or secret key in the app, `.env`, or Vercel's public environment variables. Expo embeds `EXPO_PUBLIC_*` values in the client bundle. `.env` and its variants are ignored; `.env.example` contains no credentials.

Without configuration the app opens sign-in with a setup message and disables submission. After changing `.env`, restart Expo:

```sh
npm run android
npm run web
```

Android needs an emulator/device connected to the development environment, or scan the `npm start` QR code with an Expo Go version supporting SDK 58. For a development build, use `npx expo run:android` with Android Studio/SDK installed. On Windows PowerShell with scripts disabled, use `npm.cmd` and `npx.cmd` instead of `npm` and `npx`.

## Supabase setup

Employees sign in with the password assigned or reset by the owner and accept the current location notice. The employee workspace has Attendance, My tasks, My hours and header sign-out. Owners reset employee passwords. Apply migration **011_no_forced_password_change.sql** with the matching Edge Functions. [PowerShell rollout commands](PASSWORD_LOGIN.md)

1. Apply [`supabase/migrations/001_schema.sql`](supabase/migrations/001_schema.sql) once in the SQL editor as the database administrator. It creates the complete schema and safely extends the original `id`/`role` profiles table if it already exists, preserving users and roles. PostGIS is installed in the `extensions` schema; if already enabled, it must be in that schema.
2. Create and confirm test users through Supabase Authentication. The app signs in existing accounts; it does not provide account creation or role selection.
3. Create the first owner profile with [`supabase/bootstrap_owner.sql`](supabase/bootstrap_owner.sql), replacing its UUID with the Authentication user ID. Other profiles can be provisioned by this owner or trusted administration. For example:

```sql
insert into public.profiles (id, role)
values ('REPLACE_WITH_AUTH_USER_UUID', 'owner');
-- Use 'employee' for the employee test account.
```

The migration is the single schema source of truth. All six application tables have Row Level Security and explicit grants. Employees can read their own profile and edit ordinary contact fields; a database trigger allows only owners to change `role` or `active` through the app. Trusted database administrators can bootstrap accounts. Active owners can read all rows and create/update tasks. Active employees can read/insert/update only their own attendance, devices, and last location, and read/update only tasks assigned to them. Identity/audit columns cannot be rewritten; tasks cannot be reassigned by employees. No client DELETE permissions are granted.

The private `task-photos` bucket uses `employee_id/task_id/filename` object paths. Active employees can upload/read only their own folder for a currently assigned task, and insert matching `task_photos` metadata. Owners can read every task photo. Use unique filenames and `upsert: false`; overwrite/delete access is not granted. Authenticated downloads or signed URLs are required. Both file uploads and metadata writes have policies; metadata rows do not upload files themselves.

`nearest_employees(task_lat, task_lng)` is an owner-only RPC returning active employees with known last locations, contact details, location timestamps, and `distance_meters`, sorted nearest first. It uses PostGIS geography distances in meters. Employees without a location are excluded; returned timestamps let future dispatch screens assess location freshness.

Paste the entire [`supabase/tests/001_schema_rls.sql`](supabase/tests/001_schema_rls.sql) into the Supabase SQL Editor as postgres after applying the migration. It is one `DO` statement, with no temporary tables or helper functions and no top-level transaction commands. It creates random fixture accounts, uses the actual `authenticated` SQL role and per-user JWT claims, proves attendance/task isolation and blocked changes to role/active, and checks owner access across all six tables, photo policies, disabled accounts, distances, RLS flags, and bucket privacy. An exact success sentinel rolls back the nested block's fixtures and role/JWT changes; unexpected errors are rethrown. It verifies cleanup before printing `All schema/RLS checks passed; test data rolled back`. No service role key is needed.

The original session-based suite remains in [`supabase/tests/001_schema_rls.local.sql`](supabase/tests/001_schema_rls.local.sql) for local psql use. With psql, run `psql -v ON_ERROR_STOP=1 -f supabase/tests/001_schema_rls.local.sql` against the intended database.

## Navigation and sessions

Owner-only administrative Edge Functions, typed client wrappers, routing-provider settings, and exact PowerShell deployment commands are documented in [`supabase/functions/README.md`](supabase/functions/README.md). Apply migration `002_admin_sessions.sql` and deploy the employee administration functions before using the owner actions.

The owner home (`/owner`) lists employees with contact details, current clock-in status, and active-device counts. Search matches name, email, and phone; Active/Disabled filters keep removed accounts visible. Native pull-to-refresh, a web touch pull gesture, and a refresh button reload the data. Employee status/device summaries are read through the signed-in owner's Supabase client and existing RLS policies; no privileged key is used in the UI.

`/employees/add` validates staff details, generates 20-character passwords with Expo Crypto, and calls `create-employee`. Its success screen shows the email, a masked password that can be revealed, and a reminder to share credentials securely. Passwords remain only in component memory and are cleared when the form is reset or left.

`/employees/[employeeId]` shows the profile and active devices, with confirmation dialogs for device sign-out and employee removal, plus a password-reset form. Actions use `src/lib/adminApi.ts`, block duplicate submissions, and refresh after completion. Removal disables the employee without deleting history, and returning to the directory selects Disabled. The owner sign-out button stays in the company header. Layouts are centered with a maximum width on web and adapt to phone widths. Browser tests cover success/error paths, confirmations, password generation, duplicate taps, device refresh, and disabled history retention.

```text
app/
  _layout.tsx              Auth provider and Stack.Protected role guards
  index.tsx                Redirect based on session and profiles.role
  access.tsx               Failed/missing role recovery
  (auth)/sign-in.tsx        /sign-in
  (owner)/owner.tsx         /owner
  (owner)/employees/        /employees/add and /employees/[employeeId]
  (employee)/employee.tsx   /employee
src/
  components/              Shared mobile-first UI and map adapter
  config/company.ts        Shared company name for UI, titles, and future reports
  config/theme.ts          Navy and amber UI colors
  lib/supabase.ts           Typed Supabase client and session storage
  lib/auth.tsx              Session lifecycle and profile lookup
  types/database.ts        Profile, role, and initial database types
```

After sign-in or session restoration the app reads `profiles` where `id = session.user.id`. Owners can open only the owner group, employees only the employee group. Direct links to a different role's screens return to the correct workspace. Signed-out users are sent to sign-in. Missing profiles, unknown roles, and lookup failures grant no workspace access and offer retry/sign-out. Profile requests are cancelled on session changes, and a previous session's role cannot unlock a new session.

Native sessions use `expo-secure-store`; web sessions use `window.localStorage`, including on iPhone Safari. Storage is accessed lazily so importing the client is safe in Node tooling. Auth callbacks stay synchronous; profile queries run separately. Native token refresh follows the app's foreground/background state. Sign-out clears the current device/browser session.

Android shows the attendance location list and external map links. The web attendance map uses OpenStreetMap tiles. Any Google Maps API credential for the Edge Functions belongs in Supabase server secrets.

## Attendance

Apply [`supabase/migrations/003_attendance_rules.sql`](supabase/migrations/003_attendance_rules.sql) after 001 and 002, before using attendance. For a linked CLI project in Windows PowerShell, preview and apply pending migrations with:

```powershell
Set-Location C:\Users\ABC\Desktop\Emergency\workforce-app
npx.cmd supabase db push --remote --skip-vault --dry-run
npx.cmd supabase db push --remote --skip-vault
```

The migration adds `profiles.location_consent_at`, a partial unique index allowing only one open shift per employee, server timestamp/immutable-history triggers, narrowly scoped employee RPCs, and Realtime publication entries. It preserves existing history. If duplicate open shifts already exist, it stops with a clear error so an administrator can resolve the actual clock-out times. It never guesses or deletes shifts.

Apply [migration 012](supabase/migrations/012_employee_location_points.sql) after 011 for the versioned location notice, shift trail and retention job. Staff accept the updated notice once. Clock In and Clock Out require a fresh GPS fix. The database controls the attendance times and saves the corresponding trail points in the same transactions.

During an open shift the app samples about every 60 seconds or after moving more than 30 meters. Android uses a background location service with a visible notification and can queue up to 200 points for the current shift. Web records while the page is open, visible and online. It marks interruptions in the route and keeps no offline queue. The shift timer uses a server-time anchor. Daily totals include multiple shifts and overnight hours clipped at Dubai midnight.

Owners use **Attendance** for live locations and their update age. Current and past shifts link to an owner-only route with distance, timeline and signal gaps. Web uses OpenStreetMap tiles in Leaflet. Native shows the coordinates and a Google Maps link. The daily retention job uses `company_settings.location_retention_days`, which defaults to 90. [Privacy notice](PRIVACY.md)

Run `npm.cmd run test:db` to test the migration sequence. The runner checks the earlier attendance contract before applying newer migrations. It verifies the current trail permissions, duplicate rejection, capture times, retention and cascades after migration 012. [Location trail SQL checks](supabase/tests/012_employee_location_points.sql)

Native Supabase auth sessions persist with AsyncStorage; its web adapter uses localStorage. The app does not persist passwords. Camera photos use live capture only; no image picker is installed. Location, PDF print/sharing and optional maps load when needed. Startup configuration and JavaScript errors show a retry screen; see [STARTUP_REVIEW.md](STARTUP_REVIEW.md).

## Tasks

Apply [`supabase/migrations/004_task_rules.sql`](supabase/migrations/004_task_rules.sql) after migrations 001–003 before running this version. The migration adds assignment/start/cancellation timestamps and the `cancelled` status, retains history, and tightens task/photo writes. Pending tasks can be reassigned only to active employees or cancelled by an owner. Assigned employees can transition Pending → In progress → Completed. The database sets the times, rejects changes to task details by employees, and requires both BEFORE and AFTER records backed by private Storage objects before completion. AFTER metadata cannot be saved before BEFORE. A parent-row lock serializes photo registration and completion.

Owners use **Tasks** (`/tasks`) to search and filter jobs, **Create task** (`/tasks/new`) to assign work, and `/tasks/[taskId]` for destination, status, times and photos. Destinations remain optional. **Site address** searches after three characters and 400 ms without typing, showing up to six full addresses. Selecting a result saves its text, latitude and longitude; editing it clears the selection. A typed address must be selected before saving. Clear removes the destination; the confirmation links to Google Maps. Arrow keys, Enter and Escape work on web. Employees see only the saved address and Maps link.

**Use a Google Maps link or coordinates** opens the fallback. Full links with `!3d…!4d…`, query coordinates, or map-view coordinates are supported. Pin coordinates take precedence over the map center; map-view results require verification with **Use coordinates**. Short `maps.app.goo.gl` links must be expanded first. Android also offers a pin picker when native Maps is configured. The app calls only Supabase for search; provider requests run in `search-address`. Configure the soft UAE bias and optional ISO two-letter country filter in `src/config/company.ts` (`ADDRESS_SEARCH`). See [address search deployment](supabase/functions/README.md#owner-address-search) for the required migration and PowerShell commands.

With valid destination coordinates, `get-travel-time` supplies clocked-in employees with recorded locations, ordered by drive time, showing distance, location age and **estimated** when routing falls back. All active employees remain available for manual assignment if routing fails or a staff member has no location. The existing Edge Function must be deployed; no routing key is required for estimates.

Employees use **My tasks** (`/my-tasks`) and `/my-tasks/[taskId]`. In-progress and pending tasks appear first. The flow is **Start task → upload BEFORE → do the work → upload AFTER → Complete task**. Complete remains disabled until both records are saved. Task navigation keeps attendance tracking mounted in the employee layout, including when opening a task directly.

Task photos use a live camera only. Android uses `expo-camera` with a back-camera preview, Capture, Retake and Use photo; denied permission has an **Open phone settings** button. Web starts `getUserMedia` only after **Start camera** is tapped, with the environment camera, muted inline video for iPhone Safari, and track cleanup on capture, close, page hide and unmount. Web requires HTTPS (localhost is allowed for development). Safari/Chrome permission guidance replaces capture when the camera cannot start; there is no gallery/file-selection fallback or image-picker dependency.

Both platforms create a new JPEG at at most **1600px on the long side**, preserving aspect ratio and stripping original EXIF. A baked-in footer contains **Emergency Electrical Service**, the server-supplied employee name, server capture time in Asia/Dubai, and fresh GPS requested at the shutter tap. Missing GPS is allowed, stamped **location unavailable**, and recorded as `location_missing`. The server capture-context RPC is required: a phone clock is never substituted when it fails. Native composes the photo/footer with `react-native-view-shot` and re-encodes with `expo-image-manipulator`; web draws a camera frame and footer to a canvas. Uploads still use an ArrayBuffer, the current employee JWT and real XHR transfer progress, without overwrite. Client and private-bucket limits remain **5 MB**; the bucket retains its JPEG/PNG/WebP MIME allowlist while new app captures are JPEG. Android gallery/storage and microphone permissions are blocked.

Apply [`010_photo_capture.sql`](supabase/migrations/010_photo_capture.sql) after 001–009. Version **007 is already used** by `007_employee_creation_grants.sql`, so the capture migration uses 010. It adds capture metadata and private single-use capture contexts, takes the capture timestamp from PostgreSQL, and removes the old three-argument registration RPC so outdated clients cannot register photos through the former flow. Existing task/photo/Storage RLS and bucket settings remain unchanged. Legacy photos remain visible and are labeled as lacking a recorded capture time. Owners see capture time, a Google Maps link for coordinates, or a **No location** warning under each photo. Install the new Android APK after rollout; an older APK cannot use the new registration RPC. Exact PowerShell commands are in [PHOTO_CAPTURE.md](PHOTO_CAPTURE.md).

Retries retain the compressed image and unique path while the task screen remains open. A lost upload response can safely retry an existing object; a metadata-only failure retries registration without uploading again. Registration is idempotent, validates the actual object's type/size and the employee/task path, and stamps upload time on the server. Uploading is restricted to the assigned employee's own folder on an in-progress task. Public access, overwrite and deletion are denied. Leaving the screen after a failed metadata save can leave an unreferenced private object; retry before leaving to register it.

Photo previews use `createSignedUrls(..., 3600)`, held only in memory. Links are renewed after 55 minutes and when the view returns to the foreground. **Refresh photos** recovers from failed/expired previews. Owners can read all task photos; employees can read only photos for tasks assigned to them in their own folder.

`npm.cmd run test:db` applies migrations and their corresponding SQL tests in fresh and upgraded PostgreSQL databases. The new [`010_photo_capture.sql` test](supabase/tests/010_photo_capture.sql) verifies server capture time, missing GPS flags, authenticated employee/task boundaries, retry idempotence, rejection of captures without a server context, and removal of the old registration RPC. It also checks that migration 010 leaves all photo/Storage RLS policies and bucket settings identical. Browser tests exercise the live video stream, permission failures, track cleanup, retake, server clock vs phone clock, fresh/missing GPS, baked-in JPEG footer, upload retries, signed previews and completion. `tests/production/photoCapture.spec.ts` checks the actual exported web build under CSP and detects any photo file input.

## Reports and PDFs

Apply [`supabase/migrations/005_reports.sql`](supabase/migrations/005_reports.sql) after migrations 001–004. It creates the singleton `company_settings` table with owner-only RLS, expected start **08:00** and **0 grace minutes** by default. Owners can change these at **Reports → Attendance settings** (`/settings`). Updates accept only the expected time and grace minutes; audit identity/time come from the server. Settings use a 24-hour Dubai time and 0–1440 whole grace minutes. Current settings recalculate lateness for all dates; this is not a historical schedule/versioning system.

Owners use **Reports** (`/reports`) to choose an employee or **All employees**, including disabled staff. Presets are Today, This week (Monday through today), This month (first through today), and Custom with inclusive dates up to 366 days. Web uses date-picker inputs; native custom dates use YYYY-MM-DD entry. The summary table sorts by name, days worked, total hours, late days and completed tasks. It scrolls horizontally on phones, and employee names open the daily report.

PostgreSQL calculates hours and day boundaries in **Asia/Dubai** using one server snapshot per report. Multiple shifts add together; overnight hours split at midnight, and open shifts stop at the server snapshot. Days with open shifts are marked provisional, including past dates crossed by a still-open shift. Days worked count dates with any attendance segment. First clock-in and last recorded clock-out retain their actual event timestamps (including dates outside the day for overnight work). Each shift has its clock-in/out Google Maps links when coordinates exist. A previous closed shift's clock-out remains visible even if a later shift is still open.

Lateness means the day's first clock-in is strictly after expected start plus grace. Exactly on the threshold is on time. Overnight carry-in counts as on time; days without attendance have no late flag. No weekend, holiday or absence rules are assumed. Completed tasks are counted by their Dubai completion date within the selected range; each employee PDF lists their titles and completion dates. Hours display two decimals; totals sum unrounded seconds.

`owner_reports` verifies the caller is an active owner before accessing any report data. `my_hours_report` verifies an active employee, accepts **no employee ID**, and returns only that user's daily hours and hours totals. Employee payloads exclude company settings, late flags, locations, other employees and task details. Internal calculation functions live in an unexposed schema with no API-role usage/execute grants. Both public RPCs use fixed search paths and explicit database role checks. Raw settings remain owner-only under RLS. Employees open **My hours** (`/my-hours`), which offers dates and refresh but no editing, settings or exports.

**Export PDF** creates a fresh server snapshot for one employee, with the shared company name from `src/config/company.ts`, name/phone, period, generated Dubai date/time, daily attendance, totals, private-location links and completed tasks. **Export all employees** exports the sorted summary for the range, with employee-day and hours/task totals. Both mark provisional open hours and include calculation notes. Exported HTML escapes all user-controlled text, uses print page margins/repeating headers, and loads no external fonts/assets.

On Android/native, `expo-print` creates the PDF and `expo-sharing` opens the system share sheet; devices without file sharing use the native print dialog. Web reserves a blank print window immediately on the user tap, fetches fresh authorized data, then writes the report and opens the print dialog. The print window also has a **Print / Save as PDF** button for browsers requiring another tap. Allow site pop-ups if blocked; report failures close the blank window. Web reports are not uploaded to public storage. Keep the report view open until export finishes. Rebuild a native development app if its existing binary lacks Expo Print/Sharing.

[`supabase/tests/005_reports.sql`](supabase/tests/005_reports.sql) is one dashboard-friendly `DO` statement after all five migrations. It verifies multiple/overnight/open shifts, exact grace boundaries, zero/future days, completed task totals, settings audit/RLS, private-function denial, owner access, own-hours isolation, and rollback of fixtures/settings. `npm run test:db` runs this plus earlier suites in fresh/upgraded PostgreSQL. `tests/reports.spec.ts` exercises date presets, filters/sorting, settings, escaped HTML, actual generated browser PDF files, print-window/error behavior, duplicate-action prevention and read-only employee controls. Native print/share and physical iPhone Safari still need device checks.

## Vercel and iPhone Safari

Set the Vercel project's **Root Directory** to `workforce-app` if importing the parent repository. `vercel.json` configures `npm run build:web`, output directory `dist`, and an SPA rewrite so direct links and refreshes work. Add the same two `EXPO_PUBLIC_*` environment variables to Vercel before building. Rebuild after changing them.

```sh
npm run build:web
```

Deploy `dist` through Vercel using the included configuration. No deployment is performed by this starter setup. Open the HTTPS deployment URL in Safari on iPhone; a native iOS build is not required. Inputs use 16px text to avoid Safari's automatic form zoom, and layouts respect safe areas.

## Checks

```sh
npm run typecheck
npm run lint
npx expo install --check
npx expo-doctor
npm run build:web
npm run check:android
npx playwright install chromium
npm run test:e2e
npm run test:db
```

The Android check compiles a production JS/assets bundle into `dist-android`; it is not an APK or a device runtime test. Browser tests use mocked Supabase responses and cover role isolation, persistence, sign-out, changed roles, missing/unknown roles, and profile errors/retry. They run at a mobile viewport and do not need real credentials. To use an installed Microsoft Edge instead of downloading Chromium, set `PLAYWRIGHT_CHANNEL=msedge` in your shell.

To verify live authentication after configuring Supabase, sign in as each role, refresh, open the other role's URL, sign out, and test an account without a profile.

`test:db` executes the actual migration and PostGIS computations in isolated PGlite PostgreSQL instances for both a fresh install and an upgrade from the starter schema. It runs the dashboard block twice, including with pre-existing JWT settings, verifies rows and session settings remain unchanged, and confirms a deliberately broken attendance policy raises a clear error without leaving fixtures. It also runs all 38 assertions in the original local suite. Only Supabase's managed Auth/Storage interfaces are simulated; it does not contact your project or validate actual Storage HTTP uploads.

References: [Expo protected routes](https://docs.expo.dev/router/advanced/protected/), [Supabase React Native authentication](https://supabase.com/docs/guides/auth/quickstarts/react-native), [Expo deployment to Vercel](https://docs.expo.dev/guides/publishing-websites/#vercel).
