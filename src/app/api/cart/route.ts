import { clearCart, viewCart } from "@/server/domain/cart";
import { shopperRoute } from "@/server/rest";

// GET /api/cart: the cart with per-item safety warnings, subtotal and ETA.
export const GET = shopperRoute(({ db, shopper }) => viewCart(db, shopper));

// DELETE /api/cart: empty it.
export const DELETE = shopperRoute(async ({ db, shopper }) => {
  await clearCart(db, shopper.userId);
  return viewCart(db, shopper);
});
