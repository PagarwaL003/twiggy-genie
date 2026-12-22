import { previewOrder } from "@/server/domain/orders";
import { shopperRoute } from "@/server/rest";

// POST /api/orders/preview → { confirmation_id, expires_at, items, total, eta_minutes, delivery_address,
//   requires_reconfirmation, warnings }. The id is single-use, valid 10 minutes, tied to this exact cart.
export const POST = shopperRoute(({ db, shopper }) => previewOrder(db, shopper), 201);
