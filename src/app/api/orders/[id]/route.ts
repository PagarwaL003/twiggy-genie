import { trackOrder } from "@/server/domain/orders";
import { shopperRoute } from "@/server/rest";

// GET /api/orders/{id}: status (derived from time), timeline, minutes remaining, can_cancel.
export const GET = shopperRoute(({ db, shopper, params }) => trackOrder(db, shopper, params.id));
