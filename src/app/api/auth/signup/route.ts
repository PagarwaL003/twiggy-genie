import { NextResponse } from "next/server";
import { signupBody } from "@/server/auth/schemas";
import { setSessionCookie } from "@/server/auth/session";
import { issueToken } from "@/server/auth/tokens";
import { createUser, EmailTakenError, toPublic } from "@/server/auth/users";
import { getDb } from "@/server/db/client";
import { apiError, parseBody, withErrors } from "@/server/http";

// POST /api/auth/signup → 201 { user, profile } and a session cookie.
export const POST = withErrors(async (req: Request) => {
  const parsed = await parseBody(req, signupBody);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;

  const db = await getDb();
  try {
    const { user, profile } = await createUser(
      db,
      { name: b.name, email: b.email, password: b.password },
      { diet: b.diet, allergens: b.allergens, defaultBudget: b.default_budget, city: b.city, addressLine: b.address_line },
    );
    const { token, expiresAt } = await issueToken(db, user.id, "session", "web");
    return setSessionCookie(NextResponse.json(toPublic(user, profile), { status: 201 }), token, expiresAt);
  } catch (err) {
    if (err instanceof EmailTakenError) return apiError(409, "EMAIL_TAKEN", err.message);
    throw err;
  }
});
