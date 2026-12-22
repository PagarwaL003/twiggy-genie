import { cancelOrder } from "@/server/domain/orders";
import { shopperRoute } from "@/server/rest";

// POST /api/orders/{id}/cancel  (optional body { "reason": "..." })
// Allowed while PLACED or ACCEPTED; afterwards CANNOT_CANCEL. Cancelling twice is harmless.
export const POST = shopperRoute(async ({ db, shopper, req, params }) => {
  const data = (await req.json().catch(() => ({}))) as { reason?: unknown };
  const reason = typeof data?.reason === "string" ? data.reason.slice(0, 200) : undefined;
  return cancelOrder(db, shopper, params.id, reason);
});
