import { readdir, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { artifactScanText } from './hermes-scan-text.mjs';

// Never print matching values. This also scans ignored .env/build files and every
// local Git blob (including unreachable objects), not just the current branch.
const root=process.cwd();
const excluded=new Set(['.git','node_modules','.expo','.deno-cache','.npm-cache','playwright-report','test-results']);
const findings=[];
let files=0;
function inspect(bytes,label,artifactFile) {
  let text;
  try { text=artifactFile ? artifactScanText(bytes,artifactFile):bytes.toString('utf8'); } catch {
    findings.push({location:label,kind:'native bytecode could not be inspected'});return;
  }
  const kinds=new Set();
  if(/sb_secret_[A-Za-z0-9_-]{20,}/.test(text)) kinds.add('Supabase secret key');
  if(/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/.test(text)) kinds.add('private key');
  if(/(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk_live_[A-Za-z0-9]{16,}|npm_[A-Za-z0-9]{30,}|sbp_[a-f0-9]{40}|AKIA[A-Z0-9]{16})/.test(text)) kinds.add('provider credential');
  if(/(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^/\s:"']+:[^@\s"']+@/.test(text)) kinds.add('database connection password');
  for(const match of text.matchAll(/eyJ[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]{10,}/g)) {
    try {const claims=JSON.parse(Buffer.from(match[1],'base64url').toString('utf8'));if(claims.role && claims.role!=='anon') kinds.add('non-public Supabase JWT');} catch {/* Not a JWT. */}
  }
  if(/(?:^|\/)\.env(?:\.|$)/.test(label)&&!label.endsWith('.example')) {
    for(const line of text.split(/\r?\n/)) {
      const entry=/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*["']?([^"'#\r\n]*)/.exec(line);
      if(!entry||!entry[2].trim()) continue;
      if(/(?:SERVICE_ROLE|SECRET|PRIVATE_KEY|ORS_API_KEY|ACCESS_TOKEN|DATABASE_PASSWORD)/.test(entry[1])) kinds.add(`sensitive env variable: ${entry[1]}`);
      if(entry[1].startsWith('EXPO_PUBLIC_')&&!['EXPO_PUBLIC_SUPABASE_URL','EXPO_PUBLIC_SUPABASE_ANON_KEY'].includes(entry[1])) kinds.add(`unreviewed public env variable: ${entry[1]}`);
    }
  }
  for(const kind of kinds) findings.push({location:label,kind});
}
async function walk(directory) {
  for(const entry of await readdir(directory,{withFileTypes:true})) {
    if(entry.isSymbolicLink()) continue;
    const file=path.join(directory,entry.name);
    if(entry.isDirectory()) {if(!excluded.has(entry.name)) await walk(file);}
    else if(entry.isFile()) {files++;inspect(await readFile(file),path.relative(root,file).replaceAll('\\','/'),file);}
  }
}
await walk(root);
const git=(args,options={})=>execFileSync('git',args,{cwd:root,maxBuffer:64*1024*1024,...options});
const tracked=git(['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
const keyFile=/(?:^|\/)(?:\.env(?:\..+)?|id_rsa|id_ed25519|.*\.(?:key|pem|p8|p12|pfx|jks|keystore|mobileprovision)|.*service.account.*\.json|.*credentials.*\.json)$/i;
for(const file of tracked) if(keyFile.test(file)&&!file.endsWith('.env.example')) findings.push({location:file,kind:'tracked environment/key file'});
let blobs=0;
const objects=git(['cat-file','--batch-all-objects','--batch-check=%(objectname) %(objecttype)'],{encoding:'utf8'}).trim().split('\n');
for(const line of objects) {
  const [id,type]=line.trim().split(' ');if(type!=='blob') continue;
  blobs++;inspect(git(['cat-file','blob',id]),`git-blob:${id}`);
}
const commits=git(['rev-list','--all','--count'],{encoding:'utf8'}).trim();
const envIgnored=execFileSync('git',['check-ignore','.env'],{cwd:root,encoding:'utf8'}).trim()==='.env';
if(!envIgnored) findings.push({location:'.gitignore',kind:'.env is not ignored'});
console.log(JSON.stringify({files_scanned:files,git_blobs_scanned:blobs,reachable_commits:Number(commits),env_ignored:envIgnored,findings},null,2));
if(findings.length) process.exitCode=1;
