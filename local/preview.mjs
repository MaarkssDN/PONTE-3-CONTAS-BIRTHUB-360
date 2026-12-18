import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, readdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import worker from '../dist/server/index.js';

const adminEmail = process.env.ADMIN_EMAIL || 'marcelinhomarkss@gmail.com';
const raw = new DatabaseSync(':memory:');
for (const f of readdirSync('drizzle').filter(x => x.endsWith('.sql')).sort()) {
  raw.exec(readFileSync('drizzle/' + f, 'utf8'));
}

const D = {
  prepare(sql) {
    const wrap = a => ({
      bind: (...b) => wrap(b),
      first: async () => raw.prepare(sql).get(...a),
      all: async () => ({results: raw.prepare(sql).all(...a)}),
      run: async () => ({meta: {changes: Number(raw.prepare(sql).run(...a).changes)}}),
    });
    return wrap([]);
  },
  async batch(items) {
    raw.exec('BEGIN');
    try {
      const out = [];
      for (const x of items) out.push(await x.run());
      raw.exec('COMMIT');
      return out;
    } catch (e) {
      raw.exec('ROLLBACK');
      throw e;
    }
  },
};

const owner = {'oai-authenticated-user-id': 'QA-FIXTURE', 'oai-authenticated-user-email': adminEmail};
const day = offset => new Date(Date.now() + offset * 86400000 - 3 * 3600000).toISOString().slice(0, 10);
const data = [
  ['NYX', 'HYPERION', 'Validar inventário de integrações', 'enviado', day(0), 'P1', 'Dependência', ''],
  ['HYPERION', 'NYX', 'Fila B · evidências do módulo de tarefas', 'bloqueado', day(-2), 'P0', 'Ressalva', 'Silas'],
  ['MEFESTO', 'NYX', 'Isole a revisão do novo candidato', 'em tratamento', day(2), 'P1', 'Auditoria G4', 'Ória'],
  ['MEFESTO', 'HYPERION', 'Organizar devolução de evidências', 'recebido', null, 'P2', 'Evidência', 'Astra'],
  ['NYX', 'MEFESTO', 'Confirmar titularidade do candidato', 'devolvido', day(8), 'P2', 'Decisão', 'M01'],
  ['NYX', 'HYPERION', 'Encerrar conferência de checklist', 'encerrado', day(1), 'P3', 'Outro', 'Astra'],
  ['HYPERION', 'MEFESTO', 'Encaminhar confirmação do recorte de testes', 'enviado', day(3), 'P2', 'Evidência', ''],
  ['MEFESTO', 'NYX', 'Preparar evidência do fluxo de retorno', 'em tratamento', null, 'P2', 'Auditoria G4', 'Ória'],
];

for (let i = 0; i < data.length; i++) {
  const [origin, destination, title, status, due, priority, kind, assignee] = data[i];
  const id = 'REP-' + randomUUID();
  const event = randomUUID();
  const now = new Date().toISOString();
  raw
    .prepare(
      'INSERT INTO cards(id,origin,destination,reference,title,kind,priority,action,evidence,evidences,assignee,status,changed,event_key,due) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
    )
    .run(
      id,
      origin,
      destination,
      'DEMO-' + (101 + i),
      title,
      kind,
      priority,
      'Exemplo sintético de operação para conferir navegação e estados.',
      '',
      '[]',
      assignee,
      status,
      now,
      event,
      due
    );
  raw
    .prepare('INSERT INTO timeline(id,card,actor,type,detail,created,version) VALUES(?,?,?,?,?,?,?)')
    .run(event, id, origin, status, 'Evento de demonstração.', now, 1);
}

const port = Number(process.argv.includes('--port') ? process.argv[process.argv.indexOf('--port') + 1] : process.env.PORT || 5173);
createServer(async (req, res) => {
  try {
    const ch = [];
    for await (const c of req) ch.push(c);
    const url = new URL(req.url, 'http://' + req.headers.host);
    if (url.pathname === '/tela-estreita') {
      res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
      res.end(
        '<!doctype html><meta charset=utf-8><title>Prévia de tela estreita</title><iframe title="Ponte em 390 px" src="/" width="390" height="900"></iframe><iframe title="Ponte em 320 px" src="/" width="320" height="900"></iframe>'
      );
      return;
    }
    const headers = new Headers(req.headers);
    for (const [k, v] of Object.entries(owner)) headers.set(k, v);
    const r = await worker.fetch(
      new Request(url, {headers, method: req.method, body: ch.length ? Buffer.concat(ch) : undefined}),
      {DB: D, ADMIN_EMAIL: adminEmail, FRAME_ANCESTORS: "'self'"}
    );
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    console.error(e.message);
    res.writeHead(500);
    res.end('Prévia indisponível.');
  }
}).listen(port, '127.0.0.1', () => console.log('Prévia local com dados sintéticos na porta ' + port));
