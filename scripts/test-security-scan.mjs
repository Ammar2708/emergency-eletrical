import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scanner = fileURLToPath(new URL('./security-scan.mjs', import.meta.url));
const directory = mkdtempSync(path.join(tmpdir(), 'workforce-secret-scan-test-'));
const secret = ['sb', 'secret', ''].join('_') + 'x'.repeat(30);
const serviceRole = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from('{"role":"service_role"}').toString('base64url')}.${'x'.repeat(48)}`;
const privateKey = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
const orsKey = Buffer.from(JSON.stringify({ orgId: 1, id: 'scanner-fixture' })).toString('base64');
const geoapifyKey = 'a'.repeat(32);
const googleKey = ['AI', 'za'].join('') + 'x'.repeat(34) + '-';
const expoToken = 'e'.repeat(40);
const credentials = [secret, serviceRole, privateKey, orsKey, geoapifyKey, googleKey, expoToken];

function write(relativePath, value) {
  const target = path.join(directory, relativePath);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, value);
}

function scan(expectedStatus) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PATH'));
  env.PATH = '';
  env.GIT_DIR = path.join(directory, 'missing-repository');
  const { status, stdout, stderr } = spawnSync(process.execPath, [scanner], { cwd: directory, env, encoding: 'utf8' });
  assert(!credentials.some((value) => (stdout ?? '').includes(value) || (stderr ?? '').includes(value)), 'Scanner output leaked a fixture value.');
  assert.equal(status, expectedStatus, 'Unexpected scanner exit status.');
  const report = JSON.parse(stdout);
  assert.equal(report.mode, 'filesystem');
  return report;
}

try {
  for (const folder of ['node_modules', '.git', '.npm-cache', 'dist-android', '.expo', 'test-results']) {
    write(`${folder}/ignored.txt`, secret);
  }
  write('src/debug.log', secret);
  write('dist/index.html', '<title>Clean export</title>');
  assert.equal(scan(0).files_scanned, 1);

  write('dist/app.js', [secret, serviceRole, privateKey, orsKey].join('\n'));
  write('src/config.js', [`GEOAPIFY_API_KEY="${geoapifyKey}"`, googleKey, `EXPO_TOKEN="${expoToken}"`].join('\n'));
  const report = scan(1);
  const findings = report.findings.map(({ location, kind }) => `${location}: ${kind}`).sort();
  assert.deepEqual(findings, [
    'dist/app.js: Supabase secret key',
    'dist/app.js: non-public Supabase JWT',
    'dist/app.js: openrouteservice API key',
    'dist/app.js: private key',
    'src/config.js: Expo access token',
    'src/config.js: Geoapify API key',
    'src/config.js: Google API key',
  ].sort());
  console.log('Filesystem scanner rejected secrets in source and dist, skipped local files, and redacted all values.');
} finally {
  assert(path.dirname(directory) === path.resolve(tmpdir()) && path.basename(directory).startsWith('workforce-secret-scan-test-'));
  rmSync(directory, { recursive: true, force: true });
}
