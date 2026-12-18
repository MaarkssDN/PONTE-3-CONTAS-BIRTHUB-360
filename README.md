# Ponte 3 Contas — BirthHub 360 (V9)

Central privada de repasses rastreáveis entre **HYPERION** (Execução), **NYX** (Auditoria G4) e **MEFESTO** (Recuperação de PRs), acompanhada por **Marcelo (`ADMIN`)**.

## Requisitos
- **Node.js 24+** (usa `node:sqlite` nativo — zero `npm install`, zero Docker, zero API externa).

## Execução Local (Windows / Linux / macOS)

### Windows (1 clique)
Execute `Abrir-Ponte-Local.cmd`, defina uma senha local (mínimo 12 caracteres) e abra `http://127.0.0.1:4318/` (usuário padrão: `marcelo`).

### Terminal
```bash
npm run build
npm test
npm run dev    # prévia com dados sintéticos na porta 5173
```

### Variáveis de Ambiente (Modo Local / Produção)
| Variável | Padrão | Descrição |
| :--- | :--- | :--- |
| `PONTE_LOCAL_PASSWORD` | *(obrigatória)* | Senha do Basic Auth local (mínimo 12 caracteres) |
| `PONTE_LOCAL_USER` | `marcelo` | Usuário do Basic Auth local |
| `PONTE_LOCAL_PORT` | `4318` | Porta HTTP em `127.0.0.1` |
| `PONTE_LOCAL_DATA` | `./dados-locais` | Diretório do SQLite (`ponte.sqlite`) |
| `ADMIN_EMAIL` | `marcelinhomarkss@gmail.com` | E-mail autorizado como `ADMIN` via header autenticado |
| `FRAME_ANCESTORS` | `'none'` | Diretiva `frame-ancestors` da política CSP |

## Arquitetura
- `worker/index.js`: API REST + servidor de assets estáticos com cache imutável (`ETag` + `max-age=31536000`).
- `worker/ui/`: Frontend modular (`index.html`, `styles.css`, `app.js`) no padrão **Neon & Aurora Glass** (Dark/Light, WCAG 2.2 AA).
- `drizzle/`: Migrations SQLite/D1 (`0000_ponte.sql`, `0001_prazo.sql`, `0002_v9_fluxo_governanca.sql`).
- `scripts/build.mjs`: Compila `dist/server/index.js` com assets versionados por hash SHA-256.
- `local/serve.mjs`: Servidor local com Basic Auth, rate limiting, SSE em tempo real (`/api/local/events`), backup a quente (`/api/local/backup`) e shutdown seguro do SQLite WAL.
- `test/ponte.test.mjs`: Suíte automatizada com `node:test` + `node:sqlite`.

## Endpoints Principais
- `GET /api/health` — Saúde da API e do banco.
- `GET /api/session` — Papel autenticado (`ADMIN`, `NYX`, `HYPERION`, `MEFESTO`).
- `GET /api/overview` — Indicadores da fila (inclui `stale` / estagnados).
- `GET /api/insights` — Triagem prioritária, idade da fila, rotas e throughput de 7 dias.
- `GET /api/cards` — Listagem com filtros (`view`, `origin`, `destination`, `account`, `stage`, `alert`, `priority`, `kind`, `q`, `includeClosed`, `sort`, `page`).
- `POST /api/cards` — Abertura idempotente de repasse (suporta `evidence` e múltiplas `evidences`).
- `POST /api/cards/import` — Importação em lote idempotente (até 100 repasses).
- `GET /api/cards/:id` — Detalhe completo e timeline do repasse.
- `POST /api/cards/:id` — Transição de etapa com trava otimista (`version`).
- `PATCH /api/cards/:id` — Edição auditada de metadados (`due`, `priority`, `assignee`, `title`, `evidence`, `evidences`) sem forçar troca de etapa.
- `POST /api/cards/:id/comments` — Comentário intermediário na timeline (com evidência opcional), liberado também para `ADMIN`.
- `GET /api/export?format=csv|json` — Exportação da fila filtrada.
- `GET /api/keys` / `POST /api/keys` — Gestão de chaves com janela de graça na rotação (2h) e trilha `access_audit`.
- `GET /api/local/backup` — Download do SQLite a quente via `VACUUM INTO` (apenas modo local / `ADMIN`).
- `GET /api/local/events` — Stream SSE de atualização instantânea (apenas modo local).

## Deploy em Cloudflare Workers + D1
```bash
npx wrangler d1 create ponte-3-contas
# Atualize database_id em wrangler.jsonc
npx wrangler d1 migrations apply ponte-3-contas --remote
npm run build
npx wrangler deploy
```
