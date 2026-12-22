import { authenticate } from "@/server/auth/tokens";
import { toPublic } from "@/server/auth/users";
import { getDb } from "@/server/db/client";
import { unauthorized, withErrors } from "@/server/http";

// GET /api/me → { user, profile } for the logged-in user (cookie or Bearer token).
export const GET = withErrors(async (req: Request) => {
  const auth = await authenticate(await getDb(), req);
  if (!auth) return unauthorized();
  return Response.json(toPublic(auth.user, auth.profile));
});
