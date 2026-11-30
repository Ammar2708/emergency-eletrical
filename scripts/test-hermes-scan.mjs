import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { artifactScanText, hermesCompilerPath } from './hermes-scan-text.mjs';

const directory = mkdtempSync(path.join(tmpdir(), 'workforce-bytecode-test-'));
try {
  function compile(name, values) {
    const source = path.join(directory, `${name}.js`), output = path.join(directory, `${name}.hbc`);
    writeFileSync(source, `globalThis.fixture = ${JSON.stringify(values)};`);
    execFileSync(hermesCompilerPath(), ['-emit-binary', '-out', output, source], { stdio: ['ignore', 'pipe', 'pipe'] });
    return artifactScanText(readFileSync(output), output);
  }
  const prefix = ['sb', 'secret', ''].join('_');
  const clean = compile('sdk-prefix', [prefix, 'neighboringUnrelatedIdentifierOfThirtyCharacters']);
  assert(!new RegExp(`${prefix}[A-Za-z0-9_-]{20,}`).test(clean));
  const secret = prefix + 'x'.repeat(40);
  const jwt = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from('{"role":"service_role"}').toString('base64url')}.${'z'.repeat(48)}`;
  const credentials = compile('synthetic-credentials', [secret, jwt]);
  assert(credentials.includes(secret), 'Complete secret strings must remain detectable.');
  assert(credentials.includes(jwt), 'Complete JWT claims must remain detectable.');
  const invalid = path.join(directory, 'invalid.hbc');
  writeFileSync(invalid, Buffer.from('c61fbc03c103191f', 'hex'));
  assert.throws(() => artifactScanText(readFileSync(invalid), invalid), /could not be inspected/);
  console.log('Hermes scanner: SDK prefix isolation, complete secret/JWT preservation and fail-closed inspection passed.');
} finally {
  // Only remove this test's verified, uniquely created temporary directory.
  assert(path.dirname(directory) === path.resolve(tmpdir()) && path.basename(directory).startsWith('workforce-bytecode-test-'));
  rmSync(directory, { recursive: true, force: true });
}
