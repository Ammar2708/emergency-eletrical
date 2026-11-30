import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
export function hermesCompilerPath() {
  const platform = { win32: 'win64-bin/hermesc.exe', linux: 'linux64-bin/hermesc', darwin: 'osx-bin/hermesc' }[process.platform];
  if (!platform) throw new Error('Native bytecode inspection is unavailable on this platform.');
  return path.join(path.dirname(require.resolve('hermes-compiler/package.json')), 'hermesc', platform);
}

export function artifactScanText(bytes, file) {
  if (path.extname(file) !== '.hbc') return bytes.toString('utf8');
  try {
    // HBC packs strings together without separators: a literal SDK prefix such
    // as sb_secret_ can otherwise be joined to an unrelated neighboring string.
    // The dump preserves the complete strings (including keys/JWTs), separately.
    return execFileSync(hermesCompilerPath(), ['-dump-bytecode', file], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    // Never emit the compiler output: it may contain credential strings.
    throw new Error('Native bytecode could not be inspected.');
  }
}
