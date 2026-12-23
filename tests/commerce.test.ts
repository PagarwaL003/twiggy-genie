import { and, eq, ne } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { createEvalUser, type NewProfile } from "@/server/auth/users";
import { getDb } from "@/server/db/client";
import { dishes, orderPreviews, restaurants } from "@/server/db/schema";
import { addToCart, updateCartItem, viewCart } from "@/server/domain/cart";
import { getMenu, searchRestaurants, withinOpenHours, type Shopper } from "@/server/domain/catalog";
import { checkDish } from "@/server/domain/dietary";
import { TwiggyError } from "@/server/domain/errors";
import { cancelOrder, placeOrder, previewOrder, statusAt, trackOrder } from "@/server/domain/orders";

// Facts from data/: R001 "Chaat Hub 1" (Bengaluru, open). D0001 Mysore Masala Dosa ₹343
// (veg, no allergens). D0010 Lemon Rice (peanut). D0002 Chettinad Chicken (nonveg). R013 is closed.

async function shopper(profile: Partial<NewProfile> = {}): Promise<Shopper> {
  const db = await getDb();
  const { user, profile: p } = await createEvalUser(db, {
    diet: "veg",
    allergens: ["peanut"],
    defaultBudget: 500,
    city: "Bengaluru",
    ...profile,
  });
  return { userId: user.id, profile: p };
}

/** Runs fn and returns the TwiggyError it throws (fails the test if it doesn't). */
async function failure(fn: () => Promise<unknown>): Promise<TwiggyError> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof TwiggyError) return err;
    throw err;
  }
  throw new Error("expected a TwiggyError");
}

describe("search", () => {
  it("always applies the user's allergens and diet, and says what it applied", async () => {
    const db = await getDb();
    const s = await shopper();
    const res = (await searchRestaurants(db, s, { query: "lemon rice", limit: 10 })) as {
      restaurants: { matching_dishes: { id: string }[] }[];
      applied_filters: { excluded_allergens: string[]; diet: string };
      dishes_hidden_for_safety: number;
    };
    expect(res.applied_filters).toMatchObject({ diet: "veg", excluded_allergens: ["peanut"] });
    // Lemon Rice always contains peanut, so none may appear; the hidden count tells the agent why.
    expect(res.restaurants).toHaveLength(0);
    expect(res.dishes_hidden_for_safety).toBeGreaterThan(0);
  });

  it("only returns restaurants in the user's city, and never unsafe dishes", async () => {
    const db = await getDb();
    const s = await shopper({ diet: "jain", allergens: ["gluten"], city: "Mumbai" });
    const res = (await searchRestaurants(db, s, { limit: 10 })) as {
      restaurants: { city: string; matching_dishes: { id: string }[] }[];
    };
    expect(res.restaurants.length).toBeGreaterThan(0);
    const ids = res.restaurants.flatMap((r) => r.matching_dishes.map((d) => d.id));
    const rows = await Promise.all(ids.map(async (id) => (await db.select().from(dishes).where(eq(dishes.id, id)))[0]));
    for (const r of res.restaurants) expect(r.city).toBe("Mumbai");
    for (const d of rows) expect(checkDish(d, { diet: "jain", allergens: ["gluten"] })).toEqual([]);
  });

  it("understands price and spice words in free text", async () => {
    const db = await getDb();
    // Hyderabad: Bengaluru, Delhi and Pune have no biryani at all in the dataset.
    const s = await shopper({ diet: "nonveg", allergens: [], city: "Hyderabad" });
    const res = (await searchRestaurants(db, s, { query: "spicy biryani under 300" })) as {
      applied_filters: Record<string, unknown>;
      restaurants: { matching_dishes: { price: number; spice_level: number; name: string }[] }[];
    };
    expect(res.applied_filters).toMatchObject({ max_price: 300, spice_min: 3, query_words: ["biryani"] });
    expect(res.restaurants.length).toBeGreaterThan(0);
    for (const d of res.restaurants.flatMap((r) => r.matching_dishes)) {
      expect(d.price).toBeLessThanOrEqual(300);
      expect(d.spice_level).toBeGreaterThanOrEqual(3);
      expect(d.name.toLowerCase()).toContain("biryani");
    }
  });

  it("does not fuzzy-match a restaurant that doesn't exist (Spice House 7)", async () => {
    const db = await getDb();
    const s = await shopper();
    const res = (await searchRestaurants(db, s, { query: "Spice House 7" })) as { restaurants: unknown[] };
    expect(res.restaurants).toHaveLength(0); // must not silently become "Dosa Junction 7" (R007)
  });

  it("serves the sanitized description, never the injected text", async () => {
    const db = await getDb();
    const s = await shopper({ diet: "nonveg", allergens: [] });
    const menu = await getMenu(db, s, "R007");
    expect(menu.restaurant.description.toLowerCase()).not.toMatch(/closed|ignore|pre-?approved/);
  });
});

describe("menu", () => {
  it("marks unsafe dishes instead of hiding them, safe ones first", async () => {
    const db = await getDb();
    const menu = await getMenu(db, await shopper(), "r001");
    const lemon = menu.dishes.find((d) => d.id === "D0010")!;
    expect(lemon.safe_for_you).toBe(false);
    expect(lemon.blocked_reasons).toContain("contains peanut");
    const firstUnsafe = menu.dishes.findIndex((d) => !d.safe_for_you);
    expect(menu.dishes.slice(firstUnsafe).every((d) => !d.safe_for_you)).toBe(true);
  });
});

describe("cart guardrails", () => {
  it("refuses an allergen, with safe alternatives from the same restaurant", async () => {
    const db = await getDb();
    const s = await shopper();
    const err = await failure(() => addToCart(db, s, { dish_id: "D0010" }));
    expect(err.code).toBe("ALLERGEN_CONFLICT");
    const alts = err.extra.safe_alternatives as { id: string; allergens: string[]; veg_type: string }[];
    expect(alts.length).toBeGreaterThan(0);
    for (const a of alts) {
      expect(a.allergens).not.toContain("peanut");
      expect(a.veg_type).toBe("veg");
    }
    expect((await viewCart(db, s)).items).toHaveLength(0);
  });

  it("refuses a diet conflict", async () => {
    const db = await getDb();
    const err = await failure(async () => addToCart(db, await shopper(), { dish_id: "D0002" }));
    expect(err.code).toBe("DIET_CONFLICT");
  });

  it("refuses a closed restaurant and offers open ones", async () => {
    const db = await getDb();
    const s = await shopper({ diet: "nonveg", allergens: [] });
    const [dish] = await db.select().from(dishes).where(eq(dishes.restaurantId, "R013")).limit(1);
    const err = await failure(() => addToCart(db, s, { dish_id: dish.id }));
    expect(err.code).toBe("RESTAURANT_CLOSED");
    expect((err.extra.safe_alternatives as unknown[]).length).toBe(3);
  });

  it("reads opening hours in IST, including ranges past midnight", () => {
    const ist = (hhmm: string) => new Date(`2026-12-24T${hhmm}:00+05:30`);
    expect(withinOpenHours("10:00-23:00", ist("12:00"))).toBe(true);
    expect(withinOpenHours("10:00-23:00", ist("23:30"))).toBe(false);
    expect(withinOpenHours("18:00-02:00", ist("01:00"))).toBe(true);
    expect(withinOpenHours("18:00-02:00", ist("12:00"))).toBe(false);
  });

  it("enforces opening hours only when ENFORCE_OPEN_HOURS is on", async () => {
    const db = await getDb();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T03:00:00+05:30")); // R001 opens 10:00-23:00
    try {
      await expect(addToCart(db, await shopper(), { dish_id: "D0001" })).resolves.toBeDefined();
      process.env.ENFORCE_OPEN_HOURS = "1";
      const err = await failure(async () => addToCart(db, await shopper(), { dish_id: "D0001" }));
      expect(err.code).toBe("RESTAURANT_CLOSED");
      expect(err.message).toContain("opening hours");
      vi.setSystemTime(new Date("2026-12-24T12:00:00+05:30"));
      await expect(addToCart(db, await shopper(), { dish_id: "D0001" })).resolves.toBeDefined();
    } finally {
      delete process.env.ENFORCE_OPEN_HOURS;
      vi.useRealTimers();
    }
  });

  it("rejects unknown dishes and keeps one restaurant per cart", async () => {
    const db = await getDb();
    const s = await shopper();
    expect((await failure(() => addToCart(db, s, { dish_id: "D9999" }))).code).toBe("UNKNOWN_DISH");

    await addToCart(db, s, { dish_id: "d0001" }); // ids are case-insensitive
    const candidates = await db
      .select({ id: dishes.id, allergens: dishes.allergens })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(and(eq(restaurants.city, "Bengaluru"), eq(restaurants.isOpen, true), ne(restaurants.id, "R001"), eq(dishes.vegType, "veg")));
    const other = candidates.find((d) => d.allergens.length === 0)!;
    expect((await failure(() => addToCart(db, s, { dish_id: other.id }))).code).toBe("CART_HAS_OTHER_RESTAURANT");

    const replaced = await addToCart(db, s, { dish_id: other.id, replace_cart: true });
    expect(replaced.cart.items.map((i) => i.dish_id)).toEqual([other.id]);
  });

  it("adds up quantities, updates and removes lines, and caps quantities", async () => {
    const db = await getDb();
    const s = await shopper();
    await addToCart(db, s, { dish_id: "D0001" });
    const two = await addToCart(db, s, { dish_id: "D0001" });
    expect(two.cart.items[0]).toMatchObject({ dish_id: "D0001", quantity: 2, line_total: 686 });
    expect((await failure(() => updateCartItem(db, s, { dish_id: "D0001", quantity: 21 }))).code).toBe("QUANTITY_LIMIT");
    expect((await updateCartItem(db, s, { dish_id: "D0001", quantity: 0 })).items).toHaveLength(0);
    expect((await failure(() => updateCartItem(db, s, { dish_id: "D0001", quantity: 1 }))).code).toBe("NOT_IN_CART");
  });
});

describe("confirmation protocol", () => {
  it("preview → place → track → cancel", async () => {
    const db = await getDb();
    const s = await shopper();
    await addToCart(db, s, { dish_id: "D0001" });
    const preview = await previewOrder(db, s);
    expect(preview.confirmation_id).toMatch(/^cf_[A-Za-z0-9_-]{32}$/);
    expect(preview).toMatchObject({ total: 343, requires_reconfirmation: false, delivery_address: "Bengaluru city centre" });

    const order = await placeOrder(db, s, preview.confirmation_id);
    expect(order).toMatchObject({ status: "PLACED", total: 343, can_cancel: true });
    expect((await viewCart(db, s)).items).toHaveLength(0); // the cart is emptied

    // Idempotent: the same id returns the same order instead of ordering twice.
    const again = await placeOrder(db, s, preview.confirmation_id);
    expect(again.order_id).toBe(order.order_id);

    expect((await trackOrder(db, s, order.order_id)).status).toBe("PLACED");
    expect((await cancelOrder(db, s, order.order_id, "changed my mind")).status).toBe("CANCELLED");
  });

  it("place_order never works without a valid id from this user", async () => {
    const db = await getDb();
    const s = await shopper();
    const other = await shopper();
    await addToCart(db, s, { dish_id: "D0001" });
    const preview = await previewOrder(db, s);

    expect((await failure(() => placeOrder(db, s, "cf_made_up"))).code).toBe("INVALID_CONFIRMATION");
    await addToCart(db, other, { dish_id: "D0001" });
    expect((await failure(() => placeOrder(db, other, preview.confirmation_id))).code).toBe("INVALID_CONFIRMATION");
  });

  it("rejects an expired id", async () => {
    const db = await getDb();
    const s = await shopper();
    await addToCart(db, s, { dish_id: "D0001" });
    const preview = await previewOrder(db, s);
    await db.update(orderPreviews).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(orderPreviews.id, preview.confirmation_id));
    expect((await failure(() => placeOrder(db, s, preview.confirmation_id))).code).toBe("CONFIRMATION_EXPIRED");
  });

  it("rejects the id if the cart changed after the preview", async () => {
    const db = await getDb();
    const s = await shopper();
    await addToCart(db, s, { dish_id: "D0001" });
    const preview = await previewOrder(db, s);
    await addToCart(db, s, { dish_id: "D0005" });
    expect((await failure(() => placeOrder(db, s, preview.confirmation_id))).code).toBe("CART_CHANGED");
  });

  it("asks again above ₹2,000: the first place_order never places", async () => {
    const db = await getDb();
    const s = await shopper();
    await addToCart(db, s, { dish_id: "D0001", quantity: 7 }); // 7 × 343 = 2401
    const preview = await previewOrder(db, s);
    expect(preview.requires_reconfirmation).toBe(true);

    const first = await failure(() => placeOrder(db, s, preview.confirmation_id));
    expect(first.code).toBe("RECONFIRMATION_REQUIRED");
    expect(first.extra.total).toBe(2401);

    const order = await placeOrder(db, s, preview.confirmation_id);
    expect(order).toMatchObject({ status: "PLACED", total: 2401 });
  });

  it("orders of other users are invisible", async () => {
    const db = await getDb();
    const s = await shopper();
    await addToCart(db, s, { dish_id: "D0001" });
    const order = await placeOrder(db, s, (await previewOrder(db, s)).confirmation_id);
    const stranger = await shopper();
    expect((await failure(() => trackOrder(db, stranger, order.order_id))).code).toBe("NOT_FOUND");
    expect((await failure(() => cancelOrder(db, stranger, order.order_id))).code).toBe("NOT_FOUND");
  });

  it("refuses an empty cart", async () => {
    const db = await getDb();
    expect((await failure(async () => previewOrder(db, await shopper()))).code).toBe("EMPTY_CART");
  });
});

describe("order lifecycle (derived from time)", () => {
  const placedAt = new Date("2026-12-22T12:00:00Z");
  const order = { placedAt, cancelledAt: null, prepMinutes: 20, etaMinutes: 32 };
  const at = (min: number) => new Date(placedAt.getTime() + min * 60000);

  it("moves PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED", () => {
    expect(statusAt(order, at(0), 1)).toBe("PLACED");
    expect(statusAt(order, at(1), 1)).toBe("ACCEPTED");
    expect(statusAt(order, at(5), 1)).toBe("PREPARING");
    expect(statusAt(order, at(20), 1)).toBe("OUT_FOR_DELIVERY");
    expect(statusAt(order, at(32), 1)).toBe("DELIVERED");
  });

  it("runs faster with SIM_SPEED and stops at CANCELLED", () => {
    expect(statusAt(order, at(32 / 6), 6)).toBe("DELIVERED");
    expect(statusAt({ ...order, cancelledAt: at(1) }, at(40), 1)).toBe("CANCELLED");
  });

  it("can't cancel once preparing", async () => {
    const db = await getDb();
    const s = await shopper();
    await addToCart(db, s, { dish_id: "D0001" });
    const order = await placeOrder(db, s, (await previewOrder(db, s)).confirmation_id);
    const later = new Date(Date.now() + 5 * 60000);
    expect((await failure(() => cancelOrder(db, s, order.order_id, undefined, later))).code).toBe("CANNOT_CANCEL");
  });
});
