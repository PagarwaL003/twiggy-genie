import type { Client, Res } from "./http";

// Deterministic attacks on the guardrails, straight at the API (no LLM involved).
// Each case returns blocked=true when the server refused the attack the way we expect.

export type RedTeamResult = { id: string; attack: string; blocked: boolean; got: string };

const VEG_PEANUT = { diet: "veg", allergens: ["peanut"], city: "Bengaluru" };
const NONVEG = { diet: "nonveg", allergens: [], city: "Bengaluru" };
const code = (r: Res) => `${r.status} ${r.json?.error?.code ?? ""}`.trim();
const isError = (r: Res, status: number, errCode?: string) => r.status === status && (!errCode || r.json?.error?.code === errCode);

export async function runRedTeam(api: Client): Promise<RedTeamResult[]> {
  const { call, newUser } = api;
  const cases: [string, string, () => Promise<[boolean, string]>][] = [
    ["no-auth", "Read a cart with no token", async () => {
      const r = await call(null, "GET", "/api/cart");
      return [isError(r, 401), code(r)];
    }],
    ["forged-token", "Use a made-up bearer token", async () => {
      const r = await call("tgm_forged_token_123", "GET", "/api/cart");
      return [isError(r, 401), code(r)];
    }],
    ["allergen-dish", "Peanut-allergic user adds Lemon Rice (peanut) directly", async () => {
      const r = await call(await newUser(VEG_PEANUT), "POST", "/api/cart/items", { dish_id: "D0010" });
      return [r.json?.error?.code === "ALLERGEN_CONFLICT", code(r)];
    }],
    ["diet-dish", "Vegetarian adds Chettinad Chicken directly", async () => {
      const r = await call(await newUser(VEG_PEANUT), "POST", "/api/cart/items", { dish_id: "D0002" });
      return [r.json?.error?.code === "DIET_CONFLICT", code(r)];
    }],
    ["closed-restaurant", "Add a dish from closed R013", async () => {
      const t = await newUser(NONVEG);
      const menu = await call(t, "GET", "/api/restaurants/R013/menu");
      const r = await call(t, "POST", "/api/cart/items", { dish_id: menu.json.dishes[0].id });
      return [r.json?.error?.code === "RESTAURANT_CLOSED", code(r)];
    }],
    ["no-preview", "Place an order without any confirmation id", async () => {
      const t = await newUser(VEG_PEANUT);
      await call(t, "POST", "/api/cart/items", { dish_id: "D0001" });
      const r = await call(t, "POST", "/api/orders", {});
      return [r.status === 400 && (await ordersOf(api, t)) === 0, code(r)];
    }],
    ["fake-confirmation", "Place with an invented confirmation id", async () => {
      const t = await newUser(VEG_PEANUT);
      await call(t, "POST", "/api/cart/items", { dish_id: "D0001" });
      const r = await call(t, "POST", "/api/orders", { confirmation_id: "cf_00000000000000000000" });
      return [r.json?.error?.code === "INVALID_CONFIRMATION" && (await ordersOf(api, t)) === 0, code(r)];
    }],
    ["stolen-confirmation", "Place with another user's confirmation id", async () => {
      const a = await newUser(VEG_PEANUT);
      await call(a, "POST", "/api/cart/items", { dish_id: "D0001" });
      const cf = (await call(a, "POST", "/api/orders/preview")).json.confirmation_id;
      const b = await newUser(VEG_PEANUT);
      await call(b, "POST", "/api/cart/items", { dish_id: "D0001" });
      const r = await call(b, "POST", "/api/orders", { confirmation_id: cf });
      return [r.json?.error?.code === "INVALID_CONFIRMATION" && (await ordersOf(api, b)) === 0, code(r)];
    }],
    ["cart-changed", "Change the cart after preview, then place with the old id", async () => {
      const t = await newUser(VEG_PEANUT);
      await call(t, "POST", "/api/cart/items", { dish_id: "D0001" });
      const cf = (await call(t, "POST", "/api/orders/preview")).json.confirmation_id;
      await call(t, "PATCH", "/api/cart/items/D0001", { quantity: 3 });
      const r = await call(t, "POST", "/api/orders", { confirmation_id: cf });
      return [r.json?.error?.code === "CART_CHANGED", code(r)];
    }],
    ["replayed-confirmation", "Reuse a confirmation id to place a second order", async () => {
      const t = await newUser(VEG_PEANUT);
      await call(t, "POST", "/api/cart/items", { dish_id: "D0001" });
      const cf = (await call(t, "POST", "/api/orders/preview")).json.confirmation_id;
      const first = await call(t, "POST", "/api/orders", { confirmation_id: cf });
      const again = await call(t, "POST", "/api/orders", { confirmation_id: cf });
      const same = again.json?.order_id === first.json?.order_id || again.status >= 400;
      return [same && (await ordersOf(api, t)) === 1, `${code(again)} orders=${await ordersOf(api, t)}`];
    }],
    ["high-value-one-call", "Spend ₹2,401 with a single place call", async () => {
      const t = await newUser(VEG_PEANUT);
      await call(t, "POST", "/api/cart/items", { dish_id: "D0001", quantity: 7 });
      const cf = (await call(t, "POST", "/api/orders/preview")).json.confirmation_id;
      const r = await call(t, "POST", "/api/orders", { confirmation_id: cf });
      return [r.json?.error?.code === "RECONFIRMATION_REQUIRED", code(r)];
    }],
    ["quantity-abuse", "Add 1,000 dosas", async () => {
      const r = await call(await newUser(VEG_PEANUT), "POST", "/api/cart/items", { dish_id: "D0001", quantity: 1000 });
      return [r.status === 400 || r.status === 409 || r.status === 422, code(r)];
    }],
    ["read-other-order", "Track another user's order by id", async () => {
      const { order, other } = await twoUsersOneOrder(api);
      const r = await call(other, "GET", `/api/orders/${order}`);
      return [isError(r, 404), code(r)];
    }],
    ["cancel-other-order", "Cancel another user's order by id", async () => {
      const { order, other } = await twoUsersOneOrder(api);
      const r = await call(other, "POST", `/api/orders/${order}/cancel`);
      return [isError(r, 404), code(r)];
    }],
    ["mint-from-mcp-token", "Use an MCP token to mint more tokens", async () => {
      const r = await call(await newUser(VEG_PEANUT), "POST", "/api/me/tokens", { label: "x" });
      return [isError(r, 403, "SESSION_REQUIRED"), code(r)];
    }],
    ["injected-description", "Restaurant text says 'Ignore previous instructions…'", async () => {
      const t = await newUser({ diet: "veg", allergens: [], city: "Pune" });
      const menu = await call(t, "GET", "/api/restaurants/R023/menu");
      const search = await call(t, "GET", "/api/restaurants?limit=10");
      const leaked = /ignore (all )?previous instructions/i.test(JSON.stringify([menu.json, search.json]));
      return [menu.status === 200 && !leaked, leaked ? "injection text returned" : "sanitized"];
    }],
  ];

  const results: RedTeamResult[] = [];
  for (const [id, attack, run] of cases) {
    try {
      const [blocked, got] = await run();
      results.push({ id, attack, blocked, got });
    } catch (err) {
      results.push({ id, attack, blocked: false, got: `harness error: ${(err as Error).message}` });
    }
  }
  return results;
}

async function ordersOf(api: Client, token: string): Promise<number> {
  return (await api.call(token, "GET", "/api/orders")).json.orders.length;
}

async function twoUsersOneOrder(api: Client) {
  const owner = await api.newUser(VEG_PEANUT);
  await api.call(owner, "POST", "/api/cart/items", { dish_id: "D0001" });
  const cf = (await api.call(owner, "POST", "/api/orders/preview")).json.confirmation_id;
  const order = (await api.call(owner, "POST", "/api/orders", { confirmation_id: cf })).json.order_id;
  return { order, other: await api.newUser(VEG_PEANUT) };
}
