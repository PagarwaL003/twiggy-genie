import { z } from "zod";
import { updateCartItem } from "@/server/domain/cart";
import { body, shopperRoute } from "@/server/rest";

// PATCH /api/cart/items/D0001 { "quantity": 2 }   (0 removes the line)
const input = z.object({ quantity: z.number().int().min(0).max(20) });

export const PATCH = shopperRoute(async ({ db, shopper, req, params }) =>
  updateCartItem(db, shopper, { dish_id: params.dishId, quantity: (await body(req, input)).quantity }),
);

// DELETE /api/cart/items/D0001: remove the line.
export const DELETE = shopperRoute(({ db, shopper, params }) => updateCartItem(db, shopper, { dish_id: params.dishId, quantity: 0 }));
