import { decode } from 'base64-arraybuffer';

export function isPublicSupabaseKey(key:string) {
  if(/^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(key)) return true;
  try {
    const parts=key.split('.');if(parts.length!==3) return false;
    const bytes=new Uint8Array(decode(parts[1].replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(parts[1].length/4)*4,'=')));
    const claims=JSON.parse(Array.from(bytes,(byte)=>String.fromCharCode(byte)).join(''));
    return claims.role==='anon';
  } catch {return false;}
}
