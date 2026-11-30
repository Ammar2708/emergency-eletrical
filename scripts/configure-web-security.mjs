import { readFile,writeFile } from 'node:fs/promises';
try {process.loadEnvFile('.env');} catch(error) {if(error.code!=='ENOENT') throw error;}
const url=new URL(process.env.EXPO_PUBLIC_SUPABASE_URL ?? '');
if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/') throw new Error('A secure Supabase project origin is required for the web build.');
const key=process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
let publicKey=/^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(key);
try {publicKey ||= JSON.parse(Buffer.from(key.split('.')[1] ?? '','base64url').toString('utf8')).role==='anon';} catch {/* Reject unknown keys below. */}
if(!publicKey) throw new Error('The web build accepts only a Supabase publishable/anon key.');
for(const name of Object.keys(process.env)) if(name.startsWith('EXPO_PUBLIC_')&&!['EXPO_PUBLIC_SUPABASE_URL','EXPO_PUBLIC_SUPABASE_ANON_KEY'].includes(name)) throw new Error(`Unreviewed public environment variable: ${name}`);
const websocket=`wss://${url.host}`;
const csp=["default-src 'self'","script-src 'self'","style-src 'self' 'unsafe-inline'",`connect-src 'self' ${url.origin} ${websocket}`,`img-src 'self' data: blob: ${url.origin} https://tile.openstreetmap.org`,"font-src 'self'","object-src 'none'","base-uri 'none'","frame-ancestors 'none'","frame-src 'none'","worker-src 'none'","form-action 'none'","upgrade-insecure-requests"].join('; ');
const config=JSON.parse(await readFile('vercel.json','utf8'));
const expectedHeaders=[{source:'/(.*)',headers:[
  {key:'Content-Security-Policy',value:csp},{key:'X-Frame-Options',value:'DENY'},
  {key:'Referrer-Policy',value:'no-referrer'},{key:'X-Content-Type-Options',value:'nosniff'},
  {key:'Permissions-Policy',value:'camera=(self), geolocation=(self), microphone=()'},
  {key:'Cross-Origin-Opener-Policy',value:'same-origin'},
  {key:'Strict-Transport-Security',value:'max-age=31536000'},
]}];
if(process.argv.includes('--check')) {
  // Vercel reads vercel.json before running buildCommand. Never silently change
  // headers during a hosted build; require the committed config to match.
  if(JSON.stringify(config.headers)!==JSON.stringify(expectedHeaders)) throw new Error('Vercel headers do not match the public Supabase origin. Run npm run security:configure before deployment and include vercel.json in the release.');
  console.log('Vercel security headers match the public Supabase origin.');
  process.exit(0);
}
config.headers=expectedHeaders;
await writeFile('vercel.json',JSON.stringify(config,null,2)+'\n');
console.log('Vercel security headers configured for the public Supabase origin.');
