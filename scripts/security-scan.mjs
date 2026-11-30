import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { artifactScanText } from './hermes-scan-text.mjs';

const root = process.cwd();
const excluded = new Set(['.git', 'node_modules', '.expo', '.deno-cache', '.npm-cache', 'playwright-report', 'test-results']);
const debugLog = /^(?:debug\.log|(?:npm|yarn|pnpm)-(?:debug|error)(?:[.-].*)?|\.pnpm-debug\.log)$/i;
const findings = [];
let files = 0;

const rules = [
  ['Supabase secret key', /sb_secret_[A-Za-z0-9_-]{20,}/],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/],
  ['provider credential', /(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk_live_[A-Za-z0-9]{16,}|npm_[A-Za-z0-9]{30,}|sbp_[a-f0-9]{40}|AKIA[A-Z0-9]{16})/],
  ['database connection password', /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^/\s:"']+:[^@\s"']+@/],
  ['Google API key', /\bAIza[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/],
  ['Google OAuth token', /\b(?:ya29\.[A-Za-z0-9_-]{20,}|GOCSPX-[A-Za-z0-9_-]{20,})/],
  ['Expo access token', /\bexpo_(?:pat_|token_)?[A-Za-z0-9_-]{30,}/i],
  ['Geoapify API key', /\b(?:geoapify\.com\/[^\s"'<>]*?[?&]apiKey=|geoapify[._-]api[._-]?key\s*["']?\s*[:=]\s*["']?)[a-f0-9]{32}\b/i],
];

const namedRules = new Map([
  ['SUPABASE_SERVICE_ROLE_KEY', 'Supabase service role key'],
  ['ORS_API_KEY', 'openrouteservice API key'],
  ['OPENROUTESERVICE_API_KEY', 'openrouteservice API key'],
  ['GEOAPIFY_API_KEY', 'Geoapify API key'],
  ['GOOGLE_API_KEY', 'Google API key'],
  ['GOOGLE_MAPS_API_KEY', 'Google API key'],
  ['EXPO_TOKEN', 'Expo access token'],
  ['EXPO_ACCESS_TOKEN', 'Expo access token'],
]);

function inspect(bytes, location, artifactFile) {
  let text;
  try {
    text = artifactFile ? artifactScanText(bytes, artifactFile) : bytes.toString('utf8');
  } catch {
    findings.push({ location, kind: 'native bytecode could not be inspected' });
    return;
  }

  const kinds = new Set();
  for (const [kind, pattern] of rules) {
    if (pattern.test(text)) kinds.add(kind);
  }

  // Several providers issue unprefixed keys. Check literal assignments without
  // treating variable references, empty values, or documented placeholders as keys.
  for (const match of text.matchAll(/\b(?:EXPO_PUBLIC_)?([A-Z][A-Z0-9_]*)["']?\s*[:=]\s*(?:(["'`])([A-Za-z0-9_+./=-]{20,})\2|([A-Za-z0-9_+/=-]{20,})(?![\w.-]))/g)) {
    const kind = namedRules.get(match[1]);
    const value = match[3] ?? match[4];
    if (kind && !/^(?:YOUR_|REPLACE_|PLACEHOLDER)/i.test(value)) kinds.add(kind);
  }

  for (const match of text.matchAll(/\b(?:eyJ[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]{10,}|(eyJvcmdJZCI6[A-Za-z0-9+/=_-]+))/g)) {
    try {
      const claims = JSON.parse(Buffer.from(match[1] ?? match[2], 'base64url').toString('utf8'));
      if (claims.role && claims.role !== 'anon') kinds.add('non-public Supabase JWT');
      if ((match[2] && claims.orgId && claims.id) || /^https?:\/\/account\.heigit\.org(?:\/|$)/i.test(claims.iss ?? '')) {
        kinds.add('openrouteservice API key');
      }
    } catch { /* The match did not contain JSON claims. */ }
  }

  if (/(?:^|\/)\.env(?:\.|$)/.test(location) && !location.endsWith('.example')) {
    for (const line of text.split(/\r?\n/)) {
      const entry = /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*["']?([^"'#\r\n]*)/.exec(line);
      if (!entry || !entry[2].trim()) continue;
      const name = entry[1];
      const kind = namedRules.get(name);
      if (kind) kinds.add(kind);
      else if (/(?:SERVICE_ROLE|SECRET|PRIVATE_KEY|ACCESS_TOKEN|DATABASE_PASSWORD)/.test(name)) kinds.add('sensitive environment variable');
      if (name.startsWith('EXPO_PUBLIC_') && !['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY'].includes(name)) {
        kinds.add('unreviewed public environment variable');
      }
    }
  }

  // Only labels and rule names go into the report. Never include matches or command output.
  for (const kind of kinds) findings.push({ location, kind });
}

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (excluded.has(entry.name)) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(file);
    if (!entry.isFile() || (!hasGit && debugLog.test(entry.name))) continue;
    const location = path.relative(root, file).replaceAll('\\', '/');
    files++;
    try {
      inspect(await readFile(file), location, file);
    } catch {
      findings.push({ location, kind: 'file could not be scanned' });
    }
  }
}

function git(args, encoding) {
  return spawnSync('git', args, { cwd: root, encoding, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } });
}

function gitOutput(args, encoding) {
  const result = git(args, encoding);
  if (result.error || result.status !== 0) throw new Error(`Secret scan failed while running git ${args[0]}.`);
  return result.stdout;
}

const probe = git(['rev-parse', '--is-inside-work-tree'], 'utf8');
const hasGit = probe.status === 0 && probe.stdout.trim() === 'true';
const gitUnavailable = probe.error?.code === 'ENOENT' || /^fatal: not a git repository(?:[ :]|$)/.test(probe.stderr ?? '');
if (!hasGit && !gitUnavailable && probe.status !== 0) throw new Error('Secret scan could not check the Git repository.');
if (!hasGit) excluded.add('dist-android');

await walk(root);

let gitSummary = {};
if (hasGit) {
  const tracked = gitOutput(['ls-files', '-z'], 'utf8').split('\0').filter(Boolean);
  const privateFile = /^(?:\.env(?:\..+|rc)?|\.npmrc|\.netrc|id_rsa|id_ed25519|\.tokens(?:\..*)?|\.(?:expo|vercel)-token.*|tokens?|.*[-_]token|.*\.token(?:\..*)?)$/i;
  const privateExtension = /\.(?:key|pem|ppk|p8|p12|pfx|jks|keystore|mobileprovision)$/i;
  const privateDataFile = /(?:service.account.*\.json|credentials.*\.json|^secrets.*\.json|token.*\.(?:txt|json))$/i;
  for (const location of tracked) {
    const name = path.posix.basename(location);
    if (name !== '.env.example' && (privateFile.test(name) || privateExtension.test(name) || privateDataFile.test(name))) {
      findings.push({ location, kind: 'tracked environment/key file' });
    }
  }

  // Include staged and unreachable objects so local runs retain the full history audit.
  let blobs = 0;
  const objects = gitOutput(['cat-file', '--batch-all-objects', '--batch-check=%(objectname) %(objecttype)'], 'utf8');
  for (const line of objects.trim().split('\n')) {
    const [id, type] = line.trim().split(' ');
    if (type !== 'blob') continue;
    blobs++;
    inspect(gitOutput(['cat-file', 'blob', id]), `git-blob:${id}`);
  }

  const commits = Number(gitOutput(['rev-list', '--all', '--count'], 'utf8').trim());
  const ignore = git(['check-ignore', '.env'], 'utf8');
  if (ignore.error || ![0, 1].includes(ignore.status)) throw new Error('Secret scan could not check whether .env is ignored.');
  const envIgnored = ignore.status === 0;
  if (!envIgnored) findings.push({ location: '.gitignore', kind: '.env is not ignored' });
  gitSummary = { git_blobs_scanned: blobs, reachable_commits: commits, env_ignored: envIgnored };
}

console.log(JSON.stringify({ mode: hasGit ? 'git' : 'filesystem', files_scanned: files, ...gitSummary, findings }, null, 2));
if (findings.length) process.exitCode = 1;
