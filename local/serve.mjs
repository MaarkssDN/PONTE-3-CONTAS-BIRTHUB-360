import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {createHash, randomUUID, timingSafeEqual} from 'node:crypto';
import {mkdirSync, readFileSync, readdirSync, unlinkSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import worker from '../dist/server/index.js';

const home = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pass = process.env.PONTE_LOCAL_PASSWORD || '';
delete process.env.PONTE_LOCAL_PASSWORD;
if (pass.length < 12) throw Error('Use o iniciador local e uma senha de pelo menos 12 caracteres.');

const localUser = (process.env.PONTE_LOCAL_USER || 'marcelo').trim() || 'marcelo';
const adminEmail = (process.env.PONTE_LOCAL_ADMIN_EMAIL || process.env.ADMIN_EMAIL || 'marcelinhomarkss@gmail.com').trim();
const port = Number(process.env.PONTE_LOCAL_PORT || 4318);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Porta local inválida.');

const host = '127.0.0.1:' + port;
const base = 'http://' + host;
const data = resolve(process.env.PONTE_LOCAL_DATA || resolve(home, 'dados-locais'));
const digest = s => createHash('sha256').update(s).digest();
const expected = digest(localUser + ':' + pass);

mkdirSync(data, {recursive: true, mode: 0o700});
const raw = new DatabaseSync(resolve(data, 'ponte.sqlite'));
raw.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)');

for (const f of readdirSync(resolve(home, 'drizzle')).filter(x => /^\d+_[\w-]+\.sql$/.test(x)).sort()) {
  if (raw.prepare('SELECT 1 FROM local_migrations WHERE name=?').get(f)) continue;
  raw.exec('BEGIN');
  try {
    raw.exec(readFileSync(resolve(home, 'drizzle', f), 'utf8'));
    raw.prepare('INSERT INTO local_migrations VALUES (?)').run(f);
    raw.exec('COMMIT');
  } catch (e) {
    raw.exec('ROLLBACK');
    throw e;
  }
}

const DB = {
  prepare(sql) {
    const stmt = raw.prepare(sql);
    const wrap = a => ({
      bind: (...b) => wrap(b),
      first: async () => stmt.get(...a),
      all: async () => ({results: stmt.all(...a)}),
      run: async () => ({meta: {changes: Number(stmt.run(...a).changes)}}),
    });
    return wrap([]);
  },
  async batch(items) {
    raw.exec('BEGIN IMMEDIATE');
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

const sseClients = new Set();
function broadcastChange(path) {
  const payload = `event: update\ndata: ${JSON.stringify({path, at: new Date().toISOString()})}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

let failedAuthCount = 0;
let lockedUntil = 0;

function send(res, status, msg, headers = {}) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(msg);
}

const server = createServer(async (req, res) => {
  try {
    const origin = req.headers.origin;
    const site = req.headers['sec-fetch-site'];
    if (req.headers.host !== host || (origin && origin !== base) || (site && !['none', 'same-origin'].includes(site))) {
      return send(res, 403, 'Use a Ponte apenas pelo endereço local.');
    }
    if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) return send(res, 405, 'Método indisponível.');
    if (req.method !== 'GET' && origin !== base) return send(res, 403, 'Origem local obrigatória para alterações.');

    if (Date.now() < lockedUntil) {
      const waitSec = Math.ceil((lockedUntil - Date.now()) / 1000);
      return send(res, 429, `Muitas tentativas inválidas. Aguarde ${waitSec}s.`, {'Retry-After': String(waitSec)});
    }

    const auth = req.headers.authorization || '';
    const validAuth =
      auth.startsWith('Basic ') &&
      timingSafeEqual(digest(Buffer.from(auth.slice(6), 'base64')), expected);
    if (!validAuth) {
      failedAuthCount++;
      if (failedAuthCount >= 5) {
        lockedUntil = Date.now() + Math.min(30000, (failedAuthCount - 4) * 3000);
      }
      return send(res, 401, `Informe o usuário ${localUser} e a senha local definida no iniciador.`, {
        'WWW-Authenticate': 'Basic realm="Ponte 3 Contas Local", charset="UTF-8"',
      });
    }
    failedAuthCount = 0;
    lockedUntil = 0;

    if (!req.url.startsWith('/') || req.url.startsWith('//')) return send(res, 400, 'Endereço inválido.');

    if (req.url === '/api/local/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Content-Type-Options': 'nosniff',
      });
      res.write(`event: ready\ndata: ${JSON.stringify({local: true})}\n\n`);
      sseClients.add(res);
      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(keepAlive);
          sseClients.delete(res);
        }
      }, 25000);
      req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
      });
      return;
    }

    if (req.url === '/api/local/backup' && req.method === 'GET') {
      if (req.headers['x-ponte-key']) {
        return send(res, 403, 'Backup local disponível apenas na visão de Marcelo (ADMIN).');
      }
      const tmp = resolve(data, `backup-${randomUUID()}.sqlite`);
      try {
        raw.exec(`VACUUM INTO '${tmp.replaceAll("'", "''")}'`);
        const fileBuf = readFileSync(tmp);
        const day = new Date().toISOString().slice(0, 10);
        res.writeHead(200, {
          'Content-Type': 'application/x-sqlite3',
          'Content-Disposition': `attachment; filename="ponte-3-contas-backup-${day}.sqlite"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(fileBuf);
      } finally {
        try {
          unlinkSync(tmp);
        } catch {}
      }
      return;
    }

    const headers = new Headers(req.headers);
    headers.delete('authorization');
    headers.delete('oai-authenticated-user-id');
    headers.delete('oai-authenticated-user-email');
    headers.set('oai-authenticated-user-id', 'PONTE-LOCAL');
    headers.set('oai-authenticated-user-email', adminEmail);

    const maxBody = req.url.startsWith('/api/cards/import') ? 210000 : 65536;
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > maxBody) return send(res, 413, 'O conteúdo é grande demais.');
      chunks.push(c);
    }

    const w = await worker.fetch(
      new Request(new URL(req.url, base), {
        method: req.method,
        headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
      }),
      {DB, ADMIN_EMAIL: adminEmail, FRAME_ANCESTORS: "'none'"}
    );

    if (req.method !== 'GET' && w.ok && req.url.startsWith('/api/')) {
      broadcastChange(req.url);
    }

    const responseHeaders = new Headers(w.headers);
    responseHeaders.set(
      'Content-Security-Policy',
      (responseHeaders.get('Content-Security-Policy') || "default-src 'none'").replace(/frame-ancestors [^;]+/, "frame-ancestors 'none'")
    );
    res.writeHead(w.status, Object.fromEntries(responseHeaders));
    res.end(Buffer.from(await w.arrayBuffer()));
  } catch (err) {
    console.error('[ponte-local]', err?.message || err);
    send(res, 500, 'Falha local. Nenhum envio à Ponte online foi executado.');
  }
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\nEncerrando Ponte 3 Contas local (${signal})...`);
  for (const client of sseClients) {
    try {
      client.end();
    } catch {}
  }
  sseClients.clear();
  server.close(() => {
    try {
      raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      raw.close();
    } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(port, '127.0.0.1', () => {
  console.log(`Ponte 3 Contas local: ${base} (usuário ${localUser})`);
});
