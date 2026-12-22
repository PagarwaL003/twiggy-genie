import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { authenticate, issueToken } from "@/server/auth/tokens";
import { getDb } from "@/server/db/client";
import { authTokens } from "@/server/db/schema";
import { apiError, parseBody, unauthorized, withErrors } from "@/server/http";

// Personal MCP tokens for the logged-in user (used by the /connect page).
// Only a browser session can create or list them, so a leaked MCP token can't mint more.

async function sessionUser(req: Request) {
  const auth = await authenticate(await getDb(), req);
  if (!auth) return { error: unauthorized() };
  if (auth.tokenKind !== "session")
    return { error: apiError(403, "SESSION_REQUIRED", "Create MCP tokens from the web app while logged in.") };
  return { auth };
}

// GET /api/me/tokens → the user's MCP tokens (never the secret itself).
export const GET = withErrors(async (req: Request) => {
  const { auth, error } = await sessionUser(req);
  if (error) return error;
  const db = await getDb();
  const rows = await db
    .select()
    .from(authTokens)
    .where(and(eq(authTokens.userId, auth.user.id), eq(authTokens.kind, "mcp")))
    .orderBy(desc(authTokens.createdAt))
    .limit(20);
  return Response.json({
    tokens: rows.map((t) => ({
      id: t.id,
      label: t.label,
      created_at: t.createdAt,
      expires_at: t.expiresAt,
      last_used_at: t.lastUsedAt,
      revoked: Boolean(t.revokedAt),
    })),
  });
});

// POST /api/me/tokens { "label"?: "Claude Desktop" } → { token, expires_at }. The token is shown once.
const input = z.object({ label: z.string().trim().max(60).optional() });

export const POST = withErrors(async (req: Request) => {
  const { auth, error } = await sessionUser(req);
  if (error) return error;
  const parsed = await parseBody(req, input);
  if (!parsed.ok) return parsed.response;
  const { token, expiresAt } = await issueToken(await getDb(), auth.user.id, "mcp", parsed.data.label || "MCP client");
  return Response.json({ token, expires_at: expiresAt.toISOString() }, { status: 201 });
});

// DELETE /api/me/tokens?id=<uuid> → revoke one of the user's tokens.
export const DELETE = withErrors(async (req: Request) => {
  const { auth, error } = await sessionUser(req);
  if (error) return error;
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return apiError(400, "INVALID_INPUT", "Pass ?id=<token id>.");
  const db = await getDb();
  const updated = await db
    .update(authTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(authTokens.id, id), eq(authTokens.userId, auth.user.id), eq(authTokens.kind, "mcp")))
    .returning({ id: authTokens.id });
  if (!updated.length) return apiError(404, "NOT_FOUND", "No such token on your account.");
  return Response.json({ revoked: id });
});
