import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { postgis } from '@electric-sql/pglite-postgis';

const migration = await readFile(new URL('../migrations/001_schema.sql', import.meta.url), 'utf8');
const sessionMigration = await readFile(new URL('../migrations/002_admin_sessions.sql', import.meta.url), 'utf8');
const sessionTests = await readFile(new URL('./002_admin_sessions.sql', import.meta.url), 'utf8');
const attendanceMigration = await readFile(new URL('../migrations/003_attendance_rules.sql', import.meta.url), 'utf8');
const attendanceTests = await readFile(new URL('./003_attendance_rules.sql', import.meta.url), 'utf8');
const taskMigration = await readFile(new URL('../migrations/004_task_rules.sql', import.meta.url), 'utf8');
const taskTests = await readFile(new URL('./004_task_rules.sql', import.meta.url), 'utf8');
const reportMigration = await readFile(new URL('../migrations/005_reports.sql', import.meta.url), 'utf8');
const reportTests = await readFile(new URL('./005_reports.sql', import.meta.url), 'utf8');
const securityMigration = await readFile(new URL('../migrations/006_security.sql', import.meta.url), 'utf8');
const securityTests = await readFile(new URL('./006_security.sql', import.meta.url), 'utf8');
const employeeGrantsMigration = await readFile(new URL('../migrations/007_employee_creation_grants.sql', import.meta.url), 'utf8');
const employeeGrantsTests = await readFile(new URL('./007_employee_creation_grants.sql', import.meta.url), 'utf8');
const addressLimitMigration = await readFile(new URL('../migrations/008_address_search_limit.sql', import.meta.url), 'utf8');
const addressLimitTests = await readFile(new URL('./008_address_search_limit.sql', import.meta.url), 'utf8');
const addressReservationMigration = await readFile(new URL('../migrations/009_address_search_reservations.sql', import.meta.url), 'utf8');
const addressReservationTests = await readFile(new URL('./009_address_search_reservations.sql', import.meta.url), 'utf8');
const photoCaptureMigration = await readFile(new URL('../migrations/010_photo_capture.sql', import.meta.url), 'utf8');
const photoCaptureTests = await readFile(new URL('./010_photo_capture.sql', import.meta.url), 'utf8');
const noForcedPasswordMigration = await readFile(new URL('../migrations/011_no_forced_password_change.sql', import.meta.url), 'utf8');
const noForcedPasswordTests = await readFile(new URL('./011_no_forced_password_change.sql', import.meta.url), 'utf8');
const locationMigration = await readFile(new URL('../migrations/012_employee_location_points.sql', import.meta.url), 'utf8');
const locationTests = await readFile(new URL('./012_employee_location_points.sql', import.meta.url), 'utf8');
const multiplePhotosMigration = await readFile(new URL('../migrations/013_multiple_task_photos.sql', import.meta.url), 'utf8');
const multiplePhotosTests = await readFile(new URL('./013_multiple_task_photos.sql', import.meta.url), 'utf8');
const photoReadiness = await readFile(new URL('./photo_readiness.sql', import.meta.url), 'utf8');
const googleBudgetMigration = await readFile(new URL('../migrations/014_google_maps_budget.sql', import.meta.url), 'utf8');
const locationQualityMigration = await readFile(new URL('../migrations/015_location_quality.sql', import.meta.url), 'utf8');
const locationQualityTests = await readFile(new URL('./015_location_quality.sql', import.meta.url), 'utf8');
const devicePresenceMigration = await readFile(new URL('../migrations/016_device_presence.sql', import.meta.url), 'utf8');
const devicePresenceTests = await readFile(new URL('./016_device_presence.sql', import.meta.url), 'utf8');
const photoRenewalMigration = await readFile(new URL('../migrations/017_task_photo_ticket_renewal.sql', import.meta.url), 'utf8');
const photoRenewalTests = await readFile(new URL('./017_task_photo_ticket_renewal.sql', import.meta.url), 'utf8');
const dashboardTests = await readFile(new URL('./001_schema_rls.sql', import.meta.url), 'utf8');
const localTests = await readFile(new URL('./001_schema_rls.local.sql', import.meta.url), 'utf8');
const localChecks = (localTests.match(/select pg_temp\.(?:assert_true|expect_denied)\(/gi) ?? []).length;
const successNotice = 'All schema/RLS checks passed; test data rolled back';

async function snapshot(db) {
  const { rows } = await db.query(`
    select current_user as username, current_setting('role') as role,
      coalesce(current_setting('request.jwt.claims', true), '') as claims,
      coalesce(current_setting('request.jwt.claim.sub', true), '') as sub,
      (select count(*)::int from auth.users) as users,
      (select count(*)::int from auth.sessions) as sessions,
      (select count(*)::int from auth.refresh_tokens) as refresh_tokens,
      (select count(*)::int from public.profiles) as profiles,
      (select count(*)::int from public.attendance) as attendance,
      (select count(*)::int from public.tasks) as tasks,
      (select count(*)::int from public.task_photos) as photos,
      (select count(*)::int from public.devices) as devices,
      (select count(*)::int from public.employee_locations) as locations,
      (select count(*)::int from storage.objects) as objects,
      (select count(*)::int from storage.buckets) as buckets
  `);
  return rows[0];
}

// Only the managed Supabase Auth/Storage interfaces are simulated here.
// Application tables, functions, triggers, policies, and real PostGIS all come
// from the migration under test. This does not connect to a Supabase project.
const managedSchemas = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create schema storage;
  grant usage on schema public, auth, storage to anon, authenticated;
  create table auth.users (
    id uuid primary key, aud text, role text, email text,
    created_at timestamptz, updated_at timestamptz, encrypted_password text, raw_app_meta_data jsonb, banned_until timestamptz
  );
  create function auth.uid() returns uuid language sql stable set search_path = '' as $$
    select coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
    )::uuid;
  $$;
  create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, not_after timestamptz);
  create table auth.refresh_tokens (
    token text primary key, user_id text not null,
    session_id uuid references auth.sessions(id) on delete cascade
  );
  create table storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (
    id uuid primary key default gen_random_uuid(),
    bucket_id text not null references storage.buckets(id), name text not null, metadata jsonb,
    unique (bucket_id, name)
  );
  alter table storage.objects enable row level security;
  grant select, insert, update, delete on storage.objects to authenticated;
  grant select on storage.objects to anon;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select path[1:cardinality(path)-1] from (select string_to_array(name, '/') as path) t;
  $$;
  -- A permissive policy for other buckets must not make task-photos public.
  create policy other_bucket_anon_read on storage.objects for select to anon using (true);
`;

const originalStarter = `
  create table public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    role text not null check (role in ('owner', 'employee'))
  );
  alter table public.profiles enable row level security;
  revoke all on public.profiles from anon, authenticated;
  grant select on public.profiles to authenticated;
  create policy "Users can read their own profile" on public.profiles
    for select to authenticated using ((select auth.uid()) = id);
  insert into auth.users (id) values ('90000000-0000-4000-8000-000000000001');
  insert into public.profiles (id, role) values ('90000000-0000-4000-8000-000000000001', 'employee');
`;

try {
  for (const mode of ['fresh', 'upgrade']) {
    const db = new PGlite({ extensions: { postgis } });
    try {
      await db.exec(managedSchemas);
      if (mode === 'upgrade') await db.exec(originalStarter);
      await db.exec(migration);
      await db.exec(sessionMigration);
      if (mode === 'upgrade') {
        const { rows } = await db.query(`select role, active, full_name from public.profiles where id = '90000000-0000-4000-8000-000000000001'`);
        assert.deepEqual(rows, [{ role: 'employee', active: true, full_name: null }]);
        const policies = await db.query(`select count(*)::int as count from pg_policies where schemaname = 'public' and policyname = 'Users can read their own profile'`);
        assert.equal(policies.rows[0].count, 0);
      }
      for (const context of ['clean session', 'pre-existing JWT context']) {
        if (context === 'pre-existing JWT context') {
          await db.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false)`,
            ['{"sub":"90000000-0000-4000-8000-000000000001","role":"authenticated"}', '90000000-0000-4000-8000-000000000001']);
        }
        const before = await snapshot(db);
        const notices = [];
        const results = await db.exec(dashboardTests, { onNotice: (notice) => notices.push(notice.message) });
        assert.equal(results.length, 1, 'Dashboard test must be a single SQL statement');
        assert.deepEqual(notices.filter((message) => message === successNotice), [successNotice]);
        assert.deepEqual(await snapshot(db), before, 'Dashboard test must leave rows, role, and JWT settings unchanged');
        console.log(`${mode}: dashboard DO block passed (${context}); all fixtures and session changes rolled back.`);
      }

      // Verify that an actual isolation failure escapes the sentinel handler and
      // also rolls back fixtures. This policy exists only in this isolated DB.
      await db.exec(`create policy test_broken_attendance_read on public.attendance for select to authenticated using (true)`);
      const beforeFailure = await snapshot(db);
      const failureNotices = [];
      await assert.rejects(
        () => db.exec(dashboardTests, { onNotice: (notice) => failureNotices.push(notice.message) }),
        (error) => error.code === 'P0001' && error.message.includes('employee A cannot read employee B attendance'),
        'A broken attendance policy must fail with its clear assertion message',
      );
      assert.ok(!failureNotices.includes(successNotice), 'A failed test must never print success');
      assert.deepEqual(await snapshot(db), beforeFailure, 'Failed dashboard test must also leave no fixtures or session changes');
      await db.exec(`drop policy test_broken_attendance_read on public.attendance`);

      const beforeLocal = await snapshot(db);
      const results = await db.exec(localTests);
      assert.match(results.at(-1).rows[0].result, /All schema\/RLS checks passed/);
      assert.deepEqual(await snapshot(db), beforeLocal, 'Original local tests must still roll back');
      const fixtures = await db.query(`select count(*)::int as count from auth.users where id::text like '10000000-%'`);
      assert.equal(fixtures.rows[0].count, 0, 'Test users must roll back');
      const beforeSessions = await snapshot(db);
      await db.exec(sessionTests);
      assert.deepEqual(await snapshot(db), beforeSessions, 'Session tests must leave no fixtures');
      console.log(`${mode}: service-only session revocation, refresh-token deletion, and user isolation passed.`);
      console.log(`${mode}: failure cleanup verified; original ${localChecks} local schema/RLS assertions also passed.`);
      // Original suites above verify the historical 001/002 contract. Latest rules follow.
      await db.exec(attendanceMigration);
      const beforeAttendance = await snapshot(db);
      await db.exec(attendanceTests);
      assert.deepEqual(await snapshot(db), beforeAttendance, 'Attendance tests must leave no data or session state');
      console.log(`${mode}: consent, server timestamps, unique open shift, location lifecycle, RLS and Realtime passed.`);
      await db.exec(taskMigration);
      const beforeTasks = await snapshot(db);
      await db.exec(taskTests);
      assert.deepEqual(await snapshot(db), beforeTasks, 'Task tests must leave no data or session state');
      console.log(`${mode}: task lifecycle, server timestamps, photo prerequisites, Storage limits and employee isolation passed.`);
      await db.exec(reportMigration);
      const beforeReports = await snapshot(db);
      const settingsBefore = await db.query('select * from public.company_settings');
      await db.exec(reportTests);
      assert.deepEqual(await snapshot(db), beforeReports, 'Report tests must roll back all fixtures and session state');
      assert.deepEqual((await db.query('select * from public.company_settings')).rows, settingsBefore.rows, 'Report tests must restore company settings');
      console.log(`${mode}: Dubai day grouping, multiple/overnight/open shifts, grace boundary, task totals, settings RLS and own-hours isolation passed.`);
      await db.exec(securityMigration);
      const beforeSecurity=await snapshot(db);
      await db.exec(securityTests);
      assert.deepEqual(await snapshot(db),beforeSecurity,'Security tests must leave no data or session changes');
      console.log(`${mode}: historical migration-006 attacks, session revocation and account bans passed.`);
      // Match production: BYPASSRLS alone does not grant table access.
      assert.equal((await db.query("select has_table_privilege('service_role', 'public.profiles', 'select') as allowed")).rows[0].allowed, false);
      await assert.rejects(() => db.transaction(async (tx) => {
        await tx.exec('set local role service_role');
        await tx.query('select id, role, active from public.profiles limit 0');
      }), (error) => error.code === '42501' && error.message.includes('profiles'));
      // The upgrade fixture represents an employee who already changed their password.
      await db.exec("update public.profiles set must_change_password=false where role='employee'");
      const profilesBeforeGrants = await db.query('select * from public.profiles order by id');
      const beforeGrants = await snapshot(db);
      await db.exec(employeeGrantsMigration);
      await db.exec(employeeGrantsMigration);
      assert.deepEqual(await snapshot(db), beforeGrants, 'Repeated grants must preserve rows and sessions');
      assert.deepEqual((await db.query('select * from public.profiles order by id')).rows, profilesBeforeGrants.rows, 'Repeated grants must preserve all profile fields and password flags');
      await db.exec(employeeGrantsTests);
      assert.deepEqual(await snapshot(db), beforeGrants, 'Employee grants tests must roll back all fixtures');
      console.log(`${mode}: missing-grant failure reproduced; idempotent grants enable service-role profile read/insert and preserve owner session checks.`);
      await db.exec(addressLimitMigration);
      const beforeAddressLimits = await snapshot(db);
      await db.exec(addressLimitTests);
      assert.deepEqual(await snapshot(db), beforeAddressLimits, 'Address limiter tests must roll back fixtures');
      assert.equal((await db.query('select count(*)::int as count from reporting_private.address_search_limits')).rows[0].count, 0);
      console.log(`${mode}: service-only address limiter, 60/minute cap, owner isolation and window reset passed.`);
      await db.exec(addressReservationMigration);
      await db.exec(addressReservationTests);
      assert.deepEqual(await snapshot(db), beforeAddressLimits, 'Address reservation tests must roll back fixtures');
      assert.equal((await db.query('select count(*)::int as count from reporting_private.address_search_reservations')).rows[0].count, 0);
      console.log(`${mode}: failed searches refund slots, successful searches remain limited, duplicate/late refunds and expired reservations passed.`);
      const photoPoliciesBefore = await db.query("select * from pg_policies where (schemaname='public' and tablename='task_photos') or (schemaname='storage' and tablename='objects') order by schemaname,tablename,policyname");
      const bucketsBeforeCapture = await db.query('select * from storage.buckets order by id');
      await db.exec(photoCaptureMigration);
      assert.deepEqual((await db.query("select * from pg_policies where (schemaname='public' and tablename='task_photos') or (schemaname='storage' and tablename='objects') order by schemaname,tablename,policyname")).rows, photoPoliciesBefore.rows, 'Capture migration must not change photo or Storage RLS');
      assert.deepEqual((await db.query('select * from storage.buckets order by id')).rows, bucketsBeforeCapture.rows, 'Capture migration must preserve private image-only bucket limits');
      await db.exec(photoCaptureTests);
      assert.deepEqual(await snapshot(db), beforeAddressLimits, 'Photo capture tests must roll back fixtures');
      assert.equal((await db.query('select count(*)::int as count from reporting_private.photo_capture_tickets')).rows[0].count, 0);
      console.log(`${mode}: live capture context, server timestamps, GPS flag, idempotence, legacy RPC removal and unchanged RLS/bucket rules passed.`);
      const policiesBeforePassword = await db.query('select * from pg_policies order by schemaname,tablename,policyname');
      const hashesBeforePassword = await db.query('select id,encrypted_password from auth.users order by id');
      // Represent existing accounts blocked by the former first-login requirement.
      await db.exec('update public.profiles set must_change_password=true');
      await db.exec(noForcedPasswordMigration);
      assert.equal((await db.query('select count(*)::int as count from public.profiles where must_change_password')).rows[0].count, 0, 'Existing flags must be cleared');
      assert.equal((await db.query("select column_default from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='must_change_password'")).rows[0].column_default, 'false');
      assert.deepEqual((await db.query('select id,encrypted_password from auth.users order by id')).rows, hashesBeforePassword.rows, 'Removing the gate must not change passwords');
      assert.deepEqual((await db.query('select * from pg_policies order by schemaname,tablename,policyname')).rows, policiesBeforePassword.rows, 'Existing RLS policies must be preserved');
      assert.deepEqual((await db.query('select * from storage.buckets order by id')).rows, bucketsBeforeCapture.rows, 'Private Storage settings must be preserved');
      assert.deepEqual(await snapshot(db), beforeAddressLimits, 'The migration must not revoke sessions or alter history');
      await db.exec(noForcedPasswordTests);
      await db.exec(photoCaptureTests);
      await db.exec(addressReservationTests);
      assert.deepEqual(await snapshot(db), beforeAddressLimits, 'Latest security tests must roll back fixtures');
      console.log(`${mode}: direct assigned-password access, ignored legacy flags, owner resets, same-password revocation, role isolation, bans and unchanged RLS/Storage passed.`);
      // PGlite has no pg_cron worker. Capture the registration and exercise its SQL directly.
      await db.exec(`create schema cron;
        create table cron.job(jobname text, schedule text, command text);
        create function cron.schedule(text,text,text) returns void language sql as
        $$ insert into cron.job values($1,$2,$3) $$;`);
      await db.exec(locationMigration.replace('create extension if not exists pg_cron with schema pg_catalog;', ''));
      assert.deepEqual((await db.query('select * from cron.job')).rows, [{
        jobname: 'purge-expired-employee-location-points', schedule: '20 2 * * *',
        command: 'select reporting_private.purge_expired_location_points()',
      }]);
      await db.exec(locationTests);
      assert.deepEqual(await snapshot(db), beforeAddressLimits, 'Location tests must roll back fixtures');
      assert.equal((await db.query('select count(*)::int as total from public.employee_location_points')).rows[0].total, 0);
      console.log(`${mode}: shift trail access, duplicate rejection, server time, latest position, retention and cascades passed.`);
      const oldReadiness = await db.query(photoReadiness);
      assert.equal(oldReadiness.rows.find((row) => row.check_name === 'task_photo_limits').ready, false);
      assert.equal(oldReadiness.rows.find((row) => row.check_name === 'public.task_photos').ready, false);
      await db.exec(multiplePhotosMigration);
      const readiness = await db.query(photoReadiness);
      assert.deepEqual(readiness.rows.filter((row) => !row.ready), []);
      await db.exec(multiplePhotosTests);
      assert.deepEqual(await snapshot(db), beforeAddressLimits, 'Multiple photo tests must roll back fixtures');
      console.log(`${mode}: multiple camera photos, storage limits, ticket isolation, removal, locks, offline time and owner audit passed.`);
      await db.exec(googleBudgetMigration);
      await db.exec(locationQualityMigration);
      await db.exec(locationQualityTests);
      assert.deepEqual(await snapshot(db), beforeAddressLimits, 'Location quality tests must roll back fixtures');
      console.log(`${mode}: location quality, route distance, heartbeat, rate and report consistency passed.`);
      await db.exec(devicePresenceMigration);
      await db.exec(devicePresenceTests);
      assert.deepEqual(await snapshot(db), beforeAddressLimits, 'Device presence tests must roll back fixtures');
      assert.equal((await db.query('select count(*)::int as count from reporting_private.device_sessions')).rows[0].count, 0);
      console.log(`${mode}: device registration, heartbeat, RLS, sign-out and owner counts passed.`);
      await db.exec(photoRenewalMigration);
      await db.exec(photoRenewalTests);
      assert.deepEqual(await snapshot(db), beforeAddressLimits, 'Photo renewal tests must roll back fixtures');
      console.log(`${mode}: expired photo ticket renewal, original timestamp, storage and employee authorization passed.`);
    } finally {
      await db.close();
    }
  }
} catch (error) {
  console.error(error.message);
  if (error.where) console.error(error.where);
  process.exitCode = 1;
}
