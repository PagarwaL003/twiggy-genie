import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/server/auth/session";
import { readCredential, revokeToken } from "@/server/auth/tokens";
import { getDb } from "@/server/db/client";
import { withErrors } from "@/server/http";

// POST /api/auth/logout: revokes the current token (so a copied cookie stops
// working too) and clears the cookie. Always succeeds.
export const POST = withErrors(async (req: Request) => {
  const token = readCredential(req);
  if (token) await revokeToken(await getDb(), token);
  return clearSessionCookie(NextResponse.json({ ok: true }));
});
