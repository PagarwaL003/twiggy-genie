import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { loginBody } from "@/server/auth/schemas";
import { setSessionCookie } from "@/server/auth/session";
import { issueToken } from "@/server/auth/tokens";
import { toPublic } from "@/server/auth/users";
import { getDb } from "@/server/db/client";
import { profiles, users } from "@/server/db/schema";
import { apiError, parseBody, withErrors } from "@/server/http";

// Checked when the email is unknown, so "no such user" and "wrong password"
// take about the same time and return the same error.
let dummyHash: Promise<string> | undefined;

// POST /api/auth/login → 200 { user, profile } and a session cookie.
export const POST = withErrors(async (req: Request) => {
  const parsed = await parseBody(req, loginBody);
  if (!parsed.ok) return parsed.response;
  const { email, password } = parsed.data;

  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.email, email));
  const stored = user?.passwordHash ?? (await (dummyHash ??= hashPassword("not-a-real-password")));
  const passwordOk = await verifyPassword(password, stored);
  if (!user?.passwordHash || !passwordOk) {
    return apiError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
  }

  const [profile] = await db.select().from(profiles).where(eq(profiles.userId, user.id));
  const { token, expiresAt } = await issueToken(db, user.id, "session", "web");
  return setSessionCookie(NextResponse.json(toPublic(user, profile)), token, expiresAt);
});
