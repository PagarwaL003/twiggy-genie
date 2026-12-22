/**
 * One active cart per user, from one restaurant at a time (as on real delivery
 * apps). Every add or update re-checks diet and allergens against the user's
 * profile, so an unsafe dish can never get into a cart, whoever is asking.
 */
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { cartItems, carts, dishes, restaurants, type Dish, type Profile, type Restaurant } from "@/server/db/schema";
import { assertOpen, distanceKm, safeAlternativesFor, violationsFor, type Shopper } from "./catalog";
import { TwiggyError } from "./errors";
import { etaMinutes } from "./geo";

export const MAX_LINE_QUANTITY = 20;
export const MAX_CART_TOTAL = 20_000;

export type CartLine = { dish: Dish; quantity: number };
export type LoadedCart = { cartId: string | null; version: number; restaurant: Restaurant | null; lines: CartLine[] };

export async function loadCart(db: Db, userId: string): Promise<LoadedCart> {
  const [cart] = await db.select().from(carts).where(eq(carts.userId, userId));
  if (!cart) return { cartId: null, version: 0, restaurant: null, lines: [] };
  const rows = await db
    .select({ dish: dishes, quantity: cartItems.quantity })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cart.id));
  rows.sort((a, b) => a.dish.id.localeCompare(b.dish.id));
  const [restaurant] = cart.restaurantId
    ? await db.select().from(restaurants).where(eq(restaurants.id, cart.restaurantId))
    : [];
  return { cartId: cart.id, version: cart.version, restaurant: rows.length ? (restaurant ?? null) : null, lines: rows };
}

export const subtotalOf = (lines: CartLine[]) => lines.reduce((s, l) => s + l.dish.price * l.quantity, 0);

/** Fingerprint of exactly what would be ordered: restaurant, dishes, quantities, prices. */
export function cartHash(cart: Pick<LoadedCart, "restaurant" | "lines">): string {
  const parts = cart.lines.map((l) => `${l.dish.id}x${l.quantity}@${l.dish.price}`).sort();
  return createHash("sha256")
    .update(`${cart.restaurant?.id ?? "-"}|${parts.join(",")}`)
    .digest("hex");
}

export function cartEta(profile: Profile, cart: LoadedCart): { prep: number; travel: number; eta: number } | null {
  if (!cart.restaurant || !cart.lines.length) return null;
  const prep = Math.max(...cart.lines.map((l) => l.dish.prepMinutes));
  const eta = etaMinutes(prep, distanceKm(profile, cart.restaurant));
  return { prep, travel: eta - prep, eta };
}

export function cartView(profile: Profile, cart: LoadedCart) {
  const subtotal = subtotalOf(cart.lines);
  const warnings: string[] = [];
  const items = cart.lines.map(({ dish, quantity }) => {
    const v = violationsFor(dish, profile);
    if (v.length) warnings.push(`${dish.name} (${dish.id}) is no longer safe for you: ${v.map((x) => x.message).join(", ")}. Remove it.`);
    return {
      dish_id: dish.id,
      name: dish.name,
      quantity,
      unit_price: dish.price,
      line_total: dish.price * quantity,
      veg_type: dish.vegType,
      spice_level: dish.spiceLevel,
      allergens: dish.allergens,
    };
  });
  if (cart.restaurant && !cart.restaurant.isOpen) warnings.push(`${cart.restaurant.name} is closed right now.`);
  if (subtotal > profile.defaultBudget) warnings.push(`Subtotal ₹${subtotal} is above your usual budget of ₹${profile.defaultBudget}.`);
  if (cart.restaurant && cart.restaurant.city !== profile.city)
    warnings.push(`${cart.restaurant.name} is in ${cart.restaurant.city}; your delivery address is in ${profile.city}.`);

  const eta = cartEta(profile, cart);
  return {
    restaurant: cart.restaurant ? { id: cart.restaurant.id, name: cart.restaurant.name, is_open: cart.restaurant.isOpen } : null,
    items,
    item_count: cart.lines.reduce((s, l) => s + l.quantity, 0),
    subtotal,
    eta_minutes: eta?.eta ?? null,
    warnings,
    next_action: items.length
      ? "When the user is happy with the cart, call preview_order and show them the summary."
      : "The cart is empty. Use search_restaurants and add_to_cart.",
  };
}

export async function viewCart(db: Db, shopper: Shopper) {
  return cartView(shopper.profile, await loadCart(db, shopper.userId));
}

async function findDish(db: Db, dishId: string): Promise<Dish> {
  const [dish] = await db.select().from(dishes).where(eq(dishes.id, dishId.trim().toUpperCase()));
  if (!dish)
    throw new TwiggyError("UNKNOWN_DISH", `There is no dish with id "${dishId}".`, {
      next_action: "Use get_menu or search_restaurants to find a valid dish id (like D0001).",
    });
  return dish;
}

/** Throws ALLERGEN_CONFLICT / DIET_CONFLICT with safe alternatives from the same restaurant. */
export async function assertSafe(db: Db, profile: Profile, dish: Dish) {
  const v = violationsFor(dish, profile);
  if (!v.length) return;
  const allergen = v.find((x) => x.kind === "allergen");
  const code = allergen ? "ALLERGEN_CONFLICT" : "DIET_CONFLICT";
  throw new TwiggyError(code, `Not added: ${dish.name} (${dish.id}) is unsafe for this user: ${v.map((x) => x.message).join("; ")}.`, {
    violations: v.map((x) => x.message),
    safe_alternatives: await safeAlternativesFor(db, profile, dish),
    next_action: "Tell the user why, and offer one of the safe alternatives. Never work around an allergy or diet.",
  });
}

async function ensureCart(db: Db, userId: string): Promise<string> {
  await db.insert(carts).values({ userId }).onConflictDoNothing({ target: carts.userId });
  const [cart] = await db.select({ id: carts.id }).from(carts).where(eq(carts.userId, userId));
  return cart.id;
}

async function touchCart(db: Db, cartId: string, restaurantId: string | null) {
  await db
    .update(carts)
    .set({ restaurantId, version: sql`${carts.version} + 1`, updatedAt: new Date() })
    .where(eq(carts.id, cartId));
}

function assertLimits(lines: CartLine[]) {
  for (const l of lines)
    if (l.quantity > MAX_LINE_QUANTITY)
      throw new TwiggyError("QUANTITY_LIMIT", `At most ${MAX_LINE_QUANTITY} of one dish per order.`);
  const total = subtotalOf(lines);
  if (total > MAX_CART_TOTAL)
    throw new TwiggyError("CART_LIMIT", `A cart can be at most ₹${MAX_CART_TOTAL}; this change would make it ₹${total}.`);
}

export async function addToCart(
  db: Db,
  shopper: Shopper,
  input: { dish_id: string; quantity?: number; replace_cart?: boolean },
) {
  const { profile, userId } = shopper;
  const quantity = input.quantity ?? 1;
  const dish = await findDish(db, input.dish_id);
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, dish.restaurantId));

  await assertSafe(db, profile, dish);
  await assertOpen(db, profile, restaurant);

  const current = await loadCart(db, userId);
  if (current.restaurant && current.restaurant.id !== restaurant.id && !input.replace_cart)
    throw new TwiggyError(
      "CART_HAS_OTHER_RESTAURANT",
      `The cart has items from ${current.restaurant.name} (${current.restaurant.id}). A cart holds one restaurant at a time.`,
      { next_action: "Ask the user whether to start a new cart, then call add_to_cart again with replace_cart: true." },
    );

  const sameRestaurant = current.restaurant?.id === restaurant.id;
  const kept = sameRestaurant ? current.lines.filter((l) => l.dish.id !== dish.id) : [];
  const existing = sameRestaurant ? current.lines.find((l) => l.dish.id === dish.id)?.quantity ?? 0 : 0;
  const next = [...kept, { dish, quantity: existing + quantity }];
  assertLimits(next);

  const cartId = await ensureCart(db, userId);
  await db.transaction(async (tx) => {
    if (!sameRestaurant) await tx.delete(cartItems).where(eq(cartItems.cartId, cartId));
    await tx
      .insert(cartItems)
      .values({ cartId, dishId: dish.id, quantity: existing + quantity })
      .onConflictDoUpdate({ target: [cartItems.cartId, cartItems.dishId], set: { quantity: existing + quantity } });
    await touchCart(tx as unknown as Db, cartId, restaurant.id);
  });
  return { added: { dish_id: dish.id, name: dish.name, quantity }, cart: await viewCart(db, shopper) };
}

export async function updateCartItem(db: Db, shopper: Shopper, input: { dish_id: string; quantity: number }) {
  const { profile, userId } = shopper;
  const current = await loadCart(db, userId);
  const id = input.dish_id.trim().toUpperCase();
  const line = current.lines.find((l) => l.dish.id === id);
  if (!line || !current.cartId)
    throw new TwiggyError("NOT_IN_CART", `Dish "${input.dish_id}" is not in the cart.`, {
      next_action: "Call view_cart to see the dish ids in the cart, or add_to_cart to add a new dish.",
    });

  if (input.quantity === 0) {
    await db.delete(cartItems).where(and(eq(cartItems.cartId, current.cartId), eq(cartItems.dishId, id)));
    const remaining = current.lines.length - 1;
    await touchCart(db, current.cartId, remaining ? current.restaurant!.id : null);
  } else {
    if (input.quantity > line.quantity) await assertSafe(db, profile, line.dish); // never increase an unsafe line
    assertLimits(current.lines.map((l) => (l.dish.id === id ? { ...l, quantity: input.quantity } : l)));
    await db
      .update(cartItems)
      .set({ quantity: input.quantity })
      .where(and(eq(cartItems.cartId, current.cartId), eq(cartItems.dishId, id)));
    await touchCart(db, current.cartId, current.restaurant!.id);
  }
  return viewCart(db, shopper);
}

export async function clearCart(db: Db, userId: string) {
  const [cart] = await db.select({ id: carts.id }).from(carts).where(eq(carts.userId, userId));
  if (!cart) return;
  await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  await touchCart(db, cart.id, null);
}
