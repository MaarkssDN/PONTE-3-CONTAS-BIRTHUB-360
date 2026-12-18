'use strict';

const $ = id => document.getElementById(id);
const teams = ['NYX', 'HYPERION', 'MEFESTO'];
const stages = ['enviado', 'recebido', 'em tratamento', 'bloqueado', 'devolvido', 'encerrado'];
const stageNames = ['Enviado', 'Recebido', 'Em tratamento', 'Bloqueado', 'Devolvido', 'Encerrado'];
const kinds = ['Auditoria G4', 'Correção', 'Dependência', 'Evidência', 'Ressalva', 'Decisão', 'Outro'];
const tones = ['tone-c', 'tone-v', 'tone-c', 'tone-p', 'tone-a', 'tone-g'];

const labels = {
  blocked: ['Bloqueados', 'Confirme dono, trava e próxima ação.', 'tone-p'],
  overdue: ['Vencidos', 'Revise primeiro os prazos já ultrapassados.', 'tone-p'],
  stale: ['Estagnados (SLA)', 'P0 > 4h, enviados > 24h, bloqueados > 48h ou sem movimento > 72h.', 'tone-p'],
  dueSoon: ['A vencer', 'Prazo de hoje até os próximos três dias.', 'tone-a'],
  notStarted: ['Não iniciados', 'Repasses enviados ou recebidos, sem tratamento iniciado.', 'tone-v'],
  noDue: ['Sem prazo', 'Ficam fora dos prazos futuros até que uma data seja definida.', 'tone-c'],
};

const actionTemplates = {
  'Auditoria G4': 'PR / Branch:\nCommit SHA:\nEscopo alterado:\nEvidências de teste/build:\nCritério de aceite G4:',
  'Correção': 'Problema identificado:\nCausa provável:\nAjuste esperado:\nValidação obrigatória:',
  'Ressalva': 'Item com ressalva:\nEvidência do achado:\nCondição para destrave:',
  'Dependência': 'Dependência externa/interna:\nO que está bloqueado:\nPrazo / impacto:',
  'Evidência': 'Artefato / relatório:\nO que comprova:\nPróximo passo:',
  'Decisão': 'Contexto:\nOpções avaliadas:\nRecomendação e prazo:',
  'Outro': 'Contexto:\nAção esperada:\nCritério de conclusão:',
};

const paths = {
  route: 'M3 12h17 M15 8l5 4-5 4 M6 7v10',
  dashboard: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  board: 'M3 4h18v16H3z M9 4v16 M15 4v16',
  alert: 'M12 3 2.7 20h18.6L12 3z M12 9v5 M12 17h.01',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8 M10 21h4',
  auto: 'm13 2-9 12h7l-1 8 10-12h-7l1-8z',
  key: 'M14 7a5 5 0 1 1 2.5 4.3L9 19H5v-4l3-3h3l1-2 M17 6h.01',
  plus: 'M12 5v14 M5 12h14',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M16 16l5 5',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z',
  chart: 'M4 4v16h16 M8 16v-4 M12 16V7 M16 16v-6',
};

function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const p = document.createElementNS(s.namespaceURI, 'path');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'icon');
  s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', paths[name] || paths.route);
  s.append(p);
  return s;
}

document.querySelectorAll('[data-icon]').forEach(x => x.append(icon(x.dataset.icon)));

const nav = [
  ['dashboard', 'Painel principal', 'dashboard'],
  ['board', 'Kanban de repasses', 'board'],
  ['alerts', 'Alertas', 'alert'],
  ['notifications', 'Notificações', 'bell'],
  ['automations', 'Automações', 'auto'],
  ['access', 'Acessos', 'key'],
];

const node = (tag, txt, cl) => {
  const n = document.createElement(tag);
  if (txt != null) n.textContent = txt;
  if (cl) n.className = cl;
  return n;
};
const form = f => Object.fromEntries(new FormData(f));
const info = t => (who ? $('status') : $('loginStatus')).textContent = t;
const fmt = d => new Date(d).toLocaleString('pt-BR', {timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short'});
const day = d => (d ? d.split('-').reverse().join('/') : 'Sem prazo');
const opts = (sel, items) => {
  items.forEach(x => {
    const o = node('option', x);
    o.value = x;
    sel.append(o);
  });
};
const read = (k, d) => {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? d;
  } catch {
    return d;
  }
};
const save = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};
const readSessionKey = () => {
  try {
    return sessionStorage.getItem('p3-session-key') || '';
  } catch {
    return '';
  }
};
const saveSessionKey = v => {
  try {
    if (v) sessionStorage.setItem('p3-session-key', v);
    else sessionStorage.removeItem('p3-session-key');
  } catch {}
};

const sk = k => 'p3-ui-v2:' + who + ':' + k;

let key = '';
let who = '';
let page = 1;
let filter = {};
let focused = null;
let generation = 0;
let boardSeq = 0;
let view = 'dashboard';
let settings = {};
let seen = new Set();
let inbox = [];
let previousEvents = null;
let priorRisk = null;
let lastCheck = '';
let busy = false;
let timer;
let sse = null;
let dashboardData = null;
let detailData = null;
let demo = false;

const makeBtn = (label, fn, cl = 'btn') => {
  const b = node('button', label, cl);
  b.type = 'button';
  b.onclick = handle(fn);
  return b;
};

function setTheme(mode) {
  document.documentElement.dataset.theme = mode;
  $('theme').setAttribute('aria-pressed', String(mode === 'dark'));
  save('p3-ui-v5:theme', mode);
}
setTheme(read('p3-ui-v5:theme', 'dark') === 'dark' ? 'dark' : 'light');
$('theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');

function toast(msg) {
  const x = $('toast');
  x.textContent = msg;
  x.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => {
    x.hidden = true;
  }, 5200);
}

const connection = (s, c) => {
  $('connection').textContent = s;
  $('connection').dataset.state = c;
};

async function api(path, body, methodOverride) {
  const method = methodOverride || (body !== undefined ? 'POST' : 'GET');
  const r = await fetch('/api' + path, {
    method,
    headers: {
      ...(key ? {'X-Ponte-Key': key} : {}),
      ...(body !== undefined ? {'content-type': 'application/json'} : {}),
    },
    ...(body !== undefined ? {body: JSON.stringify(body)} : {}),
  });
  let j;
  try {
    j = await r.json();
  } catch {
    throw Error('Não foi possível acessar a Ponte nesta sessão.');
  }
  if (!r.ok) throw Error(j.error || 'Não foi possível concluir.');
  return j;
}

function handle(fn, err = info) {
  return async e => {
    e?.preventDefault();
    try {
      await fn(e);
    } catch (x) {
      err(x.message);
    }
  };
}

function renderNav() {
  const w = $('railNav');
  w.replaceChildren();
  nav.forEach(([v, title, i]) => {
    if (v === 'access' && who !== 'ADMIN') return;
    if (v === 'alerts' || v === 'access') {
      w.append(node('span', v === 'alerts' ? 'Acompanhamento' : 'Governança', 'nav-label'));
    }
    const b = makeBtn('', () => go(v), 'nav-key');
    b.append(icon(i), node('span', title));
    b.dataset.nav = v;
    w.append(b);
  });
}

function go(v) {
  if (demo && v !== 'dashboard') setDemo(false);
  if (!nav.some(x => x[0] === v) || (v === 'access' && who !== 'ADMIN')) return;
  if (v !== view && view === 'access') {
    $('keyValue').value = '';
    $('keyOut').hidden = true;
  }
  view = v;
  document.querySelectorAll('[data-view]').forEach(x => (x.hidden = x.id !== 'pv-' + v));
  document.querySelectorAll('[data-nav]').forEach(x => {
    if (x.dataset.nav === v) x.setAttribute('aria-current', 'page');
    else x.removeAttribute('aria-current');
  });
  if (v === 'board') return loadBoard();
  if (v === 'access') return showKeys();
  if (v === 'notifications') return updateFeed();
  if (v === 'dashboard' || v === 'alerts') return refresh(false);
}

const phase = s => {
  if (s === 'comentario') return 'Comentário';
  if (s === 'atualizado') return 'Metadados atualizados';
  return stageNames[stages.indexOf(s)] || s;
};

function connectSse() {
  if (sse) {
    sse.close();
    sse = null;
  }
  if (typeof EventSource === 'undefined' || !who) return;
  try {
    sse = new EventSource('/api/local/events');
    sse.addEventListener('update', async () => {
      if (!who || !settings.autoPoll || busy) return;
      await refresh(true);
      if (who && view === 'board' && !$('detail').open && !$('new').open) {
        try {
          await loadBoard();
        } catch {}
      }
    });
    sse.onerror = () => {
      if (sse) {
        sse.close();
        sse = null;
      }
    };
  } catch {}
}

async function start(k) {
  const startGen = ++generation;
  key = k;
  let data;
  try {
    data = await api('/session');
  } catch (e) {
    if (startGen === generation) {
      key = '';
      saveSessionKey('');
    }
    throw e;
  }
  if (startGen !== generation) return;
  saveSessionKey(k);
  who = data.role;
  document.body.dataset.operation = who.toLowerCase();
  filter = {};
  page = 1;
  previousEvents = null;
  priorRisk = null;
  lastCheck = '';
  dashboardData = null;
  detailData = null;
  demo = false;
  $('demoMode').setAttribute('aria-pressed', 'false');
  $('demoMode').textContent = 'Ver exemplo preenchido';
  $('demoFlag').hidden = true;
  $('commandBoard').lastChild.textContent = ' Abrir Kanban';
  $('urgent').replaceChildren(node('p', 'Consultando os repasses visíveis…', 'empty'));
  $('urgent').setAttribute('aria-busy', 'true');
  inbox = [];
  seen = new Set(read(sk('seen'), []));
  settings = {autoPoll: true, autoEvents: true, autoRisk: true, ...read(sk('auto'), {})};
  for (const id of ['autoPoll', 'autoEvents', 'autoRisk']) $(id).checked = settings[id];
  $('who').textContent = who === 'ADMIN' ? 'Visão de Marcelo' : who;
  $('loginMain').hidden = true;
  $('app').hidden = false;
  $('newBtn').hidden = who === 'ADMIN';
  $('filter').elements.view.disabled = who === 'ADMIN';
  const d = $('newForm').elements.destination;
  d.replaceChildren();
  opts(d, teams.filter(x => x !== who));
  $('code').value = '';
  $('loginStatus').textContent = '';
  renderNav();
  connectSse();
  await go('dashboard');
}

function metric(value, title, cl, criteria) {
  const b = makeBtn('', () => openBoard(criteria), 'metric ' + cl);
  b.append(node('strong', value ?? '—', 'num'), node('span', title));
  return b;
}

function chart(el, list, max, criteria) {
  el.replaceChildren(
    ...list.map((a, i) => {
      const row = node('div', null, 'chartline ' + (a.tone || tones[i % tones.length]));
      const p = node('progress');
      const lab = criteria?.(a);
      if (lab) row.append(makeBtn(a.label, () => openBoard(lab), ''));
      else row.append(node('span', a.label));
      p.max = max || 1;
      p.value = a.total;
      p.setAttribute('aria-label', a.label + ': ' + a.total);
      row.append(p, node('strong', a.total));
      return row;
    })
  );
}

function actionRows(r, el) {
  el.replaceChildren(
    ...Object.entries(labels).map(([k, [name, description, color]]) => {
      const z = node('div', null, 'action-row ' + color);
      const body = node('div');
      body.append(node('strong', name + ' · ' + (r[k] ?? '—')), node('small', description));
      z.append(body, makeBtn('Ver fila', () => openBoard({alert: k})));
      return z;
    })
  );
}

function showOverview(r) {
  for (const [team, id] of [['HYPERION', 'repHyperion'], ['NYX', 'repNyx'], ['MEFESTO', 'repMefesto']]) {
    $(id).textContent = r.teams?.find(x => x.team === team)?.open ?? '—';
  }
  $('mapTotal').textContent = r.blocked ?? '—';
  $('metrics').replaceChildren(
    metric(r.open, 'Em aberto', 'tone-c', {alert: 'open'}),
    metric(r.overdue, 'Vencidos', 'tone-p', {alert: 'overdue'}),
    metric(r.stale, 'Estagnados', 'tone-p', {alert: 'stale'}),
    metric(r.dueSoon, 'A vencer', 'tone-a', {alert: 'dueSoon'}),
    metric(r.notStarted, 'Não iniciados', 'tone-v', {alert: 'notStarted'})
  );
  const buckets = r.dueBuckets || [];
  const keys = {
    'Sem prazo': {alert: 'noDue'},
    Vencidas: {alert: 'overdue'},
    Hoje: {alert: 'today'},
    'Próximos 3 dias': {alert: 'upcoming'},
    Depois: {alert: 'later'},
  };
  chart($('forecast'), buckets, Math.max(...buckets.map(b => b.total), 1), a => keys[a.label]);
  const work = (r.teams || []).map(x => ({label: x.team, total: x.open}));
  chart($('workload'), work, Math.max(...work.map(b => b.total), 1), a => ({account: a.label, alert: 'open'}));
  actionRows(r, $('actions'));
  actionRows(r, $('alertList'));
}

function updateFeed() {
  const unread = inbox.reduce((n, e) => n + !seen.has(e.id), 0);
  $('badge').textContent = String(unread);
  $('bell').setAttribute('aria-label', 'Notificações, ' + unread + ' não lidas');
  for (const [id, list] of [['feed', inbox], ['recent', inbox.slice(0, 3)]]) {
    const el = $(id);
    el.replaceChildren();
    if (!list.length) {
      el.append(node('p', 'Nenhum evento disponível no seu escopo.', 'empty'));
      continue;
    }
    for (const e of list) {
      const box = node('div', null, 'feed-row tone-c' + (!seen.has(e.id) ? ' unread' : ''));
      const body = node('div');
      body.append(node('strong', e.title), node('small', e.actor + ' · ' + phase(e.type) + ' · ' + fmt(e.created)));
      const b = makeBtn('Abrir', async () => {
        await detail(e.card);
        seen.add(e.id);
        save(sk('seen'), [...seen].slice(-250));
        updateFeed();
      });
      b.setAttribute('aria-label', 'Abrir ' + e.title);
      box.append(body, b);
      el.append(box);
    }
  }
  $('readAll').disabled = !unread;
}

async function refresh(notify = false) {
  if (busy || !who) return;
  const seq = generation;
  busy = true;
  try {
    const [o, n, insights] = await Promise.all([api('/overview'), api('/notifications'), api('/insights')]);
    if (seq !== generation) return;
    dashboardData = o;
    detailData = insights;
    if (!demo) {
      showOverview(o);
      showInsights(insights);
    }
    inbox = n.events || [];
    updateFeed();
    const nextSet = new Set(inbox.map(e => e.id));
    const fresh = previousEvents ? inbox.filter(e => !previousEvents.has(e.id) && !seen.has(e.id)) : [];
    const risk = priorRisk && (o.overdue > priorRisk[0] || o.dueSoon > priorRisk[1] || o.stale > priorRisk[2]);
    if (notify && settings.autoEvents && fresh.length) {
      toast(fresh.length === 1 ? 'Novo evento: ' + fresh[0].title : fresh.length + ' novos eventos de repasse.');
    } else if (notify && settings.autoRisk && risk) {
      toast('A fila ganhou novos riscos de prazo ou SLA. Confira os alertas.');
    }
    previousEvents = nextSet;
    priorRisk = [o.overdue, o.dueSoon, o.stale];
    lastCheck = fmt(new Date());
    $('lastCheck').textContent = 'Última atualização: ' + lastCheck + ' BRT';
    connection('Sincronizado', 'ok');
  } catch (e) {
    if (seq === generation) {
      connection('Sem sincronização', 'off');
      info(e.message);
    }
  } finally {
    if (seq === generation) busy = false;
  }
}

function buildBoardParams() {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) {
    if (v !== '' && v != null) params.set(k, String(v));
  }
  if (!filter.stage && !filter.alert) {
    params.set('includeClosed', $('showClosed').checked ? '1' : '0');
  }
  params.set('page', String(page));
  return params;
}

async function openBoard(next) {
  filter = next || {};
  page = 1;
  const f = $('filter');
  f.reset();
  for (const [k, v] of Object.entries(filter)) {
    if (f.elements[k]) f.elements[k].value = v;
  }
  if (filter.stage === 'encerrado') $('showClosed').checked = true;
  const routed = !!(filter.origin && filter.destination);
  $('routeFilter').hidden = !routed;
  $('routeFilterText').textContent = routed ? filter.origin + ' → ' + filter.destination : '';
  return go('board');
}

$('clearRoute').onclick = handle(() => {
  const {origin, destination, ...next} = form($('filter'));
  return openBoard(next);
});

async function loadBoard() {
  const seq = generation;
  const mine = ++boardSeq;
  const r = await api('/cards?' + buildBoardParams().toString());
  if (seq !== generation || mine !== boardSeq) return;
  const statsMap = new Map((r.stats || []).map(x => [x.status, x.total]));
  const bd = $('board');
  bd.replaceChildren();
  const hideClosed = !$('showClosed').checked && filter.stage !== 'encerrado';

  for (const [i, s] of stages.entries()) {
    if (filter.stage && s !== filter.stage) continue;
    if (s === 'encerrado' && (hideClosed || ['open', 'overdue', 'dueSoon', 'stale', 'noDue', 'today', 'upcoming', 'later'].includes(filter.alert))) continue;
    const lane = node('section', null, 'lane ' + tones[i] + (filter.stage ? ' one' : ''));
    const h = node('div', null, 'lane-title');
    const items = r.cards.filter(c => c.status === s);
    const totalInScope = statsMap.get(s) ?? 0;
    const countLabel = items.length === totalInScope ? String(items.length) : `${items.length} / ${totalInScope}`;
    h.append(node('h3', stageNames[i]), node('span', countLabel, 'pill num'));
    lane.append(h);
    if (!items.length) lane.append(node('p', 'Sem cartões nesta página.', 'empty'));
    for (const c of items) {
      const a = node('article', null, 'task');
      const tags = node('div', null, 'row');
      tags.append(node('span', c.priority, 'chip ' + (/P[01]/.test(c.priority) ? 'tone-p' : 'tone-v')), node('small', c.kind));
      const foot = node('div', null, 'task-foot');
      const whoLabel = node('span', null, 'task-field');
      const dueLabel = node('span', null, 'task-field');
      whoLabel.append(node('small', 'Responsável'), node('b', c.assignee || 'A definir'));
      dueLabel.append(node('small', 'Prazo'), node('b', day(c.due)));
      foot.append(whoLabel, dueLabel);
      a.append(tags, node('h4', c.title), node('p', c.origin + ' → ' + c.destination, 'task-route'), node('p', c.reference, 'task-ref'), foot);
      const ob = makeBtn('Abrir repasse', () => detail(c.id));
      ob.setAttribute('aria-label', 'Abrir repasse ' + c.title);
      a.append(ob);
      lane.append(a);
    }
    bd.append(lane);
  }
  $('prev').disabled = page <= 1;
  $('next').disabled = !r.hasMore;
  $('page').textContent = 'Página ' + page + ' · exibido / total no escopo';
}

function buildHandoffMarkdown(c, events = []) {
  const evList = (c.evidences || []).map(e => `- [${e.label || 'Evidência'}](${e.url})`).join('\n');
  const lastEvent = events[0] ? `${fmt(events[0].created)} · ${events[0].actor} · ${phase(events[0].type)}: ${events[0].detail}` : '—';
  return [
    `### Handoff ${c.reference} (${c.id})`,
    `- **Rota:** ${c.origin} → ${c.destination}`,
    `- **Etapa:** ${phase(c.status)} | **Prioridade:** ${c.priority} | **Tipo:** ${c.kind}`,
    `- **Responsável:** ${c.assignee || 'A definir'} | **Prazo:** ${day(c.due)}`,
    `- **Título:** ${c.title}`,
    `- **Ação esperada:** ${c.action}`,
    evList ? `- **Evidências:**\n${evList}` : '',
    `- **Último evento:** ${lastEvent}`,
  ]
    .filter(Boolean)
    .join('\n');
}

async function detail(id) {
  const seq = generation;
  const r = await api('/cards/' + id);
  if (seq !== generation) return;
  const c = r.card;
  focused = {card: c, events: r.events};
  $('detailTitle').textContent = c.title;
  const el = $('detailBody');
  el.replaceChildren(
    node('p', c.origin + ' → ' + c.destination + ' · ' + phase(c.status) + ' · ' + c.priority, 'subtitle'),
    node('p', 'ID: ' + c.id + ' · Origem: ' + c.reference + ' · v' + c.version, 'meta'),
    node('p', 'Responsável: ' + (c.assignee || 'a definir') + ' · Prazo: ' + day(c.due), 'meta'),
    node('p', c.action)
  );
  const evs = c.evidences || (c.evidence ? [{label: 'Abrir evidência', url: c.evidence}] : []);
  if (evs.length) {
    const evWrap = node('div', null, 'evidence-list');
    for (const item of evs) {
      const a = node('a', item.label || 'Abrir evidência', 'pill');
      a.href = item.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      evWrap.append(a);
    }
    el.append(evWrap);
  }

  el.append(node('h3', 'Histórico do repasse'));
  const evt = node('div', null, 'events');
  for (const e of r.events) {
    const ev = node('div', null, 'event');
    ev.append(node('strong', fmt(e.created) + ' · ' + e.actor + ' · ' + phase(e.type)), node('p', e.detail));
    evt.append(ev);
  }
  el.append(evt);

  const allowed =
    who === c.destination
      ? {
          enviado: ['recebido'],
          recebido: ['em tratamento', 'bloqueado', 'devolvido'],
          'em tratamento': ['bloqueado', 'devolvido'],
          bloqueado: ['em tratamento', 'devolvido'],
        }[c.status] || []
      : who === c.origin && c.status === 'devolvido'
        ? ['encerrado', 'enviado']
        : [];

  const f = $('moveForm');
  f.reset();
  f.hidden = !allowed.length;
  f.elements.status.replaceChildren();
  for (const s of allowed) {
    const o = node('option', phase(s));
    o.value = s;
    f.elements.status.append(o);
  }
  f.elements.assignee.value = c.assignee || '';

  const cf = $('commentForm');
  cf.reset();
  cf.hidden = false;

  const ew = $('editWrap');
  const ef = $('editForm');
  ef.reset();
  ew.open = false;
  ew.hidden = c.status === 'encerrado';
  ef.elements.priority.value = c.priority;
  ef.elements.due.value = c.due || '';
  ef.elements.assignee.value = c.assignee || '';

  $('copyHandoff').hidden = false;
  $('detailErr').textContent = '';
  if (!$('detail').open) $('detail').showModal();
}

async function showKeys() {
  const r = await api('/keys');
  const graceMap = new Map((r.grace || []).map(g => [g.role, g.expires]));
  $('keys').replaceChildren(
    ...teams.map(t => {
      const a = r.keys.find(k => k.role === t);
      const g = graceMap.get(t);
      const baseText = t + ': ' + (a && a.expires > Date.now() ? 'ativo até ' + fmt(a.expires) : 'sem acesso ativo');
      const graceText = g && g > Date.now() ? ' (chave anterior em graça até ' + fmt(g) + ')' : '';
      return node('p', baseText + graceText);
    })
  );
  const auditEl = $('accessAudit');
  auditEl.replaceChildren();
  const logs = r.audit || [];
  if (!logs.length) {
    auditEl.append(node('p', 'Nenhum registro de emissão ou revogação ainda.', 'empty'));
    return;
  }
  for (const item of logs) {
    const row = node('div', null, 'feed-row');
    const body = node('div');
    body.append(node('strong', `${item.role} · ${item.action.toUpperCase()}`), node('small', `${fmt(item.created)} · ${item.actor} · ${item.detail}`));
    row.append(body);
    auditEl.append(row);
  }
}

opts($('filter').elements.stage, stages);
opts($('filter').elements.account, teams);
opts($('filter').elements.kind, kinds);

$('loginForm').onsubmit = handle(async () => start($('code').value.trim()));
$('filter').onsubmit = handle(async () => openBoard(form($('filter'))));
$('showClosed').onchange = handle(async () => {
  page = 1;
  await loadBoard();
});
$('quickSearch').onsubmit = handle(() => openBoard({q: form($('quickSearch')).q}));
$('prev').onclick = handle(async () => {
  page--;
  await loadBoard();
});
$('next').onclick = handle(async () => {
  page++;
  await loadBoard();
});
$('bell').onclick = handle(() => go('notifications'));
$('seeInbox').onclick = $('bell').onclick;
$('readAll').onclick = () => {
  inbox.forEach(e => seen.add(e.id));
  save(sk('seen'), [...seen].slice(-250));
  updateFeed();
};

for (const id of ['autoPoll', 'autoEvents', 'autoRisk']) {
  $(id).onchange = () => {
    settings[id] = $(id).checked;
    save(sk('auto'), settings);
    toast('Preferência salva neste navegador.');
  };
}
$('forceRefresh').onclick = handle(async () => {
  await refresh(false);
  if (view === 'board') await loadBoard();
  toast('Dados atualizados.');
});

$('applyTemplate').onclick = () => {
  const kind = $('newKind').value;
  const tpl = actionTemplates[kind] || actionTemplates.Outro;
  const field = $('newForm').elements.action;
  if (!field.value.trim() || confirm('Substituir o texto atual pelo modelo de ' + kind + '?')) {
    field.value = tpl;
    field.focus();
  }
};

$('newBtn').onclick = () => {
  $('newErr').textContent = '';
  $('new').showModal();
};
$('closeNew').onclick = () => $('new').close();
$('closeDetail').onclick = () => $('detail').close();
$('closeProfile').onclick = () => $('profile').close();
$('openImport').onclick = () => {
  $('importErr').textContent = '';
  $('importDialog').showModal();
};
$('closeImport').onclick = () => $('importDialog').close();

$('newForm').onsubmit = handle(
  async () => {
    const f = $('newForm');
    const raw = form(f);
    const extras = (raw.extraEvidences || '')
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean)
      .map((url, idx) => ({label: `Evidência ${idx + 2}`, url}));
    delete raw.extraEvidences;
    if (extras.length) raw.evidences = extras;
    const x = await api('/cards', raw);
    f.reset();
    $('new').close();
    await refresh(false);
    if (view === 'board') await loadBoard();
    await detail(x.id);
    toast(x.reused ? 'Repasse existente aberto.' : 'Repasse registrado.');
  },
  t => ($('newErr').textContent = t)
);

$('moveForm').onsubmit = handle(
  async () => {
    const c = focused.card;
    const f = $('moveForm');
    await api('/cards/' + c.id, {...form(f), version: c.version});
    await detail(c.id);
    await refresh(false);
    if (view === 'board') await loadBoard();
    toast('Etapa registrada.');
  },
  t => ($('detailErr').textContent = t)
);

$('commentForm').onsubmit = handle(
  async () => {
    const c = focused.card;
    const f = $('commentForm');
    await api('/cards/' + c.id + '/comments', {...form(f), version: c.version});
    await detail(c.id);
    await refresh(false);
    if (view === 'board') await loadBoard();
    toast('Comentário registrado na timeline.');
  },
  t => ($('detailErr').textContent = t)
);

$('editForm').onsubmit = handle(
  async () => {
    const c = focused.card;
    const f = $('editForm');
    const payload = {...form(f), version: c.version};
    if (!payload.evidence) delete payload.evidence;
    if (!payload.note) delete payload.note;
    await api('/cards/' + c.id, payload, 'PATCH');
    await detail(c.id);
    await refresh(false);
    if (view === 'board') await loadBoard();
    toast('Metadados atualizados com auditoria.');
  },
  t => ($('detailErr').textContent = t)
);

$('copyHandoff').onclick = handle(async () => {
  if (!focused?.card) return;
  const md = buildHandoffMarkdown(focused.card, focused.events);
  await navigator.clipboard.writeText(md);
  toast('Handoff copiado em Markdown.');
});

$('importForm').onsubmit = handle(
  async () => {
    const txt = $('importForm').elements.payload.value.trim();
    let cards;
    try {
      const parsed = JSON.parse(txt);
      cards = Array.isArray(parsed) ? parsed : parsed.cards;
      if (!Array.isArray(cards)) throw 0;
    } catch {
      throw Error('Informe um array JSON válido de repasses.');
    }
    const res = await api('/cards/import', {cards});
    $('importForm').reset();
    $('importDialog').close();
    await refresh(false);
    await loadBoard();
    toast(`Lote processado: ${res.created} criados, ${res.reused} reutilizados, ${res.conflicts.length} conflitos, ${res.errors.length} erros.`);
  },
  t => ($('importErr').textContent = t)
);

async function downloadFile(urlPath, fallbackName) {
  const r = await fetch(urlPath, {headers: key ? {'X-Ponte-Key': key} : {}});
  if (!r.ok) {
    let msg = 'Não foi possível exportar.';
    try {
      msg = (await r.json()).error || msg;
    } catch {}
    throw Error(msg);
  }
  const blob = await r.blob();
  const cd = r.headers.get('content-disposition') || '';
  const match = cd.match(/filename="([^"]+)"/);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = match ? match[1] : fallbackName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

$('exportCsv').onclick = handle(async () => {
  const params = buildBoardParams();
  params.set('format', 'csv');
  await downloadFile('/api/export?' + params.toString(), 'ponte-repasses.csv');
  toast('CSV exportado.');
});

$('exportJson').onclick = handle(async () => {
  const params = buildBoardParams();
  params.set('format', 'json');
  await downloadFile('/api/export?' + params.toString(), 'ponte-repasses.json');
  toast('JSON exportado.');
});

$('localBackup').onclick = handle(async () => {
  await downloadFile('/api/local/backup', 'ponte-backup.sqlite');
  toast('Backup SQLite baixado com segurança (VACUUM INTO).');
});

$('keyForm').onsubmit = handle(async e => {
  const p = form($('keyForm'));
  const rev = e.submitter.value === 'revoke';
  if (!confirm((rev ? 'Revogar acesso de ' : 'Gerar/rotacionar o acesso de ') + p.role + '?')) return;
  const k = await api('/keys', {...p, revoke: rev, immediate: Boolean(p.immediate)});
  $('keyValue').value = k.key || '';
  $('keyValue').type = 'password';
  $('keyOut').hidden = !k.key;
  await showKeys();
  toast(rev ? 'Acesso revogado.' : 'Nova chave gerada.');
});

$('reveal').onclick = () => {
  $('keyValue').type = $('keyValue').type === 'password' ? 'text' : 'password';
};
$('copyKey').onclick = handle(async () => {
  if (!$('keyValue').value) return;
  await navigator.clipboard.writeText($('keyValue').value);
  toast('Código copiado para a área de transferência.');
});

$('exit').onclick = () => {
  generation++;
  busy = false;
  if (sse) {
    sse.close();
    sse = null;
  }
  key = '';
  who = '';
  saveSessionKey('');
  delete document.body.dataset.operation;
  focused = null;
  inbox = [];
  seen.clear();
  previousEvents = null;
  priorRisk = null;
  filter = {};
  view = 'dashboard';
  for (const id of ['newForm', 'filter', 'quickSearch', 'moveForm', 'commentForm', 'editForm', 'keyForm', 'importForm']) {
    $(id)?.reset();
  }
  for (const id of ['new', 'detail', 'profile', 'importDialog']) {
    if ($(id)?.open) $(id).close();
  }
  dashboardData = null;
  detailData = null;
  demo = false;
  $('demoFlag').hidden = true;
  $('mapTotal').textContent = '—';
  $('lastMovement').textContent = 'Buscando último movimento…';
  $('dataScope').textContent = 'Dados locais';
  $('routeMeta').textContent = 'Escopo atual';
  for (const id of [
    'detailBody', 'board', 'metrics', 'forecast', 'actions', 'workload', 'recent', 'alertList',
    'feed', 'keys', 'accessAudit', 'who', 'lastCheck', 'status', 'toast', 'detailTitle',
    'detailErr', 'newErr', 'badge', 'urgent', 'priorityCount', 'routes', 'flowweek', 'ages', 'ageNote', 'lanePressure',
  ]) {
    $(id)?.replaceChildren();
  }
  $('keyValue').value = '';
  $('keyValue').type = 'password';
  $('keyOut').hidden = true;
  $('toast').hidden = true;
  $('app').hidden = true;
  $('loginMain').hidden = false;
  $('loginStatus').textContent = 'Sessão encerrada nesta aba.';
  $('code').focus();
};

document.addEventListener('keydown', e => {
  if (!who || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = document.activeElement?.tagName;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
  if (e.key === '/') {
    e.preventDefault();
    $('quickSearch').elements.q.focus();
  } else if (e.key.toLowerCase() === 'n' && who !== 'ADMIN') {
    e.preventDefault();
    $('newBtn').click();
  } else if (e.key.toLowerCase() === 'r') {
    e.preventDefault();
    $('forceRefresh').click();
  }
});

setInterval(async () => {
  if (who && settings.autoPoll && document.visibilityState === 'visible' && !busy) {
    await refresh(true);
    if (who && view === 'board' && !$('detail').open && !$('new').open) {
      try {
        await loadBoard();
      } catch (e) {
        info(e.message);
      }
    }
  }
}, 20000);

const renderAge = x => (x == null ? 'Sem dados' : x < 24 ? Math.round(x) + ' h' : (Math.round(x / 2.4) / 10).toLocaleString('pt-BR') + ' d');
const actionVerb = {
  enviado: 'Confirmar recebimento',
  recebido: 'Definir responsável',
  'em tratamento': 'Registrar avanço',
  bloqueado: 'Identificar destrave',
  devolvido: 'Conferir devolutiva',
};
const routeModes = [
  ['NYX', 'HYPERION'],
  ['NYX', 'MEFESTO'],
  ['HYPERION', 'NYX'],
  ['HYPERION', 'MEFESTO'],
  ['MEFESTO', 'NYX'],
  ['MEFESTO', 'HYPERION'],
];
const sampleCards = [
  ['DEMO-104', 'Evidência do teste de regressão', 'HYPERION', 'NYX', 'bloqueado', 'P0', 'Coordenação da NYX', -1, 68, 'Identificar o requisito que bloqueia a validação e nomear quem pode destravar.'],
  ['DEMO-118', 'Devolutiva da revisão de acesso', 'NYX', 'MEFESTO', 'devolvido', 'P1', 'Coordenação da NYX', 0, 23, 'Validar a evidência devolvida e encerrar somente se o aceite estiver completo.'],
  ['DEMO-123', 'Revisão do pacote de correções', 'MEFESTO', 'NYX', 'recebido', 'P1', '', 1, 16, 'Definir responsável pela análise antes que o prazo vença.'],
  ['DEMO-127', 'Dependências para o próximo lote', 'NYX', 'HYPERION', 'enviado', 'P2', '', 2, 8, 'Confirmar o recebimento antes de assumir prazo de execução.'],
];
const dateLocal = k => new Date(Date.now() + k * 86400000 - 3 * 3600000).toISOString().slice(0, 10);

function sample() {
  const o = {
    open: 8,
    blocked: 2,
    overdue: 1,
    stale: 2,
    dueSoon: 3,
    notStarted: 3,
    noDue: 2,
    dueBuckets: [
      {label: 'Sem prazo', total: 2},
      {label: 'Vencidas', total: 1},
      {label: 'Hoje', total: 1},
      {label: 'Próximos 3 dias', total: 2},
      {label: 'Depois', total: 2},
    ],
    teams: [
      {team: 'NYX', open: 7},
      {team: 'HYPERION', open: 5},
      {team: 'MEFESTO', open: 4},
    ],
  };
  const a = {
    asOf: new Date().toISOString(),
    totalOpen: 8,
    criticalOpen: 3,
    unassigned: 3,
    readyToClose: 1,
    averageAgeHours: 31,
    oldestAgeHours: 68,
    ageSample: 8,
    urgent: sampleCards.map(([id, title, origin, destination, status, priority, assignee, due, ageHours, nextAction]) => ({
      id,
      title,
      reference: id,
      origin,
      destination,
      status,
      priority,
      assignee,
      due: dateLocal(due),
      ageHours,
      nextAction,
    })),
    lanes: stages.map((stage, i) => ({stage, count: [2, 1, 2, 2, 1, 4][i]})),
    routes: routeModes.map(([origin, destination], i) => ({origin, destination, open: [2, 1, 2, 1, 2, 0][i], blocked: [1, 0, 1, 0, 0, 0][i]})),
    throughput: [0, 1, 2, 3, 4, 5, 6].map(x => ({date: dateLocal(x - 6), opened: [1, 1, 3, 0, 2, 1, 3][x], closed: [0, 1, 1, 0, 1, 0, 1][x]})),
    lastActivity: null,
  };
  return [o, a];
}

function demoDetail(e) {
  focused = null;
  $('moveForm').hidden = true;
  $('commentForm').hidden = true;
  $('editWrap').hidden = true;
  $('copyHandoff').hidden = true;
  $('detailTitle').textContent = e.title;
  $('detailBody').replaceChildren(
    node('p', 'EXEMPLO · sem vínculo com a operação', 'subtitle'),
    node('p', e.reference + ' · ' + e.origin + ' → ' + e.destination + ' · ' + phase(e.status)),
    node('p', 'Responsável: ' + (e.assignee || 'a definir') + ' · Prazo ilustrativo: ' + day(e.due), 'meta'),
    node('h3', 'Próximo passo sugerido'),
    node('p', e.nextAction)
  );
  $('detailErr').textContent = '';
  $('detail').showModal();
}

function setDemo(on) {
  demo = on;
  $('demoMode').setAttribute('aria-pressed', String(on));
  $('demoMode').textContent = on ? 'Voltar aos dados reais' : 'Ver exemplo preenchido';
  $('demoFlag').hidden = !on;
  $('commandBoard').lastChild.textContent = on ? ' Abrir Kanban real' : ' Abrir Kanban';
  if (on) {
    const [o, q] = sample();
    showOverview(o);
    showInsights(q);
    return;
  }
  if (dashboardData) showOverview(dashboardData);
  if (detailData) showInsights(detailData);
}

function graphWeek(rows) {
  const wrap = $('flowweek');
  wrap.replaceChildren();
  const max = Math.max(1, ...rows.flatMap(r => [r.opened, r.closed]));
  let opened = 0;
  let closed = 0;
  for (const r of rows) {
    opened += r.opened;
    closed += r.closed;
    const d = node('div', null, 'flowday');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 32 65');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', day(r.date) + ': ' + r.opened + ' entradas, ' + r.closed + ' encerramentos');
    for (const [n, x, c] of [[r.opened, 3, 'b-open'], [r.closed, 17, 'b-closed']]) {
      const z = document.createElementNS(svg.namespaceURI, 'rect');
      const h = n ? Math.max(4, (57 * n) / max) : 1;
      for (const [k, v] of Object.entries({x, y: 62 - h, width: 11, height: h, rx: 2, class: c})) z.setAttribute(k, v);
      svg.append(z);
    }
    const time = node('time', day(r.date).slice(0, 5));
    time.dateTime = r.date;
    d.append(svg, time);
    wrap.append(d);
  }
  const tot = node('p', opened + (opened === 1 ? ' entrada' : ' entradas') + ' · ' + closed + (closed === 1 ? ' encerramento' : ' encerramentos') + ' no período', 'meta');
  tot.classList.add('flowTotal');
  wrap.append(tot);
}

function drawUrgent(a) {
  const u = $('urgent');
  u.setAttribute('aria-busy', 'false');
  u.replaceChildren();
  $('priorityCount').textContent = String(a.urgent.length) + ' em destaque';
  if (!a.urgent.length) {
    const m = node('div', null, 'info-empty');
    m.append(
      node('strong', a.totalOpen === 0 ? 'Nenhum repasse em aberto neste ambiente' : 'Sem prioridades críticas na sua fila'),
      node(
        'p',
        a.totalOpen === 0
          ? 'Esta base começa vazia. Use o exemplo preenchido para explorar a fila ou importe um lote no Kanban.'
          : 'A fila não tem urgências sinalizadas. Os demais repasses continuam no Kanban.'
      )
    );
    m.append(makeBtn(a.totalOpen === 0 ? 'Explorar exemplo preenchido' : 'Consultar o Kanban', () => (a.totalOpen === 0 ? setDemo(true) : openBoard({}))));
    u.append(m);
    return;
  }
  for (const e of a.urgent) {
    const row = makeBtn('', () => (demo ? demoDetail(e) : detail(e.id)), 'triage-item');
    const a1 = node('span');
    const a2 = node('span', null, 'suggest');
    const a3 = node('span', null, 'next-date');
    const tags = node('span', null, 'row');
    tags.append(
      node('span', e.priority, 'chip ' + (['P0', 'P1'].includes(e.priority) ? 'tone-p' : 'tone-v')),
      node('span', phase(e.status), 'chip ' + (e.status === 'bloqueado' ? 'tone-p' : 'tone-c'))
    );
    a1.append(tags, node('strong', e.title), node('small', e.reference + ' · ' + e.origin + ' → ' + e.destination));
    a2.append(node('span', e.nextAction || actionVerb[e.status] || 'Abrir e conferir'), node('small', 'Dono: ' + (e.assignee || 'a definir')));
    a3.append(node('small', e.due ? day(e.due) : 'Sem prazo'), node('small', e.ageHours == null ? '' : renderAge(e.ageHours) + ' aberto'));
    row.setAttribute('aria-label', 'Abrir prioridade ' + e.title);
    row.append(a1, a2, a3);
    u.append(row);
  }
}

function showInsights(a) {
  $('dataScope').textContent = demo ? 'Dados ilustrativos' : 'Dados reais';
  $('lastMovement').textContent = demo
    ? 'Sem conexão com a operação'
    : a.lastActivity
      ? 'Último movimento: ' + fmt(a.lastActivity) + ' BRT'
      : 'Ainda sem movimento registrado';
  drawUrgent(a);
  graphWeek(a.throughput);
  $('ages').replaceChildren(
    ...[
      [renderAge(a.averageAgeHours), 'Idade média', 'tone-c'],
      [renderAge(a.oldestAgeHours), 'Mais antigo', 'tone-p'],
      [a.readyToClose, 'A conferir', 'tone-v'],
    ].map(([v, name, cl]) => {
      const q = node('div', null, 'age-cell ' + cl);
      q.append(node('strong', v), node('span', name));
      return q;
    })
  );
  $('ageNote').textContent =
    (a.ageSample ? a.ageSample + (a.ageSample === 1 ? ' repasse com data inicial registrada. ' : ' repasses com data inicial registrada. ') : 'Sem base para estimar duração. ') +
    a.unassigned +
    ' sem responsável · ' +
    a.criticalOpen +
    ' P0/P1.';
  const lanes = a.lanes.filter(x => x.stage !== 'encerrado').map((x, i) => ({label: phase(x.stage), total: x.count, stage: x.stage, tone: tones[i]}));
  chart($('lanePressure'), lanes, Math.max(1, ...lanes.map(x => x.total)), x => ({stage: x.stage}));

  const rr = $('routes');
  rr.replaceChildren();
  const active = a.routes.filter(x => x.open > 0).length;
  $('routeMeta').textContent = active + (active === 1 ? ' rota com repasses' : ' rotas com repasses');
  const teamTone = {NYX: 'route-v', HYPERION: 'route-c', MEFESTO: 'route-p'};
  const teamName = {NYX: 'Nyx', HYPERION: 'Hyperion', MEFESTO: 'Mefesto'};
  for (const x of a.routes) {
    const br = makeBtn('', () => openBoard({origin: x.origin, destination: x.destination, alert: 'open'}), 'route-row route-ticket ' + teamTone[x.origin]);
    const pair = node('span', null, 'ticket-pair');
    const from = node('span', null, 'ticket-end ' + teamTone[x.origin]);
    const to = node('span', null, 'ticket-end ' + teamTone[x.destination]);
    from.append(node('small', 'Origem'), node('strong', teamName[x.origin]));
    to.append(node('small', 'Destino'), node('strong', teamName[x.destination]));
    pair.append(from, icon('route'), to);
    const measures = node('span', null, 'ticket-measures');
    const open = node('span');
    const blocked = node('span', null, x.blocked ? 'ticket-risk' : '');
    open.append(node('b', x.open, 'num'), node('small', 'Em aberto'));
    blocked.append(node('b', x.blocked, 'num'), node('small', 'Bloqueados'));
    measures.append(open, blocked);
    br.setAttribute('aria-label', x.origin + ' para ' + x.destination + ', ' + x.open + ' em aberto, ' + x.blocked + (x.blocked === 1 ? ' bloqueado' : ' bloqueados'));
    br.append(pair, measures);
    rr.append(br);
  }
}

const commanders = {
  HYPERION: {id: '000', operation: 'Execução', title: 'Comandante executivo global', coord: '00 ASTRA', description: 'Coordena as missões, distribui a execução com Astra e envia as evidências para revisão.'},
  NYX: {id: '001', operation: 'Auditoria', title: 'Comandante global de auditoria', coord: '01 ÓRIA', description: 'Conduz auditorias independentes com Ória, esclarece ressalvas e verifica as correções.'},
  MEFESTO: {id: 'M00', operation: 'Recuperação de PRs', title: 'Comando do passivo', coord: '', description: 'Coordena a triagem e a recuperação de PRs no seu espaço, com auditoria independente.'},
};

function showProfile(team) {
  const d = commanders[team];
  const box = $('profile');
  const body = $('profileBody');
  if (!d) return;
  box.className = 'team-' + team.toLowerCase();
  $('profileTitle').textContent = team;
  const person = node('section', null, 'profile-person');
  const title = node('div');
  const p = node('i', null, 'commander-portrait');
  p.setAttribute('aria-hidden', 'true');
  title.append(node('code', d.id + ' · ' + d.operation), node('h3', d.title), node('p', d.description));
  if (d.coord) title.append(node('small', 'Coordenação · ' + d.coord, 'meta'));
  person.append(p, title);
  const stats = node('div', null, 'profile-stats');
  const r = demo ? sample()[1] : detailData;
  for (const [label, k] of [['Enviados em aberto', 'origin'], ['Recebidos em aberto', 'destination']]) {
    const slot = node('div');
    slot.append(node('b', r ? String(r.routes.filter(x => x[k] === team).reduce((n, x) => n + x.open, 0)) : '—', 'num'), node('span', label));
    stats.append(slot);
  }
  const actions = node('div', null, 'row profile-actions');
  actions.append(
    makeBtn('Ver repasses no Kanban', async () => {
      box.close();
      await openBoard({account: team, alert: 'open'});
    })
  );
  if (!demo && who !== 'ADMIN' && who !== team) {
    actions.append(
      makeBtn(
        'Novo repasse',
        () => {
          box.close();
          $('newBtn').click();
          $('newForm').elements.destination.value = team;
        },
        'btn primary'
      )
    );
  }
  body.replaceChildren(
    person,
    stats,
    node('p', demo ? 'Dados ilustrativos. O Kanban abre os repasses reais.' : 'Contagens conforme o seu acesso à Ponte 3 Contas.', 'meta'),
    actions
  );
  box.showModal();
}

for (const [id, team] of [['profileHyperion', 'HYPERION'], ['profileNyx', 'NYX'], ['profileMefesto', 'MEFESTO']]) {
  $(id).onclick = handle(() => showProfile(team));
}
$('blockedSignal').onclick = handle(() => openBoard({alert: 'blocked'}));
$('commandBoard').onclick = handle(() => openBoard({}));
const topGo = (target, k) =>
  handle(async () => {
    await go('dashboard');
    for (const id of ['topDashboard', 'topRoutes', 'topPriority']) $(id).removeAttribute('aria-current');
    $(k).setAttribute('aria-current', 'location');
    const el = $(target);
    el.scrollIntoView({block: 'start'});
    el.focus({preventScroll: true});
  });
$('topDashboard').onclick = topGo('conteudo', 'topDashboard');
$('topRoutes').onclick = topGo('routeMatrix', 'topRoutes');
$('topPriority').onclick = topGo('triageBox', 'topPriority');
$('demoMode').onclick = () => setDemo(!demo);

start(readSessionKey()).catch(() => {});
