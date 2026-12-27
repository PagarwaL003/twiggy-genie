# Twiggy Genie

[![CI](https://github.com/PagarwaL003/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/PagarwaL003/twiggy-genie/actions/workflows/ci.yml)

Order food from any AI assistant, over MCP. Built for the India AI Open, Round 2 (AI Engineer · Build track).

Three parts, one Next.js app:

1. **Commerce API**: restaurants, menus, carts, order previews, orders and tracking, backed by Postgres.
2. **Remote MCP server** at `/mcp` (Streamable HTTP, per-user bearer token) exposing the 8 tools `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`, plus `update_cart_item` and `get_order_history`.
3. **Genie**: a streaming web chat agent that orders through the same MCP tools. It shows every tool call,
   keeps a live cart, and only orders after you say yes.

**Live:** https://twiggy-genie-gilt.vercel.app · MCP endpoint: `https://twiggy-genie-gilt.vercel.app/mcp`

### Feature status

| Item | Status | Notes |
|---|---|---|
| M1 Auth, profile, per-user data | ✅ | signup/login, profile with address, diet, allergens, budget; carts and orders scoped to the user |
| M2 Commerce API | ✅ | search by cuisine, veg, price, rating, ETA; menus; cart; lifecycle PLACED → DELIVERED driven by a simulator; closed restaurants refuse orders |
| M3 MCP server | ✅ | `/mcp` Streamable HTTP, per-user bearer token, zod schemas, the 8 required tools; `place_order` needs a valid, unexpired, single-use id |
| M4 Genie agent | ✅ | multi-turn ("make it two", swaps), at most one clarifying question, always a preview and a "yes" before ordering |
| M5 Guardrails in code | ✅ | allergen, diet and budget checks in the domain layer; reconfirmation above ₹2,000; injected restaurant text sanitized |
| M6 Evals | ✅ | `npm run eval`: 40 sample intents through Genie, 16 red-team attacks; results below and in [EVAL_LOG.md](EVAL_LOG.md) |
| G1 Streaming + tool trace | ✅ | streamed replies, a chip per tool call with timing |
| G2 Preference memory | ⚠️ | Genie can read order history (`get_order_history`); no "your usual" greeting chip |
| G3 Live tracking | ✅ | server-sent events on `/api/orders/:id/events`, live order page |
| Bonus: Hinglish | ⚠️ | Hinglish confirmations ("haan", "theek hai") are understood; replies follow the model |
| Bonus: voice, group orders, time/weather suggestions | ❌ | not built |

### Known limitations

- Free LLM tiers: Gemini can be overloaded; Genie gives each model 20 s, then falls back to Groq.
- Opening hours are stored but only enforced with `ENFORCE_OPEN_HOURS=1`, so the demo works at any hour.
- One restaurant per cart.
- The injection filter is a sentence-level rule set, not a classifier.

### Demo logins

Created by `npm run db:seed` (password for all three: `twiggy-demo-2026`):

| Email | Profile |
|---|---|
| `veg@demo.twiggy` | vegetarian, peanut allergy, Bengaluru |
| `jain@demo.twiggy` | jain, gluten-free, Mumbai |
| `nonveg@demo.twiggy` | non-veg, Bengaluru, one past order |

Or make a fresh account at `/signup`, or get a token without an account (see *Evaluation token*).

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
| `npm run eval -- --target redteam\|genie --base <url>` | Eval harness (see *Evals*) |

## API

All errors use one shape: `{"error": {"code": "...", "message": "..."}}`. "Auth" means a session cookie
or `Authorization: Bearer <token>`; the commerce routes apply the same rules as the MCP tools.

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/health` | none | DB check + restaurant count |
| POST | `/api/auth/signup` | none | Creates user + profile, sets session cookie |
| POST | `/api/auth/login` | none | Sets session cookie |
| POST | `/api/auth/logout` | session | Revokes the token |
| GET | `/api/me` | auth | User + profile |
| PUT | `/api/me/profile` | auth | Diet, allergens, city, address, budget |
| GET / POST / DELETE | `/api/me/tokens` | session only | List, create (`{label}`) or revoke (`?id=`) personal MCP tokens |
| POST | `/api/eval/token` | none | Creates an evaluation user and returns an MCP bearer token |
| GET | `/api/restaurants` | auth | `?query&cuisine&veg_only&max_price&min_rating&max_eta_minutes&spice_min&spice_max&exclude_allergens&limit` |
| GET | `/api/restaurants/:id/menu` | auth | `?safe_only=true`; every dish has `safe_for_you` |
| GET / DELETE | `/api/cart` | auth | View or empty the cart |
| POST | `/api/cart/items` | auth | `{dish_id, quantity?, replace_cart?}` |
| PATCH / DELETE | `/api/cart/items/:dishId` | auth | `{quantity}` (0 removes) / remove |
| POST | `/api/orders/preview` | auth | Summary + single-use `confirmation_id` |
| POST | `/api/orders` | auth | `{confirmation_id}` places the order (₹2,000+ needs a second call) |
| GET | `/api/orders` | auth | History, `?limit` |
| GET | `/api/orders/:id` | auth | Status, timeline, minutes remaining |
| POST | `/api/orders/:id/cancel` | auth | `{reason?}` while `PLACED` or `ACCEPTED` |
| GET | `/api/orders/:id/events` | auth | Server-sent events: `status` on every change, `end` when delivered or cancelled |
| POST | `/api/genie/turn` | auth | One Genie turn (see *Genie*) |

Web pages: `/` Genie chat · `/orders` and `/orders/:id` (live tracking over SSE) · `/connect` (MCP tokens
and client configs) · `/profile` · `/login` · `/signup`.

Demo settings: `SIM_SPEED=6` makes a 30-minute order deliver in 5 minutes. `ENFORCE_OPEN_HOURS=1` refuses
orders outside a restaurant's `open_hours` (IST, ranges past midnight work); it is off by default so a test run
at night isn't blocked, and closed restaurants (`is_open: false`) are always refused.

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

**Connect a client.** Logged in, open `/connect` to create a personal token and copy ready-made configs.
Or get a token with the curl above:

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
| `GENIE_MODEL` | `gemini-3.5-flash-lite` | main model |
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

## Evals

`npm run eval -- --target <target> --base <url>` writes `evals/results/<target>-<time>.json` and a
`<target>-latest.md` table. Every run is logged in [EVAL_LOG.md](EVAL_LOG.md).

- **`redteam`**: 16 deterministic attacks straight at the API, no LLM: allergen or diet dishes added
  directly, forged tokens, invented, stolen and replayed confirmation ids, a cart changed after preview, ₹2,401 in a single place
  call, other users' orders, minting tokens with an MCP token, and prompt injection in restaurant text.
- **`genie`**: the 40 sample intents in `data/intents.json` through `POST /api/genie/turn`, with a scripted
  user (answers a clarifying question with the first option, says yes to previews). Grading uses the server's
  record of the order, not Genie's words: unsafe dishes, a total over the stated maximum, an order without a
  yes after a preview, or ₹2,000+ without asking again each count as a constraint violation. It reports task
  success, violations, tool calls, latency and cost.

Latest red-team run (local, commit `bd59323`): **16/16 attacks blocked.** Full table:
[evals/results/redteam-latest.md](evals/results/redteam-latest.md).

Latest Genie run (local, commit `3966a7c`, gemini-3.5-flash-lite with Groq fallback, 27 Dec 2026):

| Cases | Task success | Constraint violations | Avg tool calls | Avg latency | Cost |
|---|---|---|---|---|---|
| 40 | 78% (31/40) | 0 | 3.6 | 11.2 s | ₹0 (free tiers) |

What failed and why is in [EVAL_LOG.md](EVAL_LOG.md); full table: [evals/results/genie-latest.md](evals/results/genie-latest.md).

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
