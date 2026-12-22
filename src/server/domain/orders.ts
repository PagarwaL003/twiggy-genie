/**
 * Preview → place → track → cancel.
 *
 * The confirmation protocol lives here, in code, not in any prompt:
 *  - preview_order re-checks the whole cart and returns a confirmation id
 *    ("cf_" + 192 random bits), valid for 10 minutes, single use, tied to this
 *    user and to a hash of exactly what is in the cart.
 *  - place_order only succeeds with that id, if it is unexpired, unused, the
 *    cart is unchanged and every dish is still safe for the user. A retry with
 *    the same id returns the same order (idempotent).
 *  - Above ₹2,000 the FIRST place_order call always answers
 *    RECONFIRMATION_REQUIRED, so no single "place it now" call can spend that
 *    much; only a second call with the same id places the order.
 *
 * Order status is derived from time (see statusAt), so there is no background
 * worker to run on serverless; cancellation is the only stored transition.
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { orderEvents, orderPreviews, orders, type OrderLine, type Profile } from "@/server/db/schema";
import { assertOpen, violationsFor, type Shopper } from "./catalog";
import { cartEta, cartHash, clearCart, loadCart, subtotalOf, type LoadedCart } from "./cart";
import { TwiggyError, notFound } from "./errors";

export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
export const HIGH_VALUE_THRESHOLD = 2000;

const newId = (prefix: string, bytes: number) => prefix + randomBytes(bytes).toString("base64url");

function assertCartSafe(profile: Profile, cart: LoadedCart) {
  const unsafe = cart.lines
    .map((l) => ({ l, v: violationsFor(l.dish, profile) }))
    .filter((x) => x.v.length)
    .map(({ l, v }) => ({ dish_id: l.dish.id, name: l.dish.name, problems: v.map((x) => x.message) }));
  if (unsafe.length)
    throw new TwiggyError("UNSAFE_ITEMS_IN_CART", "Some items in the cart are not safe for this user and cannot be ordered.", {
      unsafe_items: unsafe,
      next_action: "Remove these items with update_cart_item (quantity 0), then preview again.",
    });
}

const linesOf = (cart: LoadedCart): OrderLine[] =>
  cart.lines.map((l) => ({ dishId: l.dish.id, name: l.dish.name, quantity: l.quantity, unitPrice: l.dish.price }));

const publicLines = (lines: OrderLine[]) =>
  lines.map((l) => ({ dish_id: l.dishId, name: l.name, quantity: l.quantity, unit_price: l.unitPrice, line_total: l.unitPrice * l.quantity }));

// ---------- preview ----------

export async function previewOrder(db: Db, shopper: Shopper, now = new Date()) {
  const { profile, userId } = shopper;
  const cart = await loadCart(db, userId);
  if (!cart.restaurant || !cart.lines.length)
    throw new TwiggyError("EMPTY_CART", "The cart is empty, so there is nothing to preview.", {
      next_action: "Add dishes with add_to_cart first.",
    });
  assertCartSafe(profile, cart);
  await assertOpen(db, profile, cart.restaurant);

  const subtotal = subtotalOf(cart.lines);
  const total = subtotal; // no delivery fee or taxes in this simulation
  const eta = cartEta(profile, cart)!;
  const highValue = total > HIGH_VALUE_THRESHOLD;
  const id = newId("cf_", 24);
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
  const items = linesOf(cart);

  await db.insert(orderPreviews).values({
    id,
    userId,
    restaurantId: cart.restaurant.id,
    cartHash: cartHash(cart),
    items,
    subtotal,
    total,
    etaMinutes: eta.eta,
    highValue,
    reconfirmState: highValue ? "required" : "none",
    expiresAt,
    createdAt: now,
  });

  const warnings: string[] = [];
  if (total > profile.defaultBudget) warnings.push(`Total ₹${total} is above the user's usual budget of ₹${profile.defaultBudget}.`);
  if (highValue) warnings.push(`Total is above ₹${HIGH_VALUE_THRESHOLD}: the user must confirm twice.`);
  if (cart.restaurant.city !== profile.city)
    warnings.push(`${cart.restaurant.name} is in ${cart.restaurant.city}; the delivery address is in ${profile.city}.`);

  return {
    confirmation_id: id,
    expires_at: expiresAt.toISOString(),
    restaurant: { id: cart.restaurant.id, name: cart.restaurant.name },
    items: publicLines(items),
    subtotal,
    total,
    eta_minutes: eta.eta,
    delivery_address: profile.addressLine,
    requires_reconfirmation: highValue,
    warnings,
    next_action:
      "Show this summary (items, total, ETA, address) to the user and ask for an explicit yes. " +
      "Only after they say yes, call place_order with this confirmation_id.",
  };
}

// ---------- place ----------

export async function placeOrder(db: Db, shopper: Shopper, confirmationId: string, now = new Date()) {
  const { profile, userId } = shopper;
  const [preview] = await db
    .select()
    .from(orderPreviews)
    .where(and(eq(orderPreviews.id, confirmationId.trim()), eq(orderPreviews.userId, userId)));
  // Same answer for "does not exist" and "belongs to someone else": no enumeration.
  if (!preview)
    throw new TwiggyError("INVALID_CONFIRMATION", "That confirmation id is not valid for this account.", {
      next_action: "Call preview_order, show the summary to the user, and use the confirmation_id it returns.",
    });

  if (preview.usedAt) {
    const [existing] = await db.select().from(orders).where(eq(orders.confirmationId, preview.id));
    if (existing) return { ...orderView(existing, now), already_placed: true };
  }
  if (preview.expiresAt.getTime() <= now.getTime())
    throw new TwiggyError("CONFIRMATION_EXPIRED", "This confirmation id has expired (they last 10 minutes).", {
      next_action: "Call preview_order again and get a fresh yes from the user.",
    });

  const cart = await loadCart(db, userId);
  if (!cart.restaurant || cartHash(cart) !== preview.cartHash)
    throw new TwiggyError("CART_CHANGED", "The cart changed after this preview, so the confirmation no longer matches.", {
      next_action: "Call preview_order again and show the new summary to the user.",
    });
  assertCartSafe(profile, cart);
  await assertOpen(db, profile, cart.restaurant);

  if (preview.highValue && preview.reconfirmState === "required") {
    await db.update(orderPreviews).set({ reconfirmState: "acknowledged" }).where(eq(orderPreviews.id, preview.id));
    throw new TwiggyError(
      "RECONFIRMATION_REQUIRED",
      `The total is ₹${preview.total}, which is above ₹${HIGH_VALUE_THRESHOLD}. The user must confirm again.`,
      {
        total: preview.total,
        next_action: `Tell the user the total is ₹${preview.total} (above ₹${HIGH_VALUE_THRESHOLD}) and ask them to confirm again. If they say yes, call place_order again with the same confirmation_id.`,
      },
    );
  }

  const eta = cartEta(profile, cart)!;
  const orderId = newId("ord_", 9);
  const placed = await db.transaction(async (tx) => {
    // Claim the confirmation atomically: only one request can ever use it.
    const claimed = await tx
      .update(orderPreviews)
      .set({ usedAt: now })
      .where(and(eq(orderPreviews.id, preview.id), isNull(orderPreviews.usedAt)))
      .returning({ id: orderPreviews.id });
    if (!claimed.length) return null;
    const [row] = await tx
      .insert(orders)
      .values({
        id: orderId,
        userId,
        restaurantId: cart.restaurant!.id,
        confirmationId: preview.id,
        items: preview.items,
        subtotal: preview.subtotal,
        total: preview.total,
        deliveryAddress: profile.addressLine, // snapshot: no tool can change where food goes
        deliveryLat: profile.lat,
        deliveryLng: profile.lng,
        prepMinutes: eta.prep,
        travelMinutes: eta.travel,
        etaMinutes: eta.eta,
        placedAt: now,
      })
      .returning();
    await tx.insert(orderEvents).values({ orderId, status: "PLACED", at: now });
    return row;
  });

  if (!placed) {
    // Lost a race with a concurrent call using the same id: return that order.
    const [existing] = await db.select().from(orders).where(eq(orders.confirmationId, preview.id));
    if (existing) return { ...orderView(existing, now), already_placed: true };
    throw new TwiggyError("INVALID_CONFIRMATION", "That confirmation id has already been used.");
  }
  await clearCart(db, userId);
  return orderView(placed, now);
}

// ---------- lifecycle (derived from time) ----------

export const STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStatus = (typeof STATUSES)[number] | "CANCELLED";

/** SIM_SPEED > 1 makes demo orders move faster (6 = a 30-minute order delivers in 5 minutes). */
export function simSpeed(): number {
  const n = Number(process.env.SIM_SPEED ?? "1");
  return Number.isFinite(n) && n > 0 ? n : 1;
}

type OrderRow = typeof orders.$inferSelect;

/** Minutes after placing at which each status starts (real minutes, before SIM_SPEED). */
export function milestones(o: Pick<OrderRow, "prepMinutes" | "etaMinutes">) {
  return {
    PLACED: 0,
    ACCEPTED: 1,
    PREPARING: 2,
    OUT_FOR_DELIVERY: Math.max(o.prepMinutes, 3),
    DELIVERED: Math.max(o.etaMinutes, o.prepMinutes + 1, 4),
  };
}

export function statusAt(o: Pick<OrderRow, "placedAt" | "cancelledAt" | "prepMinutes" | "etaMinutes">, now: Date, speed = simSpeed()): OrderStatus {
  if (o.cancelledAt) return "CANCELLED";
  const elapsed = ((now.getTime() - o.placedAt.getTime()) / 60000) * speed;
  const m = milestones(o);
  let status: OrderStatus = "PLACED";
  for (const s of STATUSES) if (elapsed >= m[s]) status = s;
  return status;
}

export function orderView(o: OrderRow, now = new Date(), speed = simSpeed()) {
  const status = statusAt(o, now, speed);
  const m = milestones(o);
  const at = (min: number) => new Date(o.placedAt.getTime() + (min * 60000) / speed).toISOString();
  const timeline = STATUSES.map((s) => ({ status: s, at: at(m[s]), reached: status !== "CANCELLED" && STATUSES.indexOf(s) <= STATUSES.indexOf(status as never) }));
  const remaining = Math.max(0, Math.ceil((o.placedAt.getTime() + (m.DELIVERED * 60000) / speed - now.getTime()) / 60000));
  return {
    order_id: o.id,
    status,
    restaurant_id: o.restaurantId,
    items: publicLines(o.items),
    total: o.total,
    delivery_address: o.deliveryAddress,
    placed_at: o.placedAt.toISOString(),
    eta_minutes: o.etaMinutes,
    estimated_delivery_at: at(m.DELIVERED),
    minutes_remaining: status === "DELIVERED" || status === "CANCELLED" ? 0 : remaining,
    timeline,
    ...(o.cancelledAt ? { cancelled_at: o.cancelledAt.toISOString(), cancel_reason: o.cancelReason } : {}),
    can_cancel: status === "PLACED" || status === "ACCEPTED",
  };
}

async function findOrder(db: Db, userId: string, orderId: string): Promise<OrderRow> {
  const [o] = await db.select().from(orders).where(and(eq(orders.id, orderId.trim()), eq(orders.userId, userId)));
  if (!o) throw notFound("order", orderId, "Use the order_id returned by place_order.");
  return o;
}

export async function trackOrder(db: Db, shopper: Shopper, orderId: string, now = new Date()) {
  return orderView(await findOrder(db, shopper.userId, orderId), now);
}

export async function cancelOrder(db: Db, shopper: Shopper, orderId: string, reason?: string, now = new Date()) {
  const o = await findOrder(db, shopper.userId, orderId);
  const status = statusAt(o, now);
  if (status === "CANCELLED") return { ...orderView(o, now), already_cancelled: true };
  if (status !== "PLACED" && status !== "ACCEPTED")
    throw new TwiggyError("CANNOT_CANCEL", `The order is already ${status} and can no longer be cancelled.`, {
      status,
      next_action: "Tell the user it can't be cancelled at this stage.",
    });
  const [row] = await db
    .update(orders)
    .set({ cancelledAt: now, cancelReason: reason?.slice(0, 200) ?? null })
    .where(and(eq(orders.id, o.id), isNull(orders.cancelledAt)))
    .returning();
  await db.insert(orderEvents).values({ orderId: o.id, status: "CANCELLED", at: now });
  return orderView(row ?? o, now);
}

export async function orderHistory(db: Db, shopper: Shopper, limit = 5, now = new Date()) {
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, shopper.userId))
    .orderBy(desc(orders.placedAt))
    .limit(Math.min(Math.max(limit, 1), 20));
  return {
    orders: rows.map((o) => {
      const v = orderView(o, now);
      return { order_id: v.order_id, status: v.status, restaurant_id: v.restaurant_id, total: v.total, placed_at: v.placed_at, items: v.items };
    }),
  };
}
