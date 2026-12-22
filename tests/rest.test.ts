import { beforeAll, describe, expect, it } from "vitest";
import * as cart from "@/app/api/cart/route";
import * as cartItem from "@/app/api/cart/items/[dishId]/route";
import * as cartItems from "@/app/api/cart/items/route";
import { POST as evalToken } from "@/app/api/eval/token/route";
import * as orderCancel from "@/app/api/orders/[id]/cancel/route";
import * as orderEvents from "@/app/api/orders/[id]/events/route";
import * as order from "@/app/api/orders/[id]/route";
import * as orderPreview from "@/app/api/orders/preview/route";
import * as orders from "@/app/api/orders/route";
import * as menu from "@/app/api/restaurants/[id]/menu/route";
import * as restaurants from "@/app/api/restaurants/route";

// The REST commerce API, called in-process with a bearer token, like any HTTP client.
// Facts: R001 Chaat Hub 1 (Bengaluru, open). D0001 Mysore Masala Dosa ₹343, veg.
// D0010 Lemon Rice contains peanut. R013 is closed.

const BASE = "http://localhost:3000";
let token = "";

type Route = (req: Request, ctx?: { params: Promise<Record<string, string>> }) => Promise<Response>;

async function call(route: Route, method: string, path: string, opts: { body?: unknown; params?: Record<string, string>; auth?: boolean } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.auth !== false) headers.authorization = `Bearer ${token}`;
  const res = await route(
    new Request(`${BASE}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }),
    { params: Promise.resolve(opts.params ?? {}) },
  );
  return { status: res.status, json: res.headers.get("content-type")?.includes("json") ? await res.json() : null, res };
}

beforeAll(async () => {
  const res = await evalToken(
    new Request(`${BASE}/api/eval/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
    }),
  );
  token = (await res.json()).token;
});

describe("REST commerce API", () => {
  it("requires auth", async () => {
    const r = await call(restaurants.GET as Route, "GET", "/api/restaurants", { auth: false });
    expect(r.status).toBe(401);
    expect(r.json.error.code).toBe("UNAUTHORIZED");
  });

  it("searches with query-string filters and validates them", async () => {
    const r = await call(restaurants.GET as Route, "GET", "/api/restaurants?query=dosa&max_price=350&veg_only=true&limit=3");
    expect(r.status).toBe(200);
    expect(r.json.restaurants.length).toBeGreaterThan(0);
    expect(r.json.restaurants.length).toBeLessThanOrEqual(3);
    expect(r.json.applied_filters.excluded_allergens).toContain("peanut");
    const bad = await call(restaurants.GET as Route, "GET", "/api/restaurants?min_rating=9");
    expect(bad.status).toBe(400);
    expect(bad.json.error.code).toBe("INVALID_INPUT");
  });

  it("returns a menu with safety marks, and 404 for an unknown restaurant", async () => {
    const r = await call(menu.GET as Route, "GET", "/api/restaurants/R001/menu", { params: { id: "R001" } });
    expect(r.status).toBe(200);
    const lemon = r.json.dishes.find((d: { id: string }) => d.id === "D0010");
    expect(lemon.safe_for_you).toBe(false);
    const missing = await call(menu.GET as Route, "GET", "/api/restaurants/R999/menu", { params: { id: "R999" } });
    expect(missing.status).toBe(404);
  });

  it("runs the whole order flow with the same guardrails as MCP", async () => {
    const unsafe = await call(cartItems.POST as Route, "POST", "/api/cart/items", { body: { dish_id: "D0010" } });
    expect(unsafe.status).toBe(400);
    expect(unsafe.json.error.code).toBe("ALLERGEN_CONFLICT");
    expect(unsafe.json.error.safe_alternatives.length).toBeGreaterThan(0);

    const added = await call(cartItems.POST as Route, "POST", "/api/cart/items", { body: { dish_id: "D0001" } });
    expect(added.status).toBe(201);
    const two = await call(cartItem.PATCH as Route, "PATCH", "/api/cart/items/D0001", { body: { quantity: 2 }, params: { dishId: "D0001" } });
    expect(two.json.subtotal).toBe(686);
    const view = await call(cart.GET as Route, "GET", "/api/cart");
    expect(view.json.items[0].quantity).toBe(2);

    const preview = await call(orderPreview.POST as Route, "POST", "/api/orders/preview");
    expect(preview.status).toBe(201);
    expect(preview.json.confirmation_id).toMatch(/^cf_/);

    const fake = await call(orders.POST as Route, "POST", "/api/orders", { body: { confirmation_id: "cf_fake" } });
    expect(fake.json.error.code).toBe("INVALID_CONFIRMATION");

    const placed = await call(orders.POST as Route, "POST", "/api/orders", { body: { confirmation_id: preview.json.confirmation_id } });
    expect(placed.status).toBe(201);
    const id = placed.json.order_id;
    expect(placed.json.status).toBe("PLACED");

    const again = await call(orders.POST as Route, "POST", "/api/orders", { body: { confirmation_id: preview.json.confirmation_id } });
    expect(again.json.order_id).toBe(id); // idempotent

    const tracked = await call(order.GET as Route, "GET", `/api/orders/${id}`, { params: { id } });
    expect(tracked.json.can_cancel).toBe(true);
    const history = await call(orders.GET as Route, "GET", "/api/orders?limit=5");
    expect(history.json.orders[0].order_id).toBe(id);

    const events = await call(orderEvents.GET as Route, "GET", `/api/orders/${id}/events`, { params: { id } });
    expect(events.res.headers.get("content-type")).toBe("text/event-stream");
    const reader = events.res.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toContain("event: status");
    expect(first).toContain(id);
    await reader.cancel();

    const cancelled = await call(orderCancel.POST as Route, "POST", `/api/orders/${id}/cancel`, { params: { id } });
    expect(cancelled.json.status).toBe("CANCELLED");
  });

  it("refuses closed restaurants and empties the cart on DELETE", async () => {
    const menuR013 = await call(menu.GET as Route, "GET", "/api/restaurants/R013/menu", { params: { id: "R013" } });
    const dish = menuR013.json.dishes.find((d: { safe_for_you: boolean }) => d.safe_for_you);
    const closed = await call(cartItems.POST as Route, "POST", "/api/cart/items", { body: { dish_id: dish.id } });
    expect(closed.json.error.code).toBe("RESTAURANT_CLOSED");
    const cleared = await call(cart.DELETE as Route, "DELETE", "/api/cart");
    expect(cleared.json.items).toEqual([]);
  });
});
