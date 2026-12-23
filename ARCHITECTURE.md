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
- Profile diet and allergens are applied to every search and menu, not just add-to-cart. Hidden dishes
  are counted in `dishes_hidden_for_safety`, so the agent can say "3 dishes hidden for your peanut
  allergy" instead of silently showing less.
- Cart limits: one restaurant per cart (switching needs `replace_cart: true`), at most 20 of a dish,
  a cart total of at most ₹20,000.
- Closed restaurants are refused at add, preview and place, with open alternatives in the error.
- Every tool call (name, args, ok or error code, latency, source) is logged to `tool_calls`.

## MCP server

- `src/app/mcp/route.ts` wraps the SDK's `createMcpHandler` (Streamable HTTP, stateless). The route
  checks `Authorization: Bearer <token>` itself (no cookies, so no CSRF surface) and returns a 401 with
  `WWW-Authenticate` on failure. The verified user is passed as `authInfo.extra`.
- `buildMcpServer(db, shopper)` builds a fresh server per request, bound to that user, so a tool can
  never act on another user's cart. Stateless means it runs on serverless with no sticky sessions;
  the SDK's legacy mode still serves clients speaking the 2025 protocol.
- Tools return `structuredContent` plus the same JSON as text. Errors are `isError: true` with
  `{ code, message, next_action, safe_alternatives? }`, so the agent knows what to do next.

## Confirmation protocol

1. `preview_order` checks the cart (not empty, all items safe, restaurant open) and stores an
   `order_previews` row: id `cf_` + 24 random bytes (base64url), a sha256 hash of the cart, and a
   10-minute expiry.
2. `place_order(confirmation_id)` rejects ids that are unknown or belong to someone else, expired
   ids, and any cart whose hash changed since the preview. It re-runs the safety and open checks.
3. Orders above ₹2,000 need a second `place_order` call: the first returns `RECONFIRMATION_REQUIRED`.
4. The claim is atomic: one transaction marks the preview used (`WHERE used_at IS NULL`), inserts the
   order with an address snapshot and its first event, then clears the cart. A retried call returns
   the same order with `already_placed: true`, so double-submits never double-charge.

## Order lifecycle

Status is computed from `placed_at` and the clock instead of being advanced by a worker: PLACED at 0
min, ACCEPTED at 1, PREPARING at 2, OUT_FOR_DELIVERY at max(prep, 3), DELIVERED at max(eta, prep+1, 4).
`SIM_SPEED` scales time for demos. Cancelling is allowed only while PLACED or ACCEPTED, and is
idempotent. No cron or queue means nothing can stall on serverless.

Live tracking (`/api/orders/:id/events`) is server-sent events: the route checks ownership, sends the
current status, then recomputes it every 3 s and sends `status` only when it changes (a keep-alive comment
otherwise) and `end` once delivered or cancelled. It closes after 50 s to stay inside a serverless function's
time limit; the browser's `EventSource` reconnects by itself, and the page falls back to a plain fetch on error.
Since status is derived from the clock, polling the database is enough: there is no pub/sub to run.

## Search

`parseQuery` turns "spicy veg biryani under 300" into words plus filters (`max_price`, spice range,
`veg_only`). A food word (one that appears in some dish in the city) must match the dish's own name,
course or tags, so "biryani" does not return every dish at a biryani restaurant. Other words can match
the cuisine, or, when every word is in it, the restaurant's name. Ranking: open first, dish matches
before name matches, then rating and ETA. An empty result carries a `hint` and `did_you_mean`.

## Genie (the web agent)

"The LLM proposes, code decides." One turn (`src/server/genie/engine.ts`):

1. Load the session (`genie_sessions`): pending confirmation, constraints stated in chat, last dish, last
   order, clarifying questions used, and the last 20 messages.
2. Constraints in the message ("no dairy", "I'm vegetarian", "under ₹500 total") are parsed by code
   (`constraints.ts`) and merged into the profile that the MCP server enforces for this chat. Merging only
   tightens: an allergen or a stricter diet can be added, never removed.
3. Code router: if a preview is pending, `affirm.ts` classifies the reply without an LLM. A clear yes makes
   **code** call `place_order`; a server answer of `RECONFIRMATION_REQUIRED` (above ₹2,000) makes code ask
   once more; "no" clears it; anything else (an edit, a question) drops the old preview and goes to the LLM.
4. Agent loop (AI SDK `streamText`, up to 8 steps): the LLM gets the MCP tools minus `place_order`, plus
   `ask_clarifying_question`, which is removed after one use until the agent acts. The trusted state (cart,
   last dish, stated limits) goes in the system prompt; tool output stays marked as untrusted.
5. Post-checks: a changed cart with no preview gets one from code; a preview above a stated max total is
   not offered for confirmation; a reply claiming an order was placed when none was is corrected.

Genie talks to the MCP server through the official MCP client, with its fetch handed to an in-process
handler already authenticated as the user. So Genie, Claude Desktop and the graders' agent all hit the same
tool code and guardrails, without a network hop. Calls are logged with source `genie`.

Models: free tiers, Gemini (`GENIE_MODEL`) first and Groq (`GENIE_FALLBACK_MODEL`) second. If the first
fails before producing any output (rate limit, outage), the turn reruns on the next one; if it fails
partway, the user sees an error rather than a half-repeated turn.

Tests (`tests/genie.test.ts`) drive the engine with a scripted fake model, so they check what code does
around the model: `place_order` is never offered, only code places orders, previews always appear,
reconfirmation above ₹2,000, stated allergies enforced, the clarification limit and the fallback.

## Trade-offs

- Opening hours: `is_open: false` is always refused. The `open_hours` check (IST, ranges past midnight like
  `18:00-02:00`) is written and tested but sits behind `ENFORCE_OPEN_HOURS`, off by default: graders may
  run `add_to_cart D0001` at 11:30 PM, and R001 closes at 23:00.
- Personal MCP tokens can be created only from a browser session, never with another MCP token, so a leaked
  token cannot mint more. They last 90 days and can be revoked on `/connect`.
- Evals grade from the server's record (the order, its items' `safe_for_you`, its total), not from what the
  agent says, so a model that claims success without ordering, or orders something unsafe, is caught.
- Orders from a restaurant in another city are allowed with a warning, because the graders' fixed path
  (R001, D0001) must work for a user in any city.

## ETA

`travel = ceil(km × 3)` minutes (20 km/h), `ETA = prep + travel`, using haversine distance from the
restaurant to the user's address.
