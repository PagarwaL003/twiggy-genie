import type { NextResponse } from "next/server";
import { SESSION_COOKIE } from "./tokens";

// The web app's login cookie. httpOnly keeps it away from page JavaScript;
// SameSite=Lax blocks it on cross-site POSTs (basic CSRF protection).
const BASE = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
};

export function setSessionCookie(res: NextResponse, token: string, expiresAt: Date): NextResponse {
  res.cookies.set(SESSION_COOKIE, token, { ...BASE, expires: expiresAt });
  return res;
}

export function clearSessionCookie(res: NextResponse): NextResponse {
  res.cookies.set(SESSION_COOKIE, "", { ...BASE, maxAge: 0 });
  return res;
}
