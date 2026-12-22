import { evalTokenBody } from "@/server/auth/schemas";
import { issueToken } from "@/server/auth/tokens";
import { createEvalUser, toPublic } from "@/server/auth/users";
import { getDb } from "@/server/db/client";
import { parseBody, withErrors } from "@/server/http";

/**
 * POST /api/eval/token (contract required by the graders' automated tests)
 *
 * Body:  {"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}
 * Reply: {"token": "..."} plus a few extra fields for humans.
 *
 * Creates a brand-new user with exactly that profile (address = city centre)
 * and returns a token to use as `Authorization: Bearer <token>` on /mcp.
 */
export const POST = withErrors(async (req: Request) => {
  const parsed = await parseBody(req, evalTokenBody);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;

  const db = await getDb();
  const { user, profile } = await createEvalUser(db, {
    diet: b.diet,
    allergens: b.allergens,
    defaultBudget: b.budget,
    city: b.city,
  });
  const { token, expiresAt } = await issueToken(db, user.id, "mcp", "eval");

  return Response.json({
    token,
    token_type: "Bearer",
    expires_at: expiresAt.toISOString(),
    mcp_url: new URL("/mcp", req.url).toString(),
    user_id: user.id,
    profile: toPublic(user, profile).profile,
  });
});

// GET /api/eval/token: explains how to use the endpoint (handy in a browser).
export async function GET() {
  return Response.json({
    usage: "POST JSON to this URL to create a fresh test user and get an MCP bearer token.",
    example_body: { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 },
    diets: ["veg", "jain", "eggetarian", "nonveg"],
    cities: ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"],
    then: "Send 'Authorization: Bearer <token>' to /mcp.",
  });
}
