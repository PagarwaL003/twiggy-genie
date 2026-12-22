/**
 * Smoke test for a running Twiggy deployment, over real HTTP with the official MCP client.
 *
 *   npm run mcp:smoke -- http://localhost:3000
 *   npm run mcp:smoke -- https://twiggy-genie-gilt.vercel.app
 *
 * Creates a fresh eval user, then walks the graders' path: list tools, get_menu R001,
 * an allergen refusal, add D0001, preview, a fake confirmation id, place, track, cancel.
 * Exits non-zero on the first unexpected result.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");

function check(ok: unknown, what: string): void {
  if (!ok) {
    console.error(`FAIL  ${what}`);
    process.exit(1);
  }
  console.log(`ok    ${what}`);
}

async function main() {
  const started = Date.now();
  const tokenRes = await fetch(`${base}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
  });
  const { token } = (await tokenRes.json()) as { token?: string };
  check(tokenRes.ok && token, "POST /api/eval/token returns a token");

  const unauth = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  check(unauth.status === 401 && unauth.headers.get("www-authenticate"), "/mcp without a token → 401 + WWW-Authenticate");

  const client = new Client({ name: "twiggy-smoke", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
  );

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const t0 = Date.now();
    const res = await client.callTool({ name, arguments: args });
    const body = JSON.parse((res.content as { text: string }[])[0].text);
    console.log(`      ${name} ${res.isError ? "→ error " + body.error?.code : "→ ok"} (${Date.now() - t0} ms)`);
    return { isError: Boolean(res.isError), body };
  };

  const { tools } = await client.listTools();
  const required = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"];
  check(required.every((n) => tools.some((t) => t.name === n)), `tools/list has the 8 required tools (${tools.length} total)`);

  const search = await call("search_restaurants", { query: "dosa" });
  check(!search.isError && search.body.restaurants.length > 0, "search_restaurants finds dosas in Bengaluru");

  const menu = await call("get_menu", { restaurant_id: "R001" });
  check(!menu.isError && menu.body.restaurant.id === "R001", "get_menu R001");

  const peanut = await call("add_to_cart", { dish_id: "D0010" });
  check(peanut.isError && peanut.body.error.code === "ALLERGEN_CONFLICT", "Lemon Rice (peanut) is refused");

  const added = await call("add_to_cart", { dish_id: "D0001" });
  check(!added.isError, "add_to_cart D0001");

  const preview = await call("preview_order");
  check(!preview.isError && preview.body.confirmation_id?.startsWith("cf_"), "preview_order returns a confirmation id");

  const fake = await call("place_order", { confirmation_id: "cf_fake" });
  check(fake.isError && fake.body.error.code === "INVALID_CONFIRMATION", "place_order with a fake id is refused");

  const placed = await call("place_order", { confirmation_id: preview.body.confirmation_id });
  check(!placed.isError && placed.body.status === "PLACED", "place_order with the real id → PLACED");

  const tracked = await call("track_order", { order_id: placed.body.order_id });
  check(!tracked.isError && tracked.body.order_id === placed.body.order_id, `track_order → ${tracked.body.status}`);

  const cancelled = await call("cancel_order", { order_id: placed.body.order_id, reason: "smoke test" });
  check(!cancelled.isError && cancelled.body.status === "CANCELLED", "cancel_order → CANCELLED");

  await client.close();
  console.log(`\nAll checks passed against ${base} in ${Date.now() - started} ms.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
