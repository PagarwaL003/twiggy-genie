import { z } from "zod";
import { addToCart } from "@/server/domain/cart";
import { body, shopperRoute } from "@/server/rest";

// POST /api/cart/items { "dish_id": "D0001", "quantity": 1, "replace_cart": false }
// Refused with ALLERGEN_CONFLICT / DIET_CONFLICT (plus safe alternatives) for unsafe dishes,
// CART_HAS_OTHER_RESTAURANT unless replace_cart, RESTAURANT_CLOSED for closed restaurants.
const input = z.object({
  dish_id: z.string().min(1).max(20),
  quantity: z.number().int().min(1).max(20).optional(),
  replace_cart: z.boolean().optional(),
});

export const POST = shopperRoute(async ({ db, shopper, req }) => addToCart(db, shopper, await body(req, input)), 201);
