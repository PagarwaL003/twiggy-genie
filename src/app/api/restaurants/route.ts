import { z } from "zod";
import { searchRestaurants } from "@/server/domain/catalog";
import { query, shopperRoute } from "@/server/rest";

// GET /api/restaurants?query=dosa&cuisine=&veg_only=true&max_price=300&min_rating=4&max_eta_minutes=30
//   &spice_min=&spice_max=&exclude_allergens=soy&limit=5
// Search in the user's city. The profile's diet and allergens are always applied.
const bool = z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1");
const list = z.union([z.string(), z.array(z.string())]).transform((v) => (Array.isArray(v) ? v : v.split(",")));

const params = z.object({
  query: z.string().max(200).optional(),
  cuisine: z.string().max(40).optional(),
  veg_only: bool.optional(),
  max_price: z.coerce.number().int().positive().optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta_minutes: z.coerce.number().int().positive().optional(),
  spice_min: z.coerce.number().int().min(0).max(5).optional(),
  spice_max: z.coerce.number().int().min(0).max(5).optional(),
  exclude_allergens: list.optional(),
  limit: z.coerce.number().int().min(1).max(10).optional(),
});

export const GET = shopperRoute(({ db, shopper, req }) => searchRestaurants(db, shopper, query(req, params)));
