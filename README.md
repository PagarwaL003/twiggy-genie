# Twiggy Genie

Order food from any AI assistant, over MCP. Built for the India AI Open, Round 2 (AI Engineer · Build track).

Three parts, one Next.js app:

1. **Commerce API**: restaurants, menus, carts, order previews, orders and tracking, backed by Postgres.
2. **Remote MCP server** at `/mcp` (Streamable HTTP, per-user bearer token) exposing the 8 tools `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`, plus `update_cart_item` and `get_order_history`.
3. **Genie**: a streaming web chat agent that orders through the same MCP tools. It shows every tool call,
   keeps a live cart, and only orders after you say yes.

**Live:** https://twiggy-genie-gilt.vercel.app · MCP endpoint: `https://twiggy-genie-gilt.vercel.app/mcp`

> Status: Day 3: Genie built and tested with a scripted model; it runs on free LLM tiers (Gemini, with Groq
> as fallback) once their keys are set. Next: the eval harness.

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
| `npm run mcp:smoke -- <url>` | End-to-end MCP check against a running server (local or live) |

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

## MCP server

Streamable HTTP at `/mcp`, stateless, bearer-token auth (missing or invalid token → `401` with
`WWW-Authenticate: Bearer`). It speaks the 2026-07-28 protocol and falls back to stateless 2025-era serving,
so older clients work too.

| Tool | What it does | Rules enforced on the server |
| --- | --- | --- |
| `search_restaurants` | Restaurants + up to 3 matching dishes each, in the user's city | the user's diet and allergens are always applied; reports how many matches were hidden for safety |
| `get_menu` | Full menu; each dish has `safe_for_you` and `blocked_reasons` | unsafe dishes are marked, never silently hidden |
| `add_to_cart` | Add a dish by id | `ALLERGEN_CONFLICT` / `DIET_CONFLICT` (with safe alternatives), `RESTAURANT_CLOSED` (with open alternatives), one restaurant per cart |
| `update_cart_item` | Change a quantity (0 removes) | same checks; quantity ≤ 20, cart ≤ ₹20,000 |
| `view_cart` | Items, subtotal, ETA, warnings | |
| `preview_order` | Final summary + `confirmation_id` | re-checks every item; id is single-use, expires in 10 minutes, tied to the user and the exact cart |
| `place_order` | Place the previewed order | needs a valid, unexpired, unused id and an unchanged cart; **above ₹2,000 the first call returns `RECONFIRMATION_REQUIRED`**; a retry returns the same order |
| `track_order` | Status, timeline, minutes remaining | other users' orders are `NOT_FOUND` |
| `cancel_order` | Cancel while `PLACED` or `ACCEPTED` | |
| `get_order_history` | Recent orders | |

Errors come back as tool errors (`isError: true`) with `{"error": {"code", "message", "next_action", "safe_alternatives"?}}`
so an agent can recover. Every tool call is logged (tool, result code, latency) in `tool_calls`.

**Connect a client** (get a token with the curl above):

- **MCP Inspector:** `npx @modelcontextprotocol/inspector`, transport "Streamable HTTP", URL `https://twiggy-genie-gilt.vercel.app/mcp`, header `Authorization: Bearer <token>`.
- **Claude Desktop** (`claude_desktop_config.json`):
  ```json
  { "mcpServers": { "twiggy": { "command": "npx", "args": ["mcp-remote", "https://twiggy-genie-gilt.vercel.app/mcp", "--header", "Authorization: Bearer <token>"] } } }
  ```
- **Cursor** (`mcp.json`):
  ```json
  { "mcpServers": { "twiggy": { "url": "https://twiggy-genie-gilt.vercel.app/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
  ```

Check a deployment end to end: `npm run mcp:smoke -- https://twiggy-genie-gilt.vercel.app`.

## Genie

Log in and the home page becomes the Genie chat. Genie uses free LLM tiers:

| Variable | Default | Where to get it |
|---|---|---|
| `GOOGLE_GENERATIVE_AI_API_KEY` | (none) | Google AI Studio, free key |
| `GENIE_MODEL` | `gemini-3.5-flash` | main model |
| `GROQ_API_KEY` | (none) | Groq console, free key |
| `GENIE_FALLBACK_MODEL` | `openai/gpt-oss-120b` | used if the main model fails before answering |

A provider without a key is skipped. With no key at all, Genie says so instead of failing.

**The LLM proposes, code decides:**
- The LLM gets the MCP tools **except `place_order`**. When a preview is pending and you reply with a clear
  yes ("yes", "haan kar do", "go ahead"), **code** places the order. Above ₹2,000 it asks once more.
- If the LLM changes the cart but forgets to preview it, code previews it, so you always see a summary.
- Constraints you state in chat ("no dairy", "I'm vegetarian", "under ₹500 total") are parsed by code and
  enforced by the server for the rest of the chat. They can only make things stricter.
- At most one clarifying question per request.
- A reply that claims an order was placed when none was gets corrected.

Headless (for evals): `POST /api/genie/turn` with `{"message": "...", "session_id": "...", "stream": false}`
and a bearer token returns the reply, all events (tool calls with timings, previews, orders) and the model used.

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
