import { z } from "zod";
import { orderHistory, placeOrder } from "@/server/domain/orders";
import { body, query, shopperRoute } from "@/server/rest";

// POST /api/orders { "confirmation_id": "cf_..." }: place the previewed order.
// Fails with INVALID_CONFIRMATION, CONFIRMATION_EXPIRED, CART_CHANGED or, above ₹2,000 on the
// first call, RECONFIRMATION_REQUIRED. Repeating a successful call returns the same order.
const placeInput = z.object({ confirmation_id: z.string().min(1).max(100) });

export const POST = shopperRoute(
  async ({ db, shopper, req }) => placeOrder(db, shopper, (await body(req, placeInput)).confirmation_id),
  201,
);

// GET /api/orders?limit=5: recent orders, newest first, with live status.
const historyParams = z.object({ limit: z.coerce.number().int().min(1).max(20).optional() });

export const GET = shopperRoute(({ db, shopper, req }) => orderHistory(db, shopper, query(req, historyParams).limit));
