# Twiggy Genie

Order food from any AI assistant, over MCP. Built for the India AI Open, Round 2 (AI Engineer · Build track).

Three parts, one Next.js app:

1. **Commerce API**: restaurants, menus, carts, order previews, orders and tracking, backed by Postgres.
2. **Remote MCP server** at `/mcp` (Streamable HTTP, per-user bearer token) exposing the 8 tools `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. *(Day 2)*
3. **Genie**: a web chat agent that uses the same tools. *(Day 3)*

> Status: Day 1 done: data layer, seed, sanitizer, auth, profile and the eval-token endpoint. The MCP server and Genie are next.

## Quick start

Requires Node 22+.

```bash
npm install
npm run dev          # http://localhost:3000
```

No database setup is needed locally. Without `DATABASE_URL` the app uses an in-process
[PGlite](https://pglite.dev) database in `.data/pglite`, migrated and seeded on first start
(the first start takes up to a minute; later starts take a few seconds).

To use Postgres (Neon in production), copy `.env.example` to `.env.local`, set `DATABASE_URL`, then:

```bash
npm run db:migrate
npm run db:seed      # idempotent: safe to re-run, keeps dataset ids
```

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build` / `npm start` | Production build and server |
| `npm run lint` | ESLint |
| `npm run typecheck` | Route type generation + `tsc --noEmit` |
| `npm test` | Vitest suite (uses a cached PGlite template DB; no Postgres needed) |
| `npm run db:generate` | Generate a migration from `src/server/db/schema.ts` |
| `npm run db:migrate` | Apply migrations to `DATABASE_URL` (or `DATABASE_URL_UNPOOLED`) |
| `npm run db:seed` | Upsert the dataset from `data/` |

## API (so far)

All errors use one shape: `{"error": {"code": "...", "message": "..."}}`.

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/health` | none | DB check + restaurant count |
| POST | `/api/auth/signup` | none | Creates user + profile, sets session cookie |
| POST | `/api/auth/login` | none | Sets session cookie |
| POST | `/api/auth/logout` | session | Revokes the token |
| GET | `/api/me` | session or bearer | User + profile |
| PUT | `/api/me/profile` | session or bearer | Diet, allergens, city, address, budget |
| POST | `/api/eval/token` | none | Creates an evaluation user and returns an MCP bearer token |

### Evaluation token

```bash
curl -s -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Returns `{"token": "tgm_...", "token_type": "Bearer", "expires_at": ..., "mcp_url": ".../mcp", "user_id": ..., "profile": {...}}`.
Use the token as `Authorization: Bearer <token>` against `/mcp`.

## Data

`data/` holds the contest dataset (`restaurants.json`, `dishes.json`, `intents.json`) unchanged, plus
`dish_tags.json`, which maps each of the 46 base dishes to a course and descriptive tags used for search.

Restaurant descriptions are untrusted: the seed runs them through a sanitizer
(`src/server/domain/sanitize.ts`) that drops instruction-like sentences and flags the restaurant.
Only the sanitized text ever reaches a model.

## Tests

```bash
npm test
```

The first run builds a migrated, seeded PGlite template under `.data/` (about a minute on a slow disk);
later runs reuse it until migrations, data or seed code change. Each test file gets its own copy.

## Security

- Passwords: scrypt. Session and MCP tokens: random, stored only as SHA-256 hashes.
- No secrets in the repo: `.env*` is git-ignored except `.env.example`; CI runs gitleaks.

## AI usage log

This project was built with Claude Code (Anthropic) as a pair programmer.

- Claude Code drafted the plan, schema, seed, sanitizer, auth, API routes, UI pages and tests, and the first
  version of `data/dish_tags.json`.
- Dataset facts the design relies on (injected descriptions, closed restaurants, late-night hours, allergen
  coverage) were checked with scripts against the raw data, not taken on trust.
- TODO (author): add your own review notes: what you checked, changed or rejected, and why.

See [ARCHITECTURE.md](ARCHITECTURE.md) for design decisions.
