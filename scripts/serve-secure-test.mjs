// Serves the exported app with the actual Vercel headers for browser security tests.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';

const root=resolve('dist');
const config=JSON.parse(await readFile('vercel.json','utf8'));
const headers=Object.fromEntries(config.headers[0].headers.map(({key,value})=>[key,value]));
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2'};
createServer(async(req,res)=>{
  try {
    const path=resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname));
    if(path!==root&&!path.startsWith(root+sep)) {res.writeHead(403,headers).end();return;}
    let file=path;
    try {if(!(await stat(file)).isFile()) file=resolve(root,'index.html');} catch {file=resolve(root,'index.html');}
    res.writeHead(200,{...headers,'Content-Type':mime[extname(file)]??'application/octet-stream','Cache-Control':'no-store'});
    res.end(await readFile(file));
  } catch {res.writeHead(500,headers).end();}
}).listen(8088,'127.0.0.1',()=>console.log('Production security test server ready.'));
