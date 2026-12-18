import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {createHash,timingSafeEqual} from 'node:crypto';
import {mkdirSync,readFileSync,readdirSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import worker from '../dist/server/index.js';

const home=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const pass=process.env.PONTE_LOCAL_PASSWORD || '';
delete process.env.PONTE_LOCAL_PASSWORD;
if(pass.length<12) throw Error('Use o iniciador local e uma senha de pelo menos 12 caracteres.');
const port=Number(process.env.PONTE_LOCAL_PORT||4318);
if(!Number.isInteger(port)||port<1024||port>65535) throw Error('Porta local inválida.');
const host='127.0.0.1:'+port, base='http://'+host;
const data=resolve(process.env.PONTE_LOCAL_DATA||resolve(home,'dados-locais'));
const digest=s=>createHash('sha256').update(s).digest();
const expected=digest('marcelo:'+pass);
mkdirSync(data,{recursive:true,mode:0o700});
const raw=new DatabaseSync(resolve(data,'ponte.sqlite'));
raw.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)');
for(const f of readdirSync(resolve(home,'drizzle')).filter(x=>/^\d+_[\w-]+\.sql$/.test(x)).sort()){
 if(raw.prepare('SELECT 1 FROM local_migrations WHERE name=?').get(f)) continue;
 raw.exec('BEGIN');
 try{raw.exec(readFileSync(resolve(home,'drizzle',f),'utf8'));raw.prepare('INSERT INTO local_migrations VALUES (?)').run(f);raw.exec('COMMIT')}
 catch(e){raw.exec('ROLLBACK');throw e}
}
const DB={prepare(sql){const stmt=raw.prepare(sql);const wrap=a=>({bind:(...b)=>wrap(b),first:async()=>stmt.get(...a),all:async()=>({results:stmt.all(...a)}),run:async()=>({meta:{changes:Number(stmt.run(...a).changes)}})});return wrap([])},async batch(items){raw.exec('BEGIN IMMEDIATE');try{const out=[];for(const x of items)out.push(await x.run());raw.exec('COMMIT');return out}catch(e){raw.exec('ROLLBACK');throw e}}};
function send(res,status,msg,headers={}){res.writeHead(status,{'Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8','X-Content-Type-Options':'nosniff',...headers});res.end(msg)}
createServer(async (req,res)=>{
 try{
  const origin=req.headers.origin, site=req.headers['sec-fetch-site'];
  if(req.headers.host!==host || (origin&&origin!==base) || (site&&!['none','same-origin'].includes(site))) return send(res,403,'Use a Ponte apenas pelo endereço local.');
  if(!['GET','POST','PATCH','DELETE'].includes(req.method))return send(res,405,'Método indisponível.');
  if(req.method!=='GET'&&origin!==base)return send(res,403,'Origem local obrigatória para alterações.');
  const auth=req.headers.authorization||'';
  if(!auth.startsWith('Basic ')||!timingSafeEqual(digest(Buffer.from(auth.slice(6),'base64')),expected))
   return send(res,401,'Informe o usuário marcelo e a senha local definida no iniciador.',{'WWW-Authenticate':'Basic realm="Ponte 3 Contas Local", charset="UTF-8"'});
  if(!req.url.startsWith('/')||req.url.startsWith('//'))return send(res,400,'Endereço inválido.');
  const headers=new Headers(req.headers);headers.delete('authorization');headers.delete('oai-authenticated-user-id');headers.delete('oai-authenticated-user-email');
  headers.set('oai-authenticated-user-id','PONTE-LOCAL');
  headers.set('oai-authenticated-user-email','marcelinhomarkss@gmail.com');
  const chunks=[];let size=0;
  for await(const c of req){size+=c.length;if(size>65536)return send(res,413,'O repasse é grande demais.');chunks.push(c)}
  const w=await worker.fetch(new Request(new URL(req.url,base),{method:req.method,headers,body:['GET','HEAD'].includes(req.method)?undefined:Buffer.concat(chunks)}),{DB});
  const responseHeaders=new Headers(w.headers);
  responseHeaders.set('Content-Security-Policy',(responseHeaders.get('Content-Security-Policy')||"default-src 'none'").replace(/frame-ancestors [^;]+/,"frame-ancestors 'none'"));
  res.writeHead(w.status,Object.fromEntries(responseHeaders));res.end(Buffer.from(await w.arrayBuffer()));
 }catch{send(res,500,'Falha local. Nenhum envio à Ponte online foi executado.')}
}).listen(port,'127.0.0.1',()=>console.log('Ponte 3 Contas local: '+base+' (usuário marcelo)'));
