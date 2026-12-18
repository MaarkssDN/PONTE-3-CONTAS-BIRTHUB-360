import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, readdirSync} from 'node:fs';
import app, {dateBounds, normalizeDue} from '../dist/server/index.js';

const openSqlite = (envExtra = {}) => {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync('dist/drizzle').filter(file => file.endsWith('.sql')).sort()) {
    db.exec(readFileSync('dist/drizzle/' + file, 'utf8'));
  }
  const D = {
    prepare(sql) {
      const wrap = a => ({
        bind: (...b) => wrap(b),
        first: async () => db.prepare(sql).get(...a),
        all: async () => ({results: db.prepare(sql).all(...a)}),
        run: async () => ({meta: {changes: Number(db.prepare(sql).run(...a).changes)}}),
      });
      return wrap([]);
    },
    async batch(items) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const x of items) out.push(await x.run());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
  const ownerEmail = envExtra.ADMIN_EMAIL || 'marcelinhomarkss@gmail.com';
  const owner = {'oai-authenticated-user-id': 'TEST', 'oai-authenticated-user-email': ownerEmail};
  const req = (p, k, b, methodOverride) => {
    const method = methodOverride || (b !== undefined ? 'POST' : 'GET');
    return app.fetch(
      new Request('https://test.invalid' + p, {
        method,
        headers: {
          ...(k === 'owner' ? owner : k ? {'X-Ponte-Key': k} : {}),
          ...(b !== undefined ? {'content-type': 'application/json'} : {}),
        },
        ...(b !== undefined ? {body: JSON.stringify(b)} : {}),
      }),
      {DB: D, ...envExtra}
    );
  };
  return {db, req};
};

test('handoff completo, isolamento, duplicata, reversão e revogação', async () => {
  const {db, req} = openSqlite();
  assert.equal((await req('/api/cards')).status, 401);
  const hy = (await (await req('/api/keys', 'owner', {role: 'HYPERION'})).json()).key;
  const ny = (await (await req('/api/keys', 'owner', {role: 'NYX'})).json()).key;
  const me = (await (await req('/api/keys', 'owner', {role: 'MEFESTO'})).json()).key;
  const data = {
    reference: 'SINTETICO-1',
    title: 'Teste de reenvio',
    destination: 'NYX',
    priority: 'P2',
    kind: 'Auditoria G4',
    action: 'Apenas teste.',
    evidence: 'https://test.invalid/pr',
  };
  const res = await req('/api/cards', hy, data);
  assert.equal(res.status, 201);
  const {id} = await res.json();
  const p = '/api/cards/' + id;
  assert.equal((await (await req('/api/cards', hy, data)).json()).id, id);
  assert.equal((await req('/api/cards', hy, {...data, title: 'outro'})).status, 409);
  assert.equal((await req(p, me)).status, 404);
  assert.equal((await req(p, hy, {status: 'recebido', version: 1, note: 'x'})).status, 403);
  assert.equal((await req(p, ny, {status: 'recebido', version: 1, note: 'recebi'})).status, 200);
  assert.equal((await req(p, ny, {status: 'em tratamento', version: 1, note: 'testando', assignee: 'N10'})).status, 409);
  assert.equal((await req(p, ny, {status: 'em tratamento', version: 2, note: 'testando', assignee: 'N10'})).status, 200);
  assert.equal((await req(p, ny, {status: 'devolvido', version: 3, note: 'parecer sintético'})).status, 200);
  assert.equal((await req(p, hy, {status: 'enviado', version: 4, note: 'reaberto no mesmo ID'})).status, 200);
  assert.equal((await req(p, ny, {status: 'recebido', version: 5, note: 'recebi'})).status, 200);
  assert.equal((await req(p, ny, {status: 'devolvido', version: 6, note: 'ajustado'})).status, 200);
  assert.equal((await req(p, hy, {status: 'encerrado', version: 7, note: 'conferido'})).status, 200);
  const out = await (await req(p, 'owner')).json();
  assert.equal(out.card.status, 'encerrado');
  assert.equal(out.events.length, 8);
  await req('/api/keys', 'owner', {role: 'NYX', revoke: true});
  assert.equal((await req(p, ny)).status, 401);
  db.close();
});

test('prazo opcional válido, preservado, vence só na virada em São Paulo e muda a idempotência', async () => {
  assert.deepEqual(dateBounds(new Date('2026-12-18T02:59:59.999Z')), {today: '2026-12-17', upper: '2026-12-20'});
  assert.deepEqual(dateBounds(new Date('2026-12-18T03:00:00.000Z')), {today: '2026-12-18', upper: '2026-12-21'});
  assert.equal(normalizeDue('2028-02-29'), '2028-02-29');
  for (const invalid of ['2026-02-29', '2028-02-31', '2027-13-01', '2027-01-01T12:00Z', 123, ' ']) {
    assert.equal(normalizeDue(invalid), undefined);
  }
  const {db, req} = openSqlite();
  const key = (await (await req('/api/keys', 'owner', {role: 'HYPERION'})).json()).key;
  const data = {reference: 'PRAZO-1', title: 'Teste de prazo', destination: 'NYX', priority: 'P2', kind: 'Auditoria G4', action: 'Apenas teste.'};
  assert.equal((await req('/api/cards', key, {...data, due: '2026-02-29'})).status, 400);
  const {id, due} = await (await req('/api/cards', key, {...data, due: '2028-02-29'})).json();
  assert.equal(due, '2028-02-29');
  assert.equal((await (await req('/api/cards/' + id, key)).json()).card.due, due);
  assert.equal((await (await req('/api/cards', key, {...data, due})).json()).reused, true);
  assert.equal((await req('/api/cards', key, {...data, due: '2028-03-01'})).status, 409);
  assert.equal((await (await req('/api/cards', key, {...data, reference: 'SEM-PRAZO'})).json()).due, null);
  db.close();
});

test('overview integral e filtrado por conta; alertas e notificações isolados e limitados', async () => {
  const {db, req} = openSqlite();
  const key = async role => (await (await req('/api/keys', 'owner', {role})).json()).key;
  const hy = await key('HYPERION');
  const ny = await key('NYX');
  const me = await key('MEFESTO');
  const {today} = dateBounds();
  const row = db.prepare(
    "INSERT INTO cards(id,origin,destination,reference,title,kind,priority,action,evidence,status,changed,event_key,due) VALUES(?,?,?,?,?,'Outro','P2','a','',?,'2026-12-18T01:00:00.000Z',?,?)"
  );
  for (let i = 0; i < 51; i++) row.run('fila-' + i, 'HYPERION', 'NYX', 'origem-' + i, 'Fila ' + i, 'enviado', 'r-' + i, null);
  row.run('vencida', 'HYPERION', 'NYX', 'p1', 'Vencida', 'em tratamento', 'r-p1', '2000-01-01');
  row.run('hoje', 'HYPERION', 'NYX', 'p2', 'Hoje', 'recebido', 'r-p2', today);
  row.run('bloqueada', 'HYPERION', 'MEFESTO', 'p3', 'Outra conta', 'bloqueado', 'r-p3', null);
  row.run('encerrada', 'NYX', 'HYPERION', 'p4', 'Encerrada', 'encerrado', 'r-p4', '2000-01-01');
  row.run('distante', 'NYX', 'MEFESTO', 'p5', 'Distante', 'devolvido', 'r-p5', '9999-12-31');
  const o = await (await req('/api/overview', hy)).json();
  assert.deepEqual([o.total, o.open, o.blocked, o.overdue, o.dueSoon, o.notStarted, o.noDue], [55, 54, 1, 1, 1, 52, 52]);
  assert.equal(o.dueBuckets.reduce((sum, x) => sum + x.total, 0), o.open);
  assert.deepEqual(o.teams, [{team: 'NYX', open: 53}, {team: 'HYPERION', open: 54}, {team: 'MEFESTO', open: 1}]);
  assert.equal((await (await req('/api/overview', me)).json()).total, 2);
  assert.equal((await (await req('/api/overview', 'owner')).json()).total, 56);
  assert.equal((await req('/api/overview')).status, 401);
  const list = await (await req('/api/cards', hy)).json();
  assert.equal(list.hasMore, true);
  assert.equal(list.cards.length, 50);
  const filtered = await (await req('/api/cards?account=NYX&alert=overdue', hy)).json();
  assert.deepEqual(filtered.cards.map(c => c.id), ['vencida']);
  assert.deepEqual(filtered.stats, list.stats);
  assert.deepEqual((await (await req('/api/cards?account=MEFESTO&alert=blocked', ny)).json()).cards, []);
  assert.deepEqual((await (await req('/api/cards?alert=dueSoon', hy)).json()).cards.map(c => c.id), ['hoje']);
  const ev = db.prepare('INSERT INTO timeline VALUES(?,?,?,?,?,?,?)');
  for (let i = 0; i < 51; i++) ev.run('e-' + i, 'fila-' + i, 'HYPERION', 'enviado', 'notificação sintética', new Date(Date.UTC(2026, 11, 18, 1, i)).toISOString(), 1);
  ev.run('outro', 'bloqueada', 'MEFESTO', 'bloqueado', 'não incluir texto', '2026-12-18T02:00:00.000Z', 1);
  const n = await (await req('/api/notifications', ny)).json();
  assert.equal(n.events.length, 50);
  assert.equal(n.events[0].id, 'e-50');
  assert.ok(n.events.every(e => e.actor === 'HYPERION' && e.card.startsWith('fila-') && Object.keys(e).length === 6));
  const h = (await (await req('/api/notifications', hy)).json()).events;
  assert.deepEqual(h.map(e => e.id), ['outro']);
  assert.deepEqual((await (await req('/api/notifications', me)).json()).events, []);
  assert.equal((await (await req('/api/notifications', 'owner')).json()).events.length, 50);
  assert.equal((await req('/api/notifications')).status, 401);
  db.close();
});

test('insights: dados do escopo, idade da abertura, ranking, série BRT e recomendações sem notas', async t => {
  t.mock.timers.enable({apis: ['Date'], now: new Date('2026-12-18T14:00:00.000Z')});
  const {db, req} = openSqlite();
  const key = async role => (await (await req('/api/keys', 'owner', {role})).json()).key;
  const hy = await key('HYPERION');
  const ny = await key('NYX');
  const me = await key('MEFESTO');
  const read = async k => (await req('/api/insights', k)).json();
  assert.equal((await req('/api/insights')).status, 401);
  const empty = await read(me);
  assert.deepEqual([empty.totalOpen, empty.averageAgeHours, empty.oldestAgeHours, empty.ageSample, empty.lastActivity], [0, null, null, 0, null]);
  assert.equal(empty.urgent.length, 0);
  assert.equal(empty.lanes.length, 6);
  assert.deepEqual(empty.throughput.map(day => day.date), ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
  const row = db.prepare(
    "INSERT INTO cards(id,origin,destination,reference,title,kind,priority,action,evidence,assignee,status,changed,event_key,due) VALUES(?,?,?,?,?,'Outro',?,'NOTA PRIVADA','',?,?,'2026-12-18T13:00:00.000Z',?,?)"
  );
  const event = db.prepare("INSERT INTO timeline (id,card,actor,type,detail,created,version) VALUES (?,?,?,?,'NOTA DA TRILHA',?,?)");
  const add = (id, status, priority, assignee, due, opened, origin = 'HYPERION', destination = 'NYX') => {
    row.run(id, origin, destination, id, 'Título ' + id, priority, assignee, status, 'card-' + id, due);
    if (opened) event.run('open-' + id, id, origin, 'enviado', opened, 1);
  };
  const today = '2026-12-18';
  add('bloqueada', 'bloqueado', 'P3', 'N10', null, today + 'T09:00:00.000Z');
  add('critica', 'em tratamento', 'P0', 'N20', null, today + 'T13:00:00.000Z');
  add('vencida', 'em tratamento', 'P2', 'N30', '2026-12-17', today + 'T12:00:00.000Z');
  add('perto', 'recebido', 'P3', 'N40', today, today + 'T11:00:00.000Z');
  add('sem-dono', 'recebido', 'P4', '', null, today + 'T10:00:00.000Z');
  add('devolvida', 'devolvido', 'P4', 'N50', null, today + 'T08:00:00.000Z');
  add('normal', 'em tratamento', 'P4', 'N60', null, null);
  add('encerrada', 'encerrado', 'P0', 'N70', '2026-12-13', '2026-12-15T02:59:59.000Z');
  event.run('closed', 'encerrada', 'HYPERION', 'encerrado', '2026-12-15T03:00:00.000Z', 2);
  event.run('old-same-reference', 'vencida', 'HYPERION', 'enviado', '2026-12-18T13:55:00.000Z', 2);
  add('alheia', 'bloqueado', 'P0', 'M04', null, today + 'T13:59:59.000Z', 'NYX', 'MEFESTO');
  const view = await read(hy);
  assert.deepEqual([view.totalOpen, view.criticalOpen, view.unassigned, view.readyToClose, view.averageAgeHours, view.oldestAgeHours, view.ageSample], [7, 1, 1, 1, 3.5, 6, 6]);
  assert.equal(view.lastActivity, '2026-12-18T13:55:00.000Z');
  assert.equal(view.asOf, '2026-12-18T14:00:00.000Z');
  assert.deepEqual(view.urgent.map(card => card.id), ['bloqueada', 'critica', 'vencida', 'perto', 'sem-dono', 'devolvida']);
  assert.equal(view.urgent[0].ageHours, 5);
  assert.equal(view.urgent[0].nextAction, 'Conferir o impedimento com a conta de destino.');
  assert.match((await read(ny)).urgent.find(card => card.id === 'bloqueada').nextAction, /registrar o próximo responsável/);
  assert.equal(view.routes.length, 4);
  assert.ok(view.routes.every(route => route.origin === 'HYPERION' || route.destination === 'HYPERION'));
  assert.deepEqual(view.routes.find(x => x.origin === 'HYPERION' && x.destination === 'NYX'), {origin: 'HYPERION', destination: 'NYX', open: 7, blocked: 1});
  assert.equal(view.lanes.find(lane => lane.stage === 'encerrado').count, 1);
  assert.equal(view.throughput[2].opened, 1);
  assert.equal(view.throughput[3].closed, 1);
  assert.equal(view.throughput[6].opened, 6);
  assert.doesNotMatch(JSON.stringify(view), /alheia|NOTA PRIVADA|NOTA DA TRILHA/);
  assert.equal((await read('owner')).totalOpen, 8);
  assert.equal((await read('owner')).routes.length, 6);
  assert.equal((await read(me)).urgent[0].id, 'alheia');
  for (let i = 0; i < 10; i++) add('cap-' + i, 'enviado', 'P2', '', null, null);
  assert.equal((await read(hy)).urgent.length, 8);
  db.close();
});

test('V9: health, PATCH auditado, comentários, múltiplas evidências, batch import, export CSV/JSON e rotação com grace period', async () => {
  const {db, req} = openSqlite({ADMIN_EMAIL: 'custom-admin@birthhub.test'});
  const health = await (await req('/api/health')).json();
  assert.equal(health.ok, true);
  assert.equal(health.version, '9.0.0');

  const key1Res = await (await req('/api/keys', 'owner', {role: 'HYPERION', hours: 12})).json();
  const key2Res = await (await req('/api/keys', 'owner', {role: 'HYPERION', hours: 24})).json();
  assert.ok(key2Res.graceExpires > Date.now());
  assert.equal((await req('/api/session', key1Res.key)).status, 200);
  assert.equal((await req('/api/session', key2Res.key)).status, 200);

  const keysMeta = await (await req('/api/keys', 'owner')).json();
  assert.equal(keysMeta.grace.length, 1);
  assert.ok(keysMeta.audit.length >= 2);

  const created = await (
    await req('/api/cards', key2Res.key, {
      reference: 'V9-001',
      title: '=SUM(A1:A2) Teste V9',
      destination: 'NYX',
      priority: 'P2',
      kind: 'Auditoria G4',
      action: 'Validar fluxo V9.',
      evidences: [{label: 'PR', url: 'https://github.com/MaarkssDN/Birthub-360/pull/1'}],
    })
  ).json();
  assert.equal(created.evidences.length, 1);

  const patchRes = await req(
    '/api/cards/' + created.id,
    'owner',
    {version: 1, priority: 'P0', due: '2026-12-25', assignee: 'Silas', evidence: 'https://github.com/MaarkssDN/Birthub-360/pull/2'},
    'PATCH'
  );
  assert.equal(patchRes.status, 200);
  assert.equal((await req('/api/cards/' + created.id, 'owner', {version: 1, priority: 'P1'}, 'PATCH')).status, 409);

  const commentRes = await req('/api/cards/' + created.id + '/comments', 'owner', {
    version: 2,
    note: 'Diretriz executiva do Marcelo.',
    evidence: 'https://github.com/MaarkssDN/Birthub-360/pull/3',
  });
  assert.equal(commentRes.status, 201);
  const full = await (await req('/api/cards/' + created.id, 'owner')).json();
  assert.equal(full.card.priority, 'P0');
  assert.equal(full.card.evidences.length, 3);
  assert.equal(full.events[0].type, 'comentario');
  assert.equal(full.events[1].type, 'atualizado');

  const imp = await (
    await req('/api/cards/import', 'owner', {
      cards: [
        {origin: 'MEFESTO', destination: 'NYX', reference: 'BATCH-1', title: 'Lote 1', kind: 'Correção', priority: 'P1', action: 'Checar lote 1'},
        {origin: 'MEFESTO', destination: 'NYX', reference: 'BATCH-1', title: 'Lote 1', kind: 'Correção', priority: 'P1', action: 'Checar lote 1'},
        {origin: 'MEFESTO', destination: 'NYX', reference: 'BATCH-1', title: 'Conflito', kind: 'Correção', priority: 'P1', action: 'Checar lote 1'},
      ],
    })
  ).json();
  assert.equal(imp.created, 1);
  assert.equal(imp.reused, 1);
  assert.equal(imp.conflicts.length, 1);

  const csvRes = await req('/api/export?format=csv&priority=P0', 'owner');
  assert.equal(csvRes.status, 200);
  const csvText = await csvRes.text();
  assert.match(csvText, /'=SUM\(A1:A2\) Teste V9/);

  await req('/api/keys', 'owner', {role: 'HYPERION', revoke: true});
  assert.equal((await req('/api/session', key1Res.key)).status, 401);
  assert.equal((await req('/api/session', key2Res.key)).status, 401);

  const rootRes = await req('/');
  const html = await rootRes.text();
  const assetMatch = html.match(/\/assets\/birthhub360-logo-horizontal\.[a-f0-9]+\.svg/);
  assert.ok(assetMatch);
  const assetRes = await req(assetMatch[0]);
  assert.equal(assetRes.status, 200);
  assert.match(assetRes.headers.get('cache-control'), /immutable/);
  db.close();
});
