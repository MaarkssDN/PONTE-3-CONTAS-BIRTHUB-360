const TEAMS = ['NYX', 'HYPERION', 'MEFESTO'];
const STAGES = ['enviado', 'recebido', 'em tratamento', 'bloqueado', 'devolvido', 'encerrado'];
const PRIORITIES = ['P0', 'P1', 'P2', 'P3', 'P4'];
const KINDS = ['Auditoria G4', 'Correção', 'Dependência', 'Evidência', 'Ressalva', 'Decisão', 'Outro'];
const DEFAULT_ADMIN_EMAIL = 'marcelinhomarkss@gmail.com';
const GRACE_WINDOW_MS = 2 * 3600000;

const heads = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

const json = (v, status = 200, extra = {}) =>
  new Response(JSON.stringify(v), {status, headers: {...heads, ...extra}});

const fail = (status, error, extra = {}) => json({error, ...extra}, status);
const hex = b => Array.from(b, n => n.toString(16).padStart(2, '0')).join('');
const hash = async s => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
const clean = (x, n) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
const timestamp = () => new Date().toISOString();

const validLink = s => {
  if (!s) return true;
  try {
    return new URL(s).protocol === 'https:';
  } catch {
    return false;
  }
};

function normalizeEvidences(rawList, primaryEvidence = '') {
  const list = [];
  const seen = new Set();
  const push = (url, label = '') => {
    const cleanUrl = clean(url, 700);
    if (!cleanUrl) return true;
    if (!validLink(cleanUrl)) return false;
    if (seen.has(cleanUrl)) return true;
    seen.add(cleanUrl);
    list.push({label: clean(label, 60) || 'Evidência', url: cleanUrl});
    return true;
  };
  if (primaryEvidence && !push(primaryEvidence, 'Evidência principal')) return undefined;
  if (rawList !== undefined && rawList !== null) {
    if (!Array.isArray(rawList) || rawList.length > 10) return undefined;
    for (const item of rawList) {
      if (typeof item === 'string') {
        if (!push(item)) return undefined;
      } else if (item && typeof item === 'object') {
        if (!push(item.url, item.label)) return undefined;
      } else {
        return undefined;
      }
    }
  }
  return list.slice(0, 10);
}

function parseEvidences(raw, fallbackUrl = '') {
  let list = [];
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed)) {
      list = parsed.filter(x => x && typeof x.url === 'string' && x.url);
    }
  } catch {
    list = [];
  }
  if (fallbackUrl && !list.some(x => x.url === fallbackUrl)) {
    list.unshift({label: 'Evidência principal', url: fallbackUrl});
  }
  return list;
}

function hydrateCard(card) {
  if (!card) return card;
  return {...card, evidences: parseEvidences(card.evidences, card.evidence)};
}

const brtDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function dateBounds(now = new Date()) {
  const parts = Object.fromEntries(brtDateFormatter.formatToParts(now).map(({type, value}) => [type, value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const upper = new Date(Date.parse(today + 'T00:00:00Z') + 3 * 86400000).toISOString().slice(0, 10);
  return {today, upper};
}

function staleBounds(now = new Date()) {
  const ms = now.getTime();
  return {
    p0Cutoff: new Date(ms - 4 * 3600000).toISOString(),
    sentCutoff: new Date(ms - 24 * 3600000).toISOString(),
    blockedCutoff: new Date(ms - 48 * 3600000).toISOString(),
    generalCutoff: new Date(ms - 72 * 3600000).toISOString(),
  };
}

function normalizeDue(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return undefined;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? value : undefined;
}

const scope = (user, prefix = '') =>
  user === 'ADMIN'
    ? {condition: '1=1', args: []}
    : {condition: `(${prefix}origin=? OR ${prefix}destination=?)`, args: [user, user]};

const isOpen = "status<>'encerrado'";
const isNotStarted = "status IN ('enviado','recebido')";
const staleCondition = `(${isOpen} AND ((priority='P0' AND changed<?) OR (status='enviado' AND changed<?) OR (status='bloqueado' AND changed<?) OR changed<?))`;

function alertFilter(alert, today, upper, now = new Date()) {
  const s = staleBounds(now);
  return {
    blocked: {condition: "status='bloqueado'", args: []},
    overdue: {condition: isOpen + ' AND due<?', args: [today]},
    dueSoon: {condition: isOpen + ' AND due BETWEEN ? AND ?', args: [today, upper]},
    notStarted: {condition: isNotStarted, args: []},
    open: {condition: isOpen, args: []},
    today: {condition: isOpen + ' AND due=?', args: [today]},
    upcoming: {condition: isOpen + ' AND due>? AND due<=?', args: [today, upper]},
    later: {condition: isOpen + ' AND due>?', args: [upper]},
    noDue: {condition: isOpen + ' AND due IS NULL', args: []},
    stale: {condition: staleCondition, args: [s.p0Cutoff, s.sentCutoff, s.blockedCutoff, s.generalCutoff]},
  }[alert];
}

async function overview(db, user, now = new Date()) {
  const {today, upper} = dateBounds(now);
  const s = staleBounds(now);
  const {condition, args} = scope(user);
  const result = await db
    .prepare(
      `SELECT count(*) total,
      count(CASE WHEN ${isOpen} THEN 1 END) AS open,
      count(CASE WHEN status='bloqueado' THEN 1 END) AS blocked,
      count(CASE WHEN ${isOpen} AND due<? THEN 1 END) AS overdue,
      count(CASE WHEN ${isOpen} AND due BETWEEN ? AND ? THEN 1 END) AS dueSoon,
      count(CASE WHEN ${isNotStarted} THEN 1 END) AS notStarted,
      count(CASE WHEN ${isOpen} AND due IS NULL THEN 1 END) AS noDue,
      count(CASE WHEN ${isOpen} AND due=? THEN 1 END) AS dueToday,
      count(CASE WHEN ${isOpen} AND due>? THEN 1 END) AS dueLater,
      count(CASE WHEN ${staleCondition} THEN 1 END) AS stale,
      count(CASE WHEN ${isOpen} AND (origin=? OR destination=?) THEN 1 END) AS nyx,
      count(CASE WHEN ${isOpen} AND (origin=? OR destination=?) THEN 1 END) AS hyperion,
      count(CASE WHEN ${isOpen} AND (origin=? OR destination=?) THEN 1 END) AS mefesto
      FROM cards WHERE ${condition}`
    )
    .bind(
      today,
      today,
      upper,
      today,
      upper,
      s.p0Cutoff,
      s.sentCutoff,
      s.blockedCutoff,
      s.generalCutoff,
      ...TEAMS.flatMap(team => [team, team]),
      ...args
    )
    .first();

  const {total, open, blocked, overdue, dueSoon, notStarted, noDue, dueToday, dueLater, stale} = result;
  return {
    total,
    open,
    blocked,
    overdue,
    dueSoon,
    notStarted,
    noDue,
    stale,
    dueBuckets: [
      {label: 'Sem prazo', total: noDue},
      {label: 'Vencidas', total: overdue},
      {label: 'Hoje', total: dueToday},
      {label: 'Próximos 3 dias', total: dueSoon - dueToday},
      {label: 'Depois', total: dueLater},
    ],
    teams: TEAMS.map(team => ({team, open: result[team.toLowerCase()]})),
  };
}

const roundHours = value => (Number.isFinite(value) ? Math.round(value * 10) / 10 : null);

function recommendedAction(card, user, today) {
  const responsible = card.status === 'devolvido' ? card.origin : card.destination;
  const other = user !== 'ADMIN' && user !== responsible;
  if (card.status === 'bloqueado')
    return other
      ? 'Conferir o impedimento com a conta de destino.'
      : 'Conferir o impedimento e registrar o próximo responsável.';
  if (card.status === 'devolvido')
    return other
      ? 'Aguardar a conferência da origem.'
      : 'Conferir a devolutiva e encerrar ou devolver para ajuste.';
  if (card.status === 'enviado')
    return other ? 'Acompanhar o recebimento pelo destino.' : 'Conferir e registrar o recebimento.';
  if (!card.assignee)
    return other ? 'Acompanhar a atribuição pelo destino.' : 'Identificar o responsável antes de iniciar.';
  if (card.due && card.due < today)
    return other ? 'Solicitar atualização do prazo pelo repasse.' : 'Revisar o prazo e registrar a próxima ação.';
  if (card.status === 'recebido')
    return other
      ? 'Acompanhar a confirmação de início.'
      : 'Confirmar o início quando o trabalho efetivamente começar.';
  return other
    ? 'Acompanhar o retorno pelo mesmo ID.'
    : 'Revisar o andamento e registrar a devolução quando pronta.';
}

async function insights(db, user, now = new Date()) {
  const asOf = now.toISOString();
  const {today, upper} = dateBounds(now);
  const {condition, args} = scope(user, 'c.');
  const firstDay = Date.parse(today + 'T00:00:00Z') - 6 * 86400000;
  const days = Array.from({length: 7}, (_, index) => new Date(firstDay + index * 86400000).toISOString().slice(0, 10));
  const since = new Date(firstDay + 3 * 3600000).toISOString();
  const creationJoin = "LEFT JOIN timeline opened ON opened.card=c.id AND opened.version=1 AND opened.type='enviado'";
  const age = 'CASE WHEN julianday(opened.created)<=julianday(?) THEN (julianday(?) - julianday(opened.created))*24 END';

  const [summary, laneRows, routeRows, priorityRows, volume, last] = await Promise.all([
    db
      .prepare(
        `WITH open_cards AS (
           SELECT c.priority,c.status,c.assignee,${age} AS hours FROM cards c ${creationJoin}
           WHERE ${condition} AND c.status<>'encerrado'
         )
         SELECT count(*) AS totalOpen,
          count(CASE WHEN priority IN ('P0','P1') THEN 1 END) AS criticalOpen,
          count(CASE WHEN trim(assignee)='' THEN 1 END) AS unassigned,
          count(CASE WHEN status='devolvido' THEN 1 END) AS readyToClose,
          avg(hours) AS averageAgeHours,max(hours) AS oldestAgeHours,count(hours) AS ageSample
         FROM open_cards`
      )
      .bind(asOf, asOf, ...args)
      .first(),
    db.prepare(`SELECT c.status AS stage,count(*) AS count FROM cards c WHERE ${condition} GROUP BY c.status`).bind(...args).all(),
    db
      .prepare(
        `SELECT c.origin,c.destination,count(*) AS open,
          count(CASE WHEN c.status='bloqueado' THEN 1 END) AS blocked
         FROM cards c WHERE ${condition} AND c.status<>'encerrado'
         GROUP BY c.origin,c.destination`
      )
      .bind(...args)
      .all(),
    db
      .prepare(
        `SELECT c.id,c.title,c.reference,c.origin,c.destination,c.status,c.priority,c.assignee,c.due,c.changed,
          ${age} AS ageHours,
          CASE WHEN c.status='bloqueado' THEN 0 WHEN c.priority='P0' THEN 1 WHEN c.priority='P1' THEN 2
           WHEN c.due<? THEN 3 WHEN c.due BETWEEN ? AND ? THEN 4 WHEN trim(c.assignee)='' THEN 5 ELSE 6 END AS rank
         FROM cards c ${creationJoin}
         WHERE ${condition} AND c.status<>'encerrado'
          AND (c.status IN ('bloqueado','devolvido') OR c.priority IN ('P0','P1')
           OR c.due<=? OR trim(c.assignee)='')
         ORDER BY rank,c.priority,c.due IS NULL,c.due,opened.created IS NULL,opened.created,c.changed,c.id LIMIT 8`
      )
      .bind(asOf, asOf, today, today, upper, ...args, upper)
      .all(),
    db
      .prepare(
        `SELECT date(t.created,'-3 hours') AS date,
          count(CASE WHEN t.type='enviado' AND t.version=1 THEN 1 END) AS opened,
          count(CASE WHEN t.type='encerrado' THEN 1 END) AS closed
         FROM timeline t JOIN cards c ON c.id=t.card WHERE ${condition}
          AND t.created BETWEEN ? AND ?
          AND ((t.type='enviado' AND t.version=1) OR t.type='encerrado')
         GROUP BY date(t.created,'-3 hours')`
      )
      .bind(...args, since, asOf)
      .all(),
    db
      .prepare(
        `SELECT max(t.created) AS lastActivity FROM timeline t JOIN cards c ON c.id=t.card
         WHERE ${condition} AND t.created<=?`
      )
      .bind(...args, asOf)
      .first(),
  ]);

  const byLane = new Map(laneRows.results.map(row => [row.stage, row.count]));
  const byRoute = new Map(routeRows.results.map(row => [`${row.origin}/${row.destination}`, row]));
  const byDay = new Map(volume.results.map(row => [row.date, row]));

  return {
    asOf,
    ...summary,
    averageAgeHours: roundHours(summary.averageAgeHours),
    oldestAgeHours: roundHours(summary.oldestAgeHours),
    urgent: priorityRows.results.map(({rank, ageHours, ...card}) => ({
      ...card,
      ageHours: roundHours(ageHours),
      nextAction: recommendedAction(card, user, today),
    })),
    lanes: STAGES.map(stage => ({stage, count: byLane.get(stage) ?? 0})),
    routes: TEAMS.flatMap(origin =>
      TEAMS.filter(destination => destination !== origin && (user === 'ADMIN' || [origin, destination].includes(user))).map(
        destination => byRoute.get(`${origin}/${destination}`) ?? {origin, destination, open: 0, blocked: 0}
      )
    ),
    throughput: days.map(date => byDay.get(date) ?? {date, opened: 0, closed: 0}),
    lastActivity: last.lastActivity ?? null,
  };
}

function adminEmail(env) {
  return clean(env?.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL, 200).toLowerCase();
}

async function role(req, db, env) {
  const t = req.headers.get('X-Ponte-Key') || '';
  if (t) {
    if (!/^p3_[a-f0-9]{64}$/.test(t)) return null;
    const digest = await hash(t);
    const now = Date.now();
    const active = await db.prepare('SELECT role FROM account_keys WHERE digest=? AND expires>?').bind(digest, now).first();
    if (active?.role) return active.role;
    const grace = await db.prepare('SELECT role FROM key_grace WHERE digest=? AND expires>?').bind(digest, now).first();
    return grace?.role ?? null;
  }
  return req.headers.get('oai-authenticated-user-id') &&
    req.headers.get('oai-authenticated-user-email')?.toLowerCase() === adminEmail(env)
    ? 'ADMIN'
    : null;
}

const visible = (user, c) => user === 'ADMIN' || c.origin === user || c.destination === user;

function transition(user, c, next) {
  if (user === c.destination) {
    return (
      {
        enviado: ['recebido'],
        recebido: ['em tratamento', 'bloqueado', 'devolvido'],
        'em tratamento': ['bloqueado', 'devolvido'],
        bloqueado: ['em tratamento', 'devolvido'],
      }[c.status]?.includes(next) ?? false
    );
  }
  if (user === c.origin) return c.status === 'devolvido' && ['encerrado', 'enviado'].includes(next);
  return false;
}

function csvCell(val) {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}

function buildCardsQuery(user, params) {
  const visibility = scope(user);
  let q = 'SELECT * FROM cards WHERE ' + visibility.condition;
  const b = [...visibility.args];

  const view = params.get('view');
  if (user !== 'ADMIN' && ['in', 'out'].includes(view)) {
    q += ' AND ' + (view === 'in' ? 'destination' : 'origin') + '=?';
    b.push(user);
  }
  const origin = params.get('origin');
  const destination = params.get('destination');
  if (TEAMS.includes(origin)) {
    q += ' AND origin=?';
    b.push(origin);
  }
  if (TEAMS.includes(destination)) {
    q += ' AND destination=?';
    b.push(destination);
  }
  const account = params.get('account');
  if (TEAMS.includes(account)) {
    q += ' AND (origin=? OR destination=?)';
    b.push(account, account);
  }
  const priority = params.get('priority');
  if (PRIORITIES.includes(priority)) {
    q += ' AND priority=?';
    b.push(priority);
  }
  const kind = params.get('kind');
  if (KINDS.includes(kind)) {
    q += ' AND kind=?';
    b.push(kind);
  }
  const alert = params.get('alert');
  if (['blocked', 'overdue', 'dueSoon', 'notStarted', 'noDue', 'open', 'today', 'upcoming', 'later', 'stale'].includes(alert)) {
    const {today, upper} = dateBounds();
    const filter = alertFilter(alert, today, upper);
    q += ' AND (' + filter.condition + ')';
    b.push(...filter.args);
  }
  const stage = params.get('stage');
  if (STAGES.includes(stage)) {
    q += ' AND status=?';
    b.push(stage);
  } else if (!alert && ['0', 'false'].includes(params.get('includeClosed'))) {
    q += " AND status<>'encerrado'";
  }

  const term = clean(params.get('q'), 120);
  if (term) {
    q += " AND instr(lower(id||' '||reference||' '||title||' '||assignee),lower(?))>0";
    b.push(term);
  }

  const sort = params.get('sort');
  if (sort === 'urgent') {
    const {today} = dateBounds();
    q += ` ORDER BY CASE WHEN status='bloqueado' THEN 0 WHEN priority='P0' THEN 1 WHEN priority='P1' THEN 2 WHEN due IS NOT NULL AND due<? THEN 3 ELSE 4 END, priority ASC, due IS NULL, due ASC, changed DESC, id DESC`;
    b.push(today);
  } else {
    q += ' ORDER BY changed DESC, id DESC';
  }

  return {q, b, visibility};
}

async function createCardRecord(db, originUser, item) {
  const destination = item.destination;
  const kind = item.kind;
  const priority = item.priority;
  const reference = clean(item.reference, 96);
  const title = clean(item.title, 140);
  const action = clean(item.action, 2000);
  const evidence = clean(item.evidence, 700);
  const assignee = clean(item.assignee, 100);

  if (
    !TEAMS.includes(originUser) ||
    !TEAMS.includes(destination) ||
    destination === originUser ||
    !KINDS.includes(kind) ||
    !PRIORITIES.includes(priority) ||
    !reference ||
    !title ||
    !action ||
    !validLink(evidence)
  ) {
    return {
      status: 400,
      error: 'Preencha destino distinto, ID de origem, título, tipo, prioridade e ação. Evidência deve ser HTTPS.',
    };
  }

  const due = normalizeDue(item.due);
  if (due === undefined) {
    return {status: 400, error: 'Informe um prazo válido no formato AAAA-MM-DD.'};
  }

  const evidences = normalizeEvidences(item.evidences, evidence);
  if (evidences === undefined) {
    return {status: 400, error: 'Evidências devem ser até 10 links HTTPS válidos.'};
  }
  const primaryEvidence = evidence || evidences[0]?.url || '';
  const evidencesJson = JSON.stringify(evidences);

  const id = 'REP-' + crypto.randomUUID();
  const key = crypto.randomUUID();
  const now = timestamp();

  await db.batch([
    db
      .prepare(
        'INSERT INTO cards(id,origin,destination,reference,title,kind,priority,action,evidence,evidences,assignee,changed,event_key,due) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(origin,reference) DO NOTHING'
      )
      .bind(id, originUser, destination, reference, title, kind, priority, action, primaryEvidence, evidencesJson, assignee, now, key, due),
    db
      .prepare("INSERT INTO timeline SELECT ?,id,origin,'enviado',?,changed,version FROM cards WHERE id=? AND event_key=?")
      .bind(key, action, id, key),
  ]);

  const row = await db
    .prepare('SELECT id,destination,title,kind,priority,action,evidence,evidences,due FROM cards WHERE origin=? AND reference=?')
    .bind(originUser, reference)
    .first();

  if (
    row.id !== id &&
    ['destination', 'title', 'kind', 'priority', 'action', 'evidence', 'due'].some(
      k => row[k] !== ({destination, title, kind, priority, action, evidence: primaryEvidence, due})[k]
    )
  ) {
    return {status: 409, error: 'Esse ID de origem já existe com dados diferentes. Consulte o repasse já criado.'};
  }

  return {
    status: row.id === id ? 201 : 200,
    data: {id: row.id, reused: row.id !== id, due: row.due, evidences: parseEvidences(row.evidences, row.evidence)},
  };
}

async function readJsonBody(req, maxBytes = 14000) {
  if (!req.headers.get('content-type')?.startsWith('application/json')) {
    return {error: fail(415, 'Envie JSON.')};
  }
  if (Number(req.headers.get('content-length')) > maxBytes) {
    return {error: fail(413, 'Conteúdo muito extenso.')};
  }
  const txt = await req.text();
  if (txt.length > maxBytes) {
    return {error: fail(413, 'Conteúdo muito extenso.')};
  }
  try {
    const body = JSON.parse(txt);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw 0;
    return {body};
  } catch {
    return {error: fail(400, 'JSON inválido.')};
  }
}

async function api(req, env, url) {
  const db = env.DB;
  const path = url.pathname;
  const method = req.method;

  if (path === '/api/health' && method === 'GET') {
    if (!db) return fail(503, 'Banco indisponível.', {ok: false});
    await db.prepare('SELECT 1 AS ok').first();
    return json({ok: true, service: 'ponte-3-contas', version: '9.0.0', timestamp: timestamp()});
  }

  if (!db) return fail(503, 'Banco indisponível.');
  if (method !== 'GET' && req.headers.has('origin') && req.headers.get('origin') !== url.origin) {
    return fail(403, 'Origem não permitida.');
  }

  const user = await role(req, db, env);
  if (!user) return fail(401, 'Use um acesso autorizado da Ponte.');

  if (path === '/api/session' && method === 'GET') return json({role: user});
  if (path === '/api/overview' && method === 'GET') return json(await overview(db, user));
  if (path === '/api/insights' && method === 'GET') return json(await insights(db, user));

  if (path === '/api/notifications' && method === 'GET') {
    const scoped =
      user === 'ADMIN'
        ? {condition: '1=1', args: []}
        : {condition: '(c.origin=? OR c.destination=?) AND t.actor<>?', args: [user, user, user]};
    const events = (
      await db
        .prepare(
          `SELECT t.id,t.card,c.title,t.type,t.actor,t.created
           FROM timeline t JOIN cards c ON c.id=t.card
           WHERE ${scoped.condition} ORDER BY t.created DESC,t.version DESC,t.id DESC LIMIT 50`
        )
        .bind(...scoped.args)
        .all()
    ).results;
    return json({events});
  }

  if (path === '/api/keys' && user === 'ADMIN' && method === 'GET') {
    const [keysRes, graceRes, auditRes] = await Promise.all([
      db.prepare('SELECT role,expires FROM account_keys ORDER BY role').all(),
      db.prepare('SELECT role,expires FROM key_grace WHERE expires>? ORDER BY role').bind(Date.now()).all(),
      db.prepare('SELECT id,role,action,actor,detail,created FROM access_audit ORDER BY created DESC LIMIT 20').all(),
    ]);
    return json({keys: keysRes.results, grace: graceRes.results, audit: auditRes.results});
  }

  if (path === '/api/export' && method === 'GET') {
    const format = (url.searchParams.get('format') || 'json').toLowerCase();
    if (!['json', 'csv'].includes(format)) return fail(400, 'Formato inválido. Use json ou csv.');
    const {q, b} = buildCardsQuery(user, url.searchParams);
    const rows = (await db.prepare(q + ' LIMIT 500').bind(...b).all()).results.map(hydrateCard);
    if (format === 'json') {
      return json(
        {exportedAt: timestamp(), role: user, count: rows.length, cards: rows},
        200,
        {'content-disposition': `attachment; filename="ponte-repasses-${dateBounds().today}.json"`}
      );
    }
    const cols = ['id', 'reference', 'origin', 'destination', 'status', 'priority', 'kind', 'assignee', 'due', 'title', 'action', 'evidence', 'changed'];
    const lines = [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))];
    return new Response('\uFEFF' + lines.join('\r\n'), {
      status: 200,
      headers: {
        ...heads,
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="ponte-repasses-${dateBounds().today}.csv"`,
      },
    });
  }

  if (path === '/api/cards' && method === 'GET') {
    const {q, b, visibility} = buildCardsQuery(user, url.searchParams);
    const page = Math.min(1000, Math.max(1, Number(url.searchParams.get('page')) || 1)) | 0;
    const rows = (await db.prepare(q + ' LIMIT 51 OFFSET ?').bind(...b, (page - 1) * 50).all()).results.map(hydrateCard);
    const stats = await db
      .prepare('SELECT status,count(*) AS total FROM cards WHERE ' + visibility.condition + ' GROUP BY status')
      .bind(...visibility.args)
      .all();
    return json({cards: rows.slice(0, 50), hasMore: rows.length > 50, stats: stats.results});
  }

  let body = {};
  if (method === 'POST' || method === 'PATCH') {
    const maxBytes = path === '/api/cards/import' ? 200000 : 14000;
    const parsed = await readJsonBody(req, maxBytes);
    if (parsed.error) return parsed.error;
    body = parsed.body;
  }

  if (path === '/api/keys' && method === 'POST') {
    if (user !== 'ADMIN') return fail(403, 'Só Marcelo administra acessos.');
    if (!TEAMS.includes(body.role)) return fail(400, 'Conta inválida.');
    const nowIso = timestamp();
    if (body.revoke) {
      await db.batch([
        db.prepare('DELETE FROM account_keys WHERE role=?').bind(body.role),
        db.prepare('DELETE FROM key_grace WHERE role=?').bind(body.role),
        db
          .prepare('INSERT INTO access_audit(id,role,action,actor,detail,created) VALUES(?,?,?,?,?,?)')
          .bind(crypto.randomUUID(), body.role, 'revoke', user, 'Acesso revogado (incluindo janela de graça).', nowIso),
      ]);
      return json({revoked: true});
    }
    const existing = await db.prepare('SELECT digest,expires FROM account_keys WHERE role=?').bind(body.role).first();
    const key = 'p3_' + hex(crypto.getRandomValues(new Uint8Array(32)));
    const hours = Math.min(168, Math.max(1, Number(body.hours) || 24));
    const expires = Date.now() + hours * 3600000;
    const ops = [];
    let graceExpires = null;
    if (existing && existing.expires > Date.now() && !body.immediate) {
      graceExpires = Math.min(existing.expires, Date.now() + GRACE_WINDOW_MS);
      ops.push(
        db
          .prepare('INSERT INTO key_grace VALUES(?,?,?) ON CONFLICT(role) DO UPDATE SET digest=excluded.digest,expires=excluded.expires')
          .bind(body.role, existing.digest, graceExpires)
      );
    } else {
      ops.push(db.prepare('DELETE FROM key_grace WHERE role=?').bind(body.role));
    }
    ops.push(
      db
        .prepare('INSERT INTO account_keys VALUES(?,?,?) ON CONFLICT(role) DO UPDATE SET digest=excluded.digest,expires=excluded.expires')
        .bind(body.role, await hash(key), expires),
      db
        .prepare('INSERT INTO access_audit(id,role,action,actor,detail,created) VALUES(?,?,?,?,?,?)')
        .bind(
          crypto.randomUUID(),
          body.role,
          existing ? 'rotate' : 'issue',
          user,
          `Validade ${hours}h` + (graceExpires ? ' · chave anterior válida por até 2h.' : '.'),
          nowIso
        )
    );
    await db.batch(ops);
    return json({key, expires, graceExpires});
  }

  if (path === '/api/cards/import' && method === 'POST') {
    const items = body.cards;
    if (!Array.isArray(items) || !items.length || items.length > 100) {
      return fail(400, 'Envie um array "cards" com 1 a 100 repasses.');
    }
    const created = [];
    const reused = [];
    const conflicts = [];
    const errors = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || typeof item !== 'object') {
        errors.push({index: i, error: 'Item inválido.'});
        continue;
      }
      const originUser = user === 'ADMIN' ? item.origin : user;
      const res = await createCardRecord(db, originUser, item);
      if (res.status === 201) created.push({index: i, id: res.data.id, reference: item.reference});
      else if (res.status === 200) reused.push({index: i, id: res.data.id, reference: item.reference});
      else if (res.status === 409) conflicts.push({index: i, reference: item.reference, error: res.error});
      else errors.push({index: i, reference: item.reference, error: res.error});
    }
    return json({created: created.length, reused: reused.length, conflicts, errors, ids: [...created, ...reused].map(x => x.id)});
  }

  if (path === '/api/cards' && method === 'POST') {
    if (!TEAMS.includes(user)) return fail(403, 'Registre o repasse usando o acesso específico de origem.');
    const res = await createCardRecord(db, user, body);
    if (res.error) return fail(res.status, res.error);
    return json(res.data, res.status);
  }

  const commentMatch = path.match(/^\/api\/cards\/(REP-[a-f0-9-]{36})\/comments$/);
  if (commentMatch) {
    if (method !== 'POST') return fail(405, 'Método indisponível.');
    const card = await db.prepare('SELECT * FROM cards WHERE id=?').bind(commentMatch[1]).first();
    if (!card || !visible(user, card)) return fail(404, 'Repasse não encontrado.');
    const note = clean(body.note, 2000);
    if (!note) return fail(400, 'Informe o comentário ou diretriz.');
    if (body.version !== undefined && body.version !== card.version) {
      return fail(409, 'O repasse mudou. Reabra antes de comentar.');
    }
    const currentEvs = parseEvidences(card.evidences, card.evidence);
    let nextEvs = currentEvs;
    let nextEvidence = card.evidence;
    if (body.evidence || body.evidences) {
      const added = normalizeEvidences(body.evidences, clean(body.evidence, 700));
      if (added === undefined) return fail(400, 'Evidências devem ser links HTTPS válidos (máximo 10).');
      const merged = normalizeEvidences([...currentEvs, ...added]);
      if (merged === undefined) return fail(400, 'Limite máximo de 10 evidências atingido.');
      nextEvs = merged;
      nextEvidence = card.evidence || merged[0]?.url || '';
    }
    const key = crypto.randomUUID();
    const now = timestamp();
    const results = await db.batch([
      db
        .prepare('UPDATE cards SET evidence=?,evidences=?,version=version+1,changed=?,event_key=? WHERE id=? AND version=?')
        .bind(nextEvidence, JSON.stringify(nextEvs), now, key, card.id, card.version),
      db
        .prepare("INSERT INTO timeline SELECT ?,id,?,'comentario',?,?,version FROM cards WHERE id=? AND event_key=?")
        .bind(key, user, note, now, card.id, key),
    ]);
    if (!results[0].meta.changes) return fail(409, 'O repasse mudou. Reabra antes de comentar.');
    return json({ok: true, version: card.version + 1, evidences: nextEvs}, 201);
  }

  const m = path.match(/^\/api\/cards\/(REP-[a-f0-9-]{36})$/);
  if (!m) return fail(404, 'Rota não encontrada.');
  const card = await db.prepare('SELECT * FROM cards WHERE id=?').bind(m[1]).first();
  if (!card || !visible(user, card)) return fail(404, 'Repasse não encontrado.');

  if (method === 'GET') {
    const events = (
      await db
        .prepare('SELECT actor,type,detail,created,version FROM timeline WHERE card=? ORDER BY version DESC LIMIT 100')
        .bind(card.id)
        .all()
    ).results;
    return json({card: hydrateCard(card), events});
  }

  if (method === 'PATCH') {
    if (card.status === 'encerrado') return fail(403, 'Repasses encerrados são somente leitura.');
    if (body.version !== card.version) return fail(409, 'O repasse mudou. Reabra antes de editar.');

    const changes = [];
    let nextTitle = card.title;
    let nextPriority = card.priority;
    let nextDue = card.due;
    let nextAssignee = card.assignee;
    let nextEvidence = card.evidence;
    let nextEvs = parseEvidences(card.evidences, card.evidence);

    if (body.title !== undefined) {
      if (user !== card.origin && user !== 'ADMIN') return fail(403, 'Apenas a origem ou Marcelo podem editar o título.');
      const t = clean(body.title, 140);
      if (!t) return fail(400, 'Título inválido.');
      if (t !== card.title) {
        changes.push(`título atualizado`);
        nextTitle = t;
      }
    }
    if (body.priority !== undefined) {
      if (!PRIORITIES.includes(body.priority)) return fail(400, 'Prioridade inválida.');
      if (body.priority !== card.priority) {
        changes.push(`prioridade ${card.priority} → ${body.priority}`);
        nextPriority = body.priority;
      }
    }
    if (body.due !== undefined) {
      const d = normalizeDue(body.due);
      if (d === undefined) return fail(400, 'Informe um prazo válido no formato AAAA-MM-DD.');
      if (d !== card.due) {
        changes.push(`prazo ${card.due || 'sem prazo'} → ${d || 'sem prazo'}`);
        nextDue = d;
      }
    }
    if (body.assignee !== undefined) {
      const a = clean(body.assignee, 100);
      if (a !== card.assignee) {
        changes.push(`responsável ${card.assignee || 'a definir'} → ${a || 'a definir'}`);
        nextAssignee = a;
      }
    }
    if (body.evidences !== undefined || body.evidence !== undefined) {
      const added = normalizeEvidences(body.evidences, body.evidence !== undefined ? clean(body.evidence, 700) : '');
      if (added === undefined) return fail(400, 'Evidências devem ser até 10 links HTTPS válidos.');
      if (body.evidences !== undefined) {
        nextEvs = added;
        nextEvidence = added[0]?.url || '';
      } else if (body.evidence) {
        const merged = normalizeEvidences([...nextEvs, {label: clean(body.evidenceLabel, 60) || 'Evidência', url: clean(body.evidence, 700)}]);
        if (merged === undefined) return fail(400, 'Evidência inválida ou limite de 10 links atingido.');
        nextEvs = merged;
        nextEvidence = card.evidence || merged[0]?.url || '';
      }
      if (JSON.stringify(nextEvs) !== JSON.stringify(parseEvidences(card.evidences, card.evidence))) {
        changes.push(`evidências (${nextEvs.length})`);
      }
    }

    if (!changes.length) return fail(400, 'Nenhuma alteração detectada.');
    const note = clean(body.note, 2000) || 'Metadados atualizados: ' + changes.join(', ') + '.';
    const key = crypto.randomUUID();
    const now = timestamp();

    const results = await db.batch([
      db
        .prepare(
          'UPDATE cards SET title=?,priority=?,due=?,assignee=?,evidence=?,evidences=?,version=version+1,changed=?,event_key=? WHERE id=? AND version=?'
        )
        .bind(nextTitle, nextPriority, nextDue, nextAssignee, nextEvidence, JSON.stringify(nextEvs), now, key, card.id, card.version),
      db
        .prepare("INSERT INTO timeline SELECT ?,id,?,'atualizado',?,?,version FROM cards WHERE id=? AND event_key=?")
        .bind(key, user, note, now, card.id, key),
    ]);
    if (!results[0].meta.changes) return fail(409, 'O repasse mudou. Reabra antes de editar.');
    return json({ok: true, version: card.version + 1, changes});
  }

  if (method !== 'POST') return fail(405, 'Método indisponível.');

  const next = body.status;
  const note = clean(body.note, 2000);
  const assignee = clean(body.assignee, 100);
  if (!transition(user, card, next)) return fail(403, 'Mudança não autorizada para esta conta ou etapa.');
  if (body.version !== card.version) return fail(409, 'O repasse mudou. Reabra antes de reenviar.');
  if (!note) return fail(400, 'Informe a devolutiva, o motivo ou a próxima ação.');
  if (next === 'em tratamento' && !assignee && !card.assignee) return fail(400, 'Indique o squad ou responsável.');

  const key = crypto.randomUUID();
  const now = timestamp();
  const nextAssignee = next === 'enviado' ? '' : user === card.destination ? assignee || card.assignee : card.assignee;
  const results = await db.batch([
    db
      .prepare('UPDATE cards SET status=?,assignee=?,version=version+1,changed=?,event_key=? WHERE id=? AND version=?')
      .bind(next, nextAssignee, now, key, card.id, card.version),
    db
      .prepare('INSERT INTO timeline SELECT ?,id,?,?,?,?,version FROM cards WHERE id=? AND event_key=?')
      .bind(key, user, next, note, now, card.id, key),
  ]);
  if (!results[0].meta.changes) return fail(409, 'O repasse mudou. Reabra antes de reenviar.');
  return json({ok: true});
}

function decodeBase64(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    if (url.pathname.startsWith('/assets/') && req.method === 'GET') {
      const asset = typeof STATIC_ASSETS !== 'undefined' ? STATIC_ASSETS[url.pathname] : null;
      if (!asset) return fail(404, 'Recurso não encontrado.');
      if (req.headers.get('if-none-match') === asset.etag) {
        return new Response(null, {
          status: 304,
          headers: {
            etag: asset.etag,
            'cache-control': 'public, max-age=31536000, immutable',
            'x-content-type-options': 'nosniff',
          },
        });
      }
      return new Response(decodeBase64(asset.base64), {
        status: 200,
        headers: {
          'content-type': asset.mime,
          etag: asset.etag,
          'cache-control': 'public, max-age=31536000, immutable',
          'x-content-type-options': 'nosniff',
        },
      });
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      try {
        return await api(req, env, url);
      } catch (err) {
        const requestId = crypto.randomUUID().slice(0, 8);
        console.error(JSON.stringify({level: 'error', requestId, method: req.method, path: url.pathname, message: err?.message || String(err)}));
        return fail(500, 'Não foi possível concluir. Consulte o histórico antes de tentar novamente.', {requestId});
      }
    }

    if (url.pathname === '/' && req.method === 'GET') {
      const nonce = crypto.randomUUID().replaceAll('-', '');
      const frameAncestors = clean(env?.FRAME_ANCESTORS || "'none'", 240);
      return new Response(HTML.replaceAll('__NONCE__', nonce), {
        headers: {
          ...heads,
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy':
            "default-src 'none'; script-src 'nonce-" +
            nonce +
            "'; style-src 'nonce-" +
            nonce +
            "'; connect-src 'self'; img-src 'self' data:; font-src 'self' data:; base-uri 'none'; frame-ancestors " +
            frameAncestors +
            "; form-action 'self'",
        },
      });
    }

    return fail(404, 'Página não encontrada.');
  },
};

export {transition, visible, dateBounds, normalizeDue, normalizeEvidences, staleBounds};
