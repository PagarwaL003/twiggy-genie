/**
 * Remote MCP endpoint: Streamable HTTP at /mcp, stateless, one MCP server
 * instance per request. Works for both the 2026-07-28 protocol and 2025-era
 * clients (MCP Inspector, mcp-remote for Claude Desktop, Cursor).
 *
 * Auth: "Authorization: Bearer <token>" (a token from /api/eval/token or the
 * /connect page). The token is checked here, before any MCP code runs; the
 * resolved user is passed to the per-request server through authInfo.
 */
import { createMcpHandler } from "@modelcontextprotocol/server";
import { authenticateToken } from "@/server/auth/tokens";
import { getDb } from "@/server/db/client";
import type { Shopper } from "@/server/domain/catalog";
import { buildMcpServer } from "@/server/mcp/server";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate",
};

const handler = createMcpHandler(
  async (ctx) => {
    const shopper = ctx.authInfo?.extra?.shopper as Shopper | undefined;
    if (!shopper) throw new Error("MCP server built without an authenticated user");
    return buildMcpServer(await getDb(), shopper);
  },
  { onerror: (err) => console.error("[mcp]", err.message) },
);

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function unauthorized(reason: string): Response {
  return withCors(
    Response.json(
      {
        error: {
          code: "UNAUTHORIZED",
          message: `${reason} Send "Authorization: Bearer <token>". Get a test token with POST /api/eval/token.`,
        },
      },
      { status: 401, headers: { "WWW-Authenticate": `Bearer realm="twiggy", error="invalid_token"` } },
    ),
  );
}

async function serve(req: Request): Promise<Response> {
  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(\S+)$/i);
  if (!match) return unauthorized("Missing bearer token.");

  const db = await getDb();
  const auth = await authenticateToken(db, match[1]);
  if (!auth) return unauthorized("Invalid or expired token.");

  const shopper: Shopper = { userId: auth.user.id, profile: auth.profile };
  try {
    const res = await handler.fetch(req, {
      authInfo: { token: match[1], clientId: auth.user.id, scopes: [], extra: { shopper } },
    });
    return withCors(res);
  } catch (err) {
    console.error("[mcp] request failed", err);
    return withCors(Response.json({ error: { code: "INTERNAL", message: "MCP request failed." } }, { status: 500 }));
  }
}

export const POST = serve;
export const GET = serve;
export const DELETE = serve;
export const OPTIONS = async () => new Response(null, { status: 204, headers: CORS });
