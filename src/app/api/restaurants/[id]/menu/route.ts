import { z } from "zod";
import { getMenu } from "@/server/domain/catalog";
import { query, shopperRoute } from "@/server/rest";

// GET /api/restaurants/R001/menu?safe_only=true
// Every dish is marked safe_for_you / blocked_reasons for the user's diet and allergens.
const params = z.object({ safe_only: z.enum(["true", "false"]).transform((v) => v === "true").optional() });

export const GET = shopperRoute(({ db, shopper, req, params: p }) =>
  getMenu(db, shopper, p.id, query(req, params)),
);
