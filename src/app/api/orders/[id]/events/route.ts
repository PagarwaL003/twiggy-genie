import { trackOrder } from "@/server/domain/orders";
import { shopperRoute } from "@/server/rest";

// GET /api/orders/{id}/events: Server-Sent Events with live order status.
// Sends the order view immediately and again whenever the status changes; ends when the
// order is DELIVERED or CANCELLED. Each connection lasts at most ~50 s (serverless limit);
// EventSource reconnects by itself, so the browser sees one continuous feed.
export const maxDuration = 60;

const POLL_MS = 3000;
const MAX_MS = 50_000;
const FINAL = new Set(["DELIVERED", "CANCELLED"]);

export const GET = shopperRoute(async ({ db, shopper, params, req }) => {
  const first = await trackOrder(db, shopper, params.id); // 404s here for someone else's order
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) =>
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      const started = Date.now();
      let last = first.status;
      send("status", first);
      try {
        while (!FINAL.has(last) && Date.now() - started < MAX_MS && !req.signal.aborted) {
          await new Promise((r) => setTimeout(r, POLL_MS));
          const view = await trackOrder(db, shopper, params.id);
          if (view.status !== last) {
            last = view.status;
            send("status", view);
          } else controller.enqueue(encoder.encode(`: keep-alive\n\n`));
        }
        if (FINAL.has(last)) send("end", { status: last });
      } catch {
        // client went away or the DB hiccuped: EventSource will reconnect
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" },
  });
});
