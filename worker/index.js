const TEAMS=['NYX','HYPERION','MEFESTO'];
const STAGES=['enviado','recebido','em tratamento','bloqueado','devolvido','encerrado'];
const KINDS=['Auditoria G4','Correção','Dependência','Evidência','Ressalva','Decisão','Outro'];
const heads={'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:heads});
const fail=(status,error)=>json({error},status);
const hex=b=>Array.from(b,n=>n.toString(16).padStart(2,'0')).join('');
const hash=async s=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))));
const clean=(x,n)=>typeof x==='string'?x.trim().slice(0,n):'';
const timestamp=()=>new Date().toISOString();
const validLink=s=>{if(!s)return true;try{return new URL(s).protocol==='https:'}catch{return false}};
const brtDateFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
function dateBounds(now=new Date()){
 const parts=Object.fromEntries(brtDateFormatter.formatToParts(now).map(({type,value})=>[type,value]));
 const today=`${parts.year}-${parts.month}-${parts.day}`;
 const upper=new Date(Date.parse(today+'T00:00:00Z')+3*86400000).toISOString().slice(0,10);
 return {today,upper};
}
function normalizeDue(value){
 if(value===undefined||value===null||value==='')return null;
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000-'))return undefined;
 const time=Date.parse(value+'T00:00:00Z');
 return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value?value:undefined;
}
const scope=(user,prefix='')=>user==='ADMIN'?{condition:'1=1',args:[]}:{condition:`(${prefix}origin=? OR ${prefix}destination=?)`,args:[user,user]};
const isOpen="status<>'encerrado'";
const isNotStarted="status IN ('enviado','recebido')";
function alertFilter(alert,today,upper){
 return {
  blocked:{condition:"status='bloqueado'",args:[]},
  overdue:{condition:isOpen+' AND due<?',args:[today]},
  dueSoon:{condition:isOpen+' AND due BETWEEN ? AND ?',args:[today,upper]},
  notStarted:{condition:isNotStarted,args:[]},
  open:{condition:isOpen,args:[]},
  today:{condition:isOpen+' AND due=?',args:[today]},
  upcoming:{condition:isOpen+' AND due>? AND due<=?',args:[today,upper]},
  later:{condition:isOpen+' AND due>?',args:[upper]},
  noDue:{condition:isOpen+' AND due IS NULL',args:[]},
 }[alert];
}
async function overview(db,user){
 const {today,upper}=dateBounds(),{condition,args}=scope(user);
 const result=await db.prepare(`SELECT count(*) total,
  count(CASE WHEN ${isOpen} THEN 1 END) AS open,
  count(CASE WHEN status='bloqueado' THEN 1 END) AS blocked,
  count(CASE WHEN ${isOpen} AND due<? THEN 1 END) AS overdue,
  count(CASE WHEN ${isOpen} AND due BETWEEN ? AND ? THEN 1 END) AS dueSoon,
  count(CASE WHEN ${isNotStarted} THEN 1 END) AS notStarted,
  count(CASE WHEN ${isOpen} AND due IS NULL THEN 1 END) AS noDue,
  count(CASE WHEN ${isOpen} AND due=? THEN 1 END) AS dueToday,
  count(CASE WHEN ${isOpen} AND due>? THEN 1 END) AS dueLater,
  count(CASE WHEN ${isOpen} AND (origin=? OR destination=?) THEN 1 END) AS nyx,
  count(CASE WHEN ${isOpen} AND (origin=? OR destination=?) THEN 1 END) AS hyperion,
  count(CASE WHEN ${isOpen} AND (origin=? OR destination=?) THEN 1 END) AS mefesto
  FROM cards WHERE ${condition}`)
 .bind(today,today,upper,today,upper,...TEAMS.flatMap(team=>[team,team]),...args).first();
 const {total,open,blocked,overdue,dueSoon,notStarted,noDue,dueToday,dueLater}=result;
 return {total,open,blocked,overdue,dueSoon,notStarted,noDue,
  dueBuckets:[
   {label:'Sem prazo',total:noDue},{label:'Vencidas',total:overdue},{label:'Hoje',total:dueToday},
   {label:'Próximos 3 dias',total:dueSoon-dueToday},{label:'Depois',total:dueLater}],
  teams:TEAMS.map(team=>({team,open:result[team.toLowerCase()]}))};
}
const roundHours=value=>Number.isFinite(value)?Math.round(value*10)/10:null;
function recommendedAction(card,user,today){
 const responsible=card.status==='devolvido'?card.origin:card.destination;
 const other=user!=='ADMIN'&&user!==responsible;
 if(card.status==='bloqueado')return other?'Conferir o impedimento com a conta de destino.':'Conferir o impedimento e registrar o próximo responsável.';
 if(card.status==='devolvido')return other?'Aguardar a conferência da origem.':'Conferir a devolutiva e encerrar ou devolver para ajuste.';
 if(card.status==='enviado')return other?'Acompanhar o recebimento pelo destino.':'Conferir e registrar o recebimento.';
 if(!card.assignee)return other?'Acompanhar a atribuição pelo destino.':'Identificar o responsável antes de iniciar.';
 if(card.due&&card.due<today)return other?'Solicitar atualização do prazo pelo repasse.':'Revisar o prazo e registrar a próxima ação.';
 if(card.status==='recebido')return other?'Acompanhar a confirmação de início.':'Confirmar o início quando o trabalho efetivamente começar.';
 return other?'Acompanhar o retorno pelo mesmo ID.':'Revisar o andamento e registrar a devolução quando pronta.';
}
async function insights(db,user,now=new Date()){
 const asOf=now.toISOString(),{today,upper}=dateBounds(now),{condition,args}=scope(user,'c.');
 const firstDay=Date.parse(today+'T00:00:00Z')-6*86400000;
 const days=Array.from({length:7},(_,index)=>new Date(firstDay+index*86400000).toISOString().slice(0,10));
 // BRT in this operational window is UTC−03:00. Search via UTC bounds so older events need not be scanned.
 const since=new Date(firstDay+3*3600000).toISOString();
 const creationJoin="LEFT JOIN timeline opened ON opened.card=c.id AND opened.version=1 AND opened.type='enviado'";
 const age="CASE WHEN julianday(opened.created)<=julianday(?) THEN (julianday(?) - julianday(opened.created))*24 END";
 const [summary,laneRows,routeRows,priorityRows,volume,last]=await Promise.all([
  db.prepare(`WITH open_cards AS (
     SELECT c.priority,c.status,c.assignee,${age} AS hours FROM cards c ${creationJoin}
     WHERE ${condition} AND c.status<>'encerrado'
    )
    SELECT count(*) AS totalOpen,
     count(CASE WHEN priority IN ('P0','P1') THEN 1 END) AS criticalOpen,
     count(CASE WHEN trim(assignee)='' THEN 1 END) AS unassigned,
     count(CASE WHEN status='devolvido' THEN 1 END) AS readyToClose,
     avg(hours) AS averageAgeHours,max(hours) AS oldestAgeHours,count(hours) AS ageSample
    FROM open_cards`).bind(asOf,asOf,...args).first(),
  db.prepare(`SELECT c.status AS stage,count(*) AS count FROM cards c WHERE ${condition} GROUP BY c.status`).bind(...args).all(),
  db.prepare(`SELECT c.origin,c.destination,count(*) AS open,
     count(CASE WHEN c.status='bloqueado' THEN 1 END) AS blocked
    FROM cards c WHERE ${condition} AND c.status<>'encerrado'
    GROUP BY c.origin,c.destination`).bind(...args).all(),
  db.prepare(`SELECT c.id,c.title,c.reference,c.origin,c.destination,c.status,c.priority,c.assignee,c.due,c.changed,
      ${age} AS ageHours,
      CASE WHEN c.status='bloqueado' THEN 0 WHEN c.priority='P0' THEN 1 WHEN c.priority='P1' THEN 2
       WHEN c.due<? THEN 3 WHEN c.due BETWEEN ? AND ? THEN 4 WHEN trim(c.assignee)='' THEN 5 ELSE 6 END AS rank
    FROM cards c ${creationJoin}
    WHERE ${condition} AND c.status<>'encerrado'
     AND (c.status IN ('bloqueado','devolvido') OR c.priority IN ('P0','P1')
      OR c.due<=? OR trim(c.assignee)='')
    ORDER BY rank,c.priority,c.due IS NULL,c.due,opened.created IS NULL,opened.created,c.changed,c.id LIMIT 8`)
   .bind(asOf,asOf,today,today,upper,...args,upper).all(),
  db.prepare(`SELECT date(t.created,'-3 hours') AS date,
      count(CASE WHEN t.type='enviado' AND t.version=1 THEN 1 END) AS opened,
      count(CASE WHEN t.type='encerrado' THEN 1 END) AS closed
     FROM timeline t JOIN cards c ON c.id=t.card WHERE ${condition}
      AND t.created BETWEEN ? AND ?
      AND ((t.type='enviado' AND t.version=1) OR t.type='encerrado')
     GROUP BY date(t.created,'-3 hours')`).bind(...args,since,asOf).all(),
  db.prepare(`SELECT max(t.created) AS lastActivity FROM timeline t JOIN cards c ON c.id=t.card
      WHERE ${condition} AND t.created<=?`).bind(...args,asOf).first()
 ]);
 const byLane=new Map(laneRows.results.map(row=>[row.stage,row.count]));
 const byRoute=new Map(routeRows.results.map(row=>[`${row.origin}/${row.destination}`,row]));
 const byDay=new Map(volume.results.map(row=>[row.date,row]));
 return {
  asOf,
  ...summary,
  averageAgeHours:roundHours(summary.averageAgeHours),
  oldestAgeHours:roundHours(summary.oldestAgeHours),
  urgent:priorityRows.results.map(({rank,ageHours,...card})=>({...card,ageHours:roundHours(ageHours),nextAction:recommendedAction(card,user,today)})),
  lanes:STAGES.map(stage=>({stage,count:byLane.get(stage)??0})),
  routes:TEAMS.flatMap(origin=>TEAMS
   .filter(destination=>destination!==origin&&(user==='ADMIN'||[origin,destination].includes(user)))
   .map(destination=>byRoute.get(`${origin}/${destination}`)??{origin,destination,open:0,blocked:0})),
  throughput:days.map(date=>byDay.get(date)??{date,opened:0,closed:0}),
  lastActivity:last.lastActivity??null
 };
}
const PRIVILEGED_OWNER='marcelinhomarkss@gmail.com';
async function role(r,db) {
 const t=r.headers.get('X-Ponte-Key')||'';
 if(t) {
  if(!/^p3_[a-f0-9]{64}$/.test(t)) return null;
  return (await db.prepare('SELECT role FROM account_keys WHERE digest=? AND expires>?').bind(await hash(t),Date.now()).first())?.role??null;
 }
 return r.headers.get('oai-authenticated-user-id') && r.headers.get('oai-authenticated-user-email')?.toLowerCase()===PRIVILEGED_OWNER?'ADMIN':null;
}
const visible=(user,c)=>user==='ADMIN'||c.origin===user||c.destination===user;
function transition(user,c,next){
 if(user===c.destination) return {enviado:['recebido'],recebido:['em tratamento','bloqueado','devolvido'],'em tratamento':['bloqueado','devolvido'],bloqueado:['em tratamento','devolvido']}[c.status]?.includes(next)??false;
 if(user===c.origin) return c.status==='devolvido'&&['encerrado','enviado'].includes(next);
 return false;
}
async function api(req,env,url){
 const db=env.DB, path=url.pathname, method=req.method;
 if(!db)return fail(503,'Banco indisponível.');
 if(method!=='GET'&&req.headers.has('origin')&&req.headers.get('origin')!==url.origin)return fail(403,'Origem não permitida.');
 const user=await role(req,db);
 if(!user)return fail(401,'Use um acesso autorizado da Ponte.');
 if(path==='/api/session'&&method==='GET')return json({role:user});
 if(path==='/api/overview'&&method==='GET')return json(await overview(db,user));
 if(path==='/api/insights'&&method==='GET')return json(await insights(db,user));
 if(path==='/api/notifications'&&method==='GET'){
  const scoped=user==='ADMIN'?{condition:'1=1',args:[]}:{condition:'(c.origin=? OR c.destination=?) AND t.actor<>?',args:[user,user,user]};
  const events=(await db.prepare(`SELECT t.id,t.card,c.title,t.type,t.actor,t.created
   FROM timeline t JOIN cards c ON c.id=t.card
   WHERE ${scoped.condition} ORDER BY t.created DESC,t.version DESC,t.id DESC LIMIT 50`).bind(...scoped.args).all()).results;
  return json({events});
 }
 if(path==='/api/keys'&&user==='ADMIN'&&method==='GET')return json({keys:(await db.prepare('SELECT role,expires FROM account_keys ORDER BY role').all()).results});
 let body={};
 if(method==='POST'){
  if(!req.headers.get('content-type')?.startsWith('application/json')) return fail(415,'Envie JSON.');
  if(Number(req.headers.get('content-length'))>14000)return fail(413,'Conteúdo muito extenso.');
  const txt=await req.text(); if(txt.length>14000)return fail(413,'Conteúdo muito extenso.');
  try{body=JSON.parse(txt);if(!body||typeof body!=='object'||Array.isArray(body))throw 0;}catch{return fail(400,'JSON inválido.');}
 }
 if(path==='/api/keys'&&method==='POST'){
  if(user!=='ADMIN')return fail(403,'Só Marcelo administra acessos.');
  if(!TEAMS.includes(body.role))return fail(400,'Conta inválida.');
  if(body.revoke){await db.prepare('DELETE FROM account_keys WHERE role=?').bind(body.role).run();return json({revoked:true});}
  const key='p3_'+hex(crypto.getRandomValues(new Uint8Array(32)));
  const expires=Date.now()+Math.min(168,Math.max(1,Number(body.hours)||24))*3600000;
  await db.prepare('INSERT INTO account_keys VALUES(?,?,?) ON CONFLICT(role) DO UPDATE SET digest=excluded.digest,expires=excluded.expires').bind(body.role,await hash(key),expires).run();
  return json({key,expires});
 }
 if(path==='/api/cards'&&method==='GET'){
  const visibility=scope(user);
  let q='SELECT * FROM cards WHERE '+visibility.condition;
  const b=[...visibility.args];
  const view=url.searchParams.get('view');
  if(user!=='ADMIN'&&['in','out'].includes(view)){q+=' AND '+(view==='in'?'destination':'origin')+'=?';b.push(user);}
  const origin=url.searchParams.get('origin'), destination=url.searchParams.get('destination');
  if(TEAMS.includes(origin)){q+=' AND origin=?';b.push(origin);}
  if(TEAMS.includes(destination)){q+=' AND destination=?';b.push(destination);}
  const account=url.searchParams.get('account');
  if(TEAMS.includes(account)){q+=' AND (origin=? OR destination=?)';b.push(account,account);}
  const alert=url.searchParams.get('alert');
  if(['blocked','overdue','dueSoon','notStarted','noDue','open','today','upcoming','later'].includes(alert)){
   const {today,upper}=dateBounds(), filter=alertFilter(alert,today,upper);
   q+=' AND ('+filter.condition+')';b.push(...filter.args);
  }
  const stages=url.searchParams.get('stage');if(STAGES.includes(stages)){q+=' AND status=?';b.push(stages);}
  const term=clean(url.searchParams.get('q'),120);if(term){q+=' AND instr(lower(id||reference||title||assignee),lower(?))>0';b.push(term);}
  const page=Math.min(1000,Math.max(1,Number(url.searchParams.get('page'))||1))|0;
  q+=' ORDER BY changed DESC, id DESC LIMIT 51 OFFSET ?';b.push((page-1)*50);
  const rows=(await db.prepare(q).bind(...b).all()).results;
  const stats=await db.prepare('SELECT status,count(*) AS total FROM cards WHERE '+visibility.condition+' GROUP BY status').bind(...visibility.args).all();
  return json({cards:rows.slice(0,50),hasMore:rows.length>50,stats:stats.results});
 }
 if(path==='/api/cards'&&method==='POST'){
  if(!TEAMS.includes(user))return fail(403,'Registre o repasse usando o acesso específico de origem.');
  const {destination,kind,priority}=body, reference=clean(body.reference,96),title=clean(body.title,140), action=clean(body.action,2000),evidence=clean(body.evidence,700);
  if(!TEAMS.includes(destination)||destination===user||!KINDS.includes(kind)||!['P0','P1','P2','P3','P4'].includes(priority)||!reference||!title||!action||!validLink(evidence))return fail(400,'Preencha destino distinto, ID de origem, título, tipo, prioridade e ação. Evidência deve ser HTTPS.');
  const due=normalizeDue(body.due);
  if(due===undefined)return fail(400,'Informe um prazo válido no formato AAAA-MM-DD.');
  const id='REP-'+crypto.randomUUID(), key=crypto.randomUUID(), now=timestamp();
  await db.batch([db.prepare('INSERT INTO cards(id,origin,destination,reference,title,kind,priority,action,evidence,changed,event_key,due) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(origin,reference) DO NOTHING').bind(id,user,destination,reference,title,kind,priority,action,evidence,now,key,due),db.prepare("INSERT INTO timeline SELECT ?,id,origin,'enviado',?,changed,version FROM cards WHERE id=? AND event_key=?").bind(key,action,id,key)]);
  const row=await db.prepare('SELECT id,destination,title,kind,priority,action,evidence,due FROM cards WHERE origin=? AND reference=?').bind(user,reference).first();
  if(row.id!==id&&['destination','title','kind','priority','action','evidence','due'].some(k=>row[k]!==({destination,title,kind,priority,action,evidence,due})[k]))return fail(409,'Esse ID de origem já existe com dados diferentes. Consulte o repasse já criado.');
  return json({id:row.id,reused:row.id!==id,due:row.due},row.id===id?201:200);
 }
 const m=path.match(/^\/api\/cards\/(REP-[a-f0-9-]{36})$/);
 if(!m)return fail(404,'Rota não encontrada.');
 const card=await db.prepare('SELECT * FROM cards WHERE id=?').bind(m[1]).first();
 if(!card||!visible(user,card))return fail(404,'Repasse não encontrado.');
 if(method==='GET')return json({card,events:(await db.prepare('SELECT actor,type,detail,created,version FROM timeline WHERE card=? ORDER BY version DESC LIMIT 100').bind(card.id).all()).results});
 if(method!=='POST')return fail(405,'Método indisponível.');
 const next=body.status,note=clean(body.note,2000),assignee=clean(body.assignee,100);
 if(!transition(user,card,next))return fail(403,'Mudança não autorizada para esta conta ou etapa.');
 if(body.version!==card.version)return fail(409,'O repasse mudou. Reabra antes de reenviar.');
 if(!note)return fail(400,'Informe a devolutiva, o motivo ou a próxima ação.');
 if(next==='em tratamento'&&!assignee&&!card.assignee)return fail(400,'Indique o squad ou responsável.');
 const key=crypto.randomUUID(),now=timestamp();
 const results=await db.batch([db.prepare('UPDATE cards SET status=?,assignee=?,version=version+1,changed=?,event_key=? WHERE id=? AND version=?').bind(next,next==='enviado'?'':user===card.destination?(assignee||card.assignee):card.assignee,now,key,card.id,card.version),db.prepare('INSERT INTO timeline SELECT ?,id,?,?,?,?,version FROM cards WHERE id=? AND event_key=?').bind(key,user,next,note,now,card.id,key)]);
 if(!results[0].meta.changes)return fail(409,'O repasse mudou. Reabra antes de reenviar.');
 return json({ok:true});
}
export default {async fetch(req,env){
 const url=new URL(req.url);
 if(url.pathname==='/api'||url.pathname.startsWith('/api/')){try{return await api(req,env,url)}catch{return fail(500,'Não foi possível concluir. Consulte o histórico antes de tentar novamente.');}}
 if(url.pathname==='/'&&req.method==='GET'){
  const nonce=crypto.randomUUID().replaceAll('-','');
  return new Response(HTML.replaceAll('__NONCE__',nonce),{headers:{...heads,'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; img-src data:; font-src data:; base-uri 'none'; frame-ancestors 'self' https://chatgpt.com; form-action 'self'"}});
 }
 return fail(404,'Página não encontrada.');
}};
export {transition,visible,dateBounds,normalizeDue};
