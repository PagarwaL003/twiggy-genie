/**
 * POST /api/genie/turn  { "message": "...", "session_id"?: "...", "stream"?: true }
 *
 * Auth: the login cookie (web app) or "Authorization: Bearer <token>" (evals).
 * stream (default true): NDJSON, one GenieEvent per line, as they happen
 *   (text deltas, tool calls with timings, cart, confirmation card, order, done).
 * stream: false: a single JSON object { session_id, reply, events, pending, model },
 *   used by the eval harness.
 */
import { z } from "zod";
import { authenticate } from "@/server/auth/tokens";
import { getDb } from "@/server/db/client";
import { type GenieEvent, runTurn } from "@/server/genie/engine";
import { configuredModels } from "@/server/genie/models";
import { parseBody, unauthorized, withErrors } from "@/server/http";

export const maxDuration = 60;

const body = z.object({
  message: z.string().trim().min(1).max(1000),
  session_id: z.string().max(64).nullish(),
  stream: z.boolean().optional(),
});

export const POST = withErrors(async (req: Request) => {
  const db = await getDb();
  const auth = await authenticate(db, req);
  if (!auth) return unauthorized();
  const parsed = await parseBody(req, body);
  if (!parsed.ok) return parsed.response;
  const { message, session_id, stream = true } = parsed.data;
  const shopper = { userId: auth.user.id, profile: auth.profile };
  const models = configuredModels();

  if (!stream) {
    const t0 = Date.now();
    const result = await runTurn({ db, shopper, sessionId: session_id, message, models });
    return Response.json({
      session_id: result.session_id,
      reply: result.reply,
      pending: result.state.pending,
      model: result.model,
      latency_ms: Date.now() - t0,
      events: result.events.filter((e) => e.type !== "text"),
    });
  }

  const encoder = new TextEncoder();
  const readable = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: GenieEvent) => controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
      try {
        await runTurn({ db, shopper, sessionId: session_id, message, models, emit: send });
      } catch (err) {
        console.error("[genie]", err);
        send({ type: "error", code: "INTERNAL", message: "Something went wrong on our side. Please try again." });
        send({ type: "done", reply: "Something went wrong on our side. Please try again.", pending: null, model: null });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(readable, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
});
