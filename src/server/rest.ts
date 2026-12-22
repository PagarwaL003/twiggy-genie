/**
 * Shared plumbing for the REST commerce API (/api/restaurants, /api/cart, /api/orders).
 *
 * Every route is a thin wrapper over the same domain functions the MCP tools
 * call, so REST, MCP and Genie enforce exactly the same rules. Domain errors
 * (TwiggyError) become the same JSON shape the MCP tools return:
 *   { "error": { "code", "message", "next_action"?, "safe_alternatives"? } }
 */
import type { z } from "zod";
import { authenticate } from "@/server/auth/tokens";
import { type Db, getDb } from "@/server/db/client";
import type { Shopper } from "@/server/domain/catalog";
import { TwiggyError } from "@/server/domain/errors";
import { apiError, parseBody, unauthorized } from "@/server/http";

type Ctx = { params: Promise<Record<string, string>> };
type Handler = (args: { db: Db; shopper: Shopper; req: Request; params: Record<string, string> }) => Promise<Response | unknown>;

export function shopperRoute(handler: Handler, successStatus = 200) {
  return async (req: Request, ctx?: Ctx): Promise<Response> => {
    try {
      const db = await getDb();
      const auth = await authenticate(db, req);
      if (!auth) return unauthorized();
      const params = (await ctx?.params) ?? {};
      const out = await handler({ db, shopper: { userId: auth.user.id, profile: auth.profile }, req, params });
      return out instanceof Response ? out : Response.json(out, { status: successStatus });
    } catch (err) {
      if (err instanceof TwiggyError) return Response.json({ error: err.toJSON() }, { status: err.httpStatus });
      if (err instanceof InputError) return err.response;
      console.error(err);
      return apiError(500, "INTERNAL", "Something went wrong on our side. Please try again.");
    }
  };
}

class InputError extends Error {
  constructor(readonly response: Response) {
    super("invalid input");
  }
}

/** Validates the JSON body, or stops the route with a 400 in the standard shape. */
export async function body<S extends z.ZodType>(req: Request, schema: S): Promise<z.output<S>> {
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) throw new InputError(parsed.response);
  return parsed.data;
}

/** Validates query-string parameters (use z.coerce for numbers and booleans). */
export function query<S extends z.ZodType>(req: Request, schema: S): z.output<S> {
  const url = new URL(req.url);
  const raw: Record<string, unknown> = {};
  for (const key of new Set(url.searchParams.keys())) {
    const all = url.searchParams.getAll(key);
    raw[key] = all.length > 1 ? all : all[0];
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ field: i.path.join(".") || "(query)", message: i.message }));
    throw new InputError(
      apiError(400, "INVALID_INPUT", issues.map((i) => `${i.field}: ${i.message}`).join("; "), { issues }),
    );
  }
  return result.data;
}
