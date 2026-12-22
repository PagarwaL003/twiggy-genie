import type { z } from "zod";

/**
 * Small helpers shared by every API route, so all errors look the same:
 *   { "error": { "code": "SOME_CODE", "message": "what happened", ...details } }
 * Codes are stable and machine-readable; messages are written for humans and LLMs.
 */

export function apiError(status: number, code: string, message: string, details?: Record<string, unknown>) {
  return Response.json({ error: { code, message, ...details } }, { status });
}

export const unauthorized = () =>
  apiError(401, "UNAUTHORIZED", "Log in, or send a valid token as 'Authorization: Bearer <token>'.");

type Parsed<T> = { ok: true; data: T } | { ok: false; response: Response };

/** Reads a JSON body and validates it. On failure returns a ready 400 response. */
export async function parseBody<S extends z.ZodType>(req: Request, schema: S): Promise<Parsed<z.output<S>>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return { ok: false, response: apiError(400, "INVALID_JSON", "Request body must be valid JSON.") };
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ field: i.path.join(".") || "(body)", message: i.message }));
    const summary = issues.map((i) => `${i.field}: ${i.message}`).join("; ");
    return { ok: false, response: apiError(400, "INVALID_INPUT", summary, { issues }) };
  }
  return { ok: true, data: result.data };
}

/** Wraps a route handler so unexpected errors become a clean 500 instead of a stack trace. */
export function withErrors<A extends unknown[]>(handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (err) {
      console.error(err);
      return apiError(500, "INTERNAL", "Something went wrong on our side. Please try again.");
    }
  };
}
