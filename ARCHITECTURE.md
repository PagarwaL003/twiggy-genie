# Architecture

Decisions so far, with the reason for each. Updated as the build goes.

## Shape

One Next.js app (App Router) deployed to Vercel. Server code lives in `src/server/`:

```
src/server/
  db/        schema.ts (Drizzle), client.ts (Postgres or PGlite), seed.ts
  domain/    pure logic: sanitize, geo/ETA, dietary checks
  auth/      passwords, tokens, users/profiles, zod request schemas
  http.ts    error shape, body parsing, error wrapper
```

API routes in `src/app/api/` stay thin: parse, authenticate, call `src/server`, shape the response.
The MCP server (Day 2) and the Genie agent (Day 3) will call the same domain functions, so the web UI,
MCP clients and the agent can never disagree on rules.

## Database

- **Postgres + Drizzle.** Neon in production (pooled URL, `prepare: false`).
- **PGlite fallback** when `DATABASE_URL` is unset: the app runs with zero setup and auto-migrates and seeds.
  Tests use the same path, so they exercise real SQL, not mocks.
- **Seed is an idempotent upsert** keyed on the dataset's own ids (`R001`, dish ids), so references in
  `intents.json` and evaluator prompts stay valid after a re-seed.
- Dish names like `Masala Dosa (Large)` are split into `base_name` + `variant` so search can group variants.

## Untrusted data

8 restaurant descriptions contain prompt-injection text. The seed stores the raw text (`description_raw`),
a sanitized version (`description_safe`) and an `injection_flag`. Only `description_safe` is ever returned
by tools. Detection is pattern-based and tested against all 8 known cases plus clean descriptions.

## Auth

- One `auth_tokens` table, two kinds: `session` (web cookie, 30 days) and `mcp` (bearer, 90 days).
  Only SHA-256 hashes are stored; the plaintext is shown once.
- A `Bearer` header wins over the cookie, so one `authenticate()` serves the web app and `/mcp`.
- `POST /api/eval/token` creates a passwordless evaluation user with the requested diet, allergens, city
  and budget, a delivery address at the city centre, and returns an MCP token.

## Safety rules (enforced server-side, not by prompt)

- Diet and allergen checks (`domain/dietary.ts`) run on every add-to-cart; an egg allergy also excludes
  egg-type dishes; "nuts" means both peanut and tree nut.
- Planned for Day 2: closed restaurants and out-of-hours ordering refused; `place_order` only accepts a
  fresh `preview_order` confirmation id whose cart hash still matches; high-value orders need a second
  confirmation; every tool call is logged to `tool_calls`.

## ETA

`travel = ceil(km × 3)` minutes (20 km/h), `ETA = prep + travel`, using haversine distance from the
restaurant to the user's address.
