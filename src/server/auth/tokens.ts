import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { authTokens, profiles, users, type Profile, type User } from "../db/schema";

/**
 * One credential system for everything:
 * - "session" tokens live in an httpOnly cookie for the web app;
 * - "mcp" tokens are sent as `Authorization: Bearer <token>` by MCP clients
 *   (Claude Desktop, Cursor, the graders' tests) and API callers.
 * Tokens are 256 random bits; only their SHA-256 hash is stored, so a database
 * leak does not leak usable tokens.
 */

export const SESSION_COOKIE = "twiggy_session";
export type TokenKind = "session" | "mcp";

const TTL_DAYS: Record<TokenKind, number> = { session: 30, mcp: 90 };
const PREFIX: Record<TokenKind, string> = { session: "tgs_", mcp: "tgm_" };
const LAST_USED_WRITE_INTERVAL_MS = 10 * 60 * 1000;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function issueToken(
  db: Db,
  userId: string,
  kind: TokenKind,
  label?: string,
): Promise<{ token: string; expiresAt: Date }> {
  const token = PREFIX[kind] + randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + TTL_DAYS[kind] * 24 * 60 * 60 * 1000);
  await db.insert(authTokens).values({ userId, kind, tokenHash: hashToken(token), label, expiresAt });
  return { token, expiresAt };
}

export async function revokeToken(db: Db, token: string): Promise<void> {
  await db.update(authTokens).set({ revokedAt: new Date() }).where(eq(authTokens.tokenHash, hashToken(token)));
}

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

/** The caller's token: a Bearer header wins over the session cookie. */
export function readCredential(req: Request): string | null {
  const auth = req.headers.get("authorization");
  const bearer = auth?.match(/^Bearer\s+(\S+)\s*$/i)?.[1];
  return bearer ?? readCookie(req.headers.get("cookie"), SESSION_COOKIE);
}

export type AuthContext = { user: User; profile: Profile; tokenKind: TokenKind };

/** Resolves a token to its user and profile, or null if missing, unknown, expired or revoked. */
export async function authenticateToken(db: Db, token: string | null): Promise<AuthContext | null> {
  if (!token) return null;
  const now = new Date();
  const [row] = await db
    .select({ token: authTokens, user: users, profile: profiles })
    .from(authTokens)
    .innerJoin(users, eq(users.id, authTokens.userId))
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(and(eq(authTokens.tokenHash, hashToken(token)), isNull(authTokens.revokedAt), gt(authTokens.expiresAt, now)))
    .limit(1);
  if (!row) return null;

  const last = row.token.lastUsedAt?.getTime() ?? 0;
  if (now.getTime() - last > LAST_USED_WRITE_INTERVAL_MS) {
    await db.update(authTokens).set({ lastUsedAt: now }).where(eq(authTokens.id, row.token.id));
  }
  return { user: row.user, profile: row.profile, tokenKind: row.token.kind };
}

export async function authenticate(db: Db, req: Request): Promise<AuthContext | null> {
  return authenticateToken(db, readCredential(req));
}
