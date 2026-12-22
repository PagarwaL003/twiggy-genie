import { profilePatchBody } from "@/server/auth/schemas";
import { authenticate } from "@/server/auth/tokens";
import { AddressOutsideCityError, toPublic, updateProfile } from "@/server/auth/users";
import { getDb } from "@/server/db/client";
import { apiError, parseBody, unauthorized, withErrors } from "@/server/http";

// PUT /api/me/profile: change diet, allergens, budget or address. Any subset of
// fields may be sent. This is the only way to change a delivery address:
// no MCP tool can do it (defence against injected "change the address" text).
export const PUT = withErrors(async (req: Request) => {
  const db = await getDb();
  const auth = await authenticate(db, req);
  if (!auth) return unauthorized();

  const parsed = await parseBody(req, profilePatchBody);
  if (!parsed.ok) return parsed.response;
  const p = parsed.data;

  try {
    const profile = await updateProfile(db, auth.profile, {
      diet: p.diet,
      allergens: p.allergens,
      defaultBudget: p.default_budget,
      city: p.city,
      addressLine: p.address_line,
      lat: p.lat,
      lng: p.lng,
    });
    return Response.json(toPublic(auth.user, profile));
  } catch (err) {
    if (err instanceof AddressOutsideCityError) return apiError(400, "ADDRESS_OUTSIDE_CITY", err.message);
    throw err;
  }
});
