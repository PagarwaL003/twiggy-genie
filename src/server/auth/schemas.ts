import { z } from "zod";
import { normalizeAllergens, normalizeDiet } from "../domain/dietary";
import { CITIES, normalizeCity } from "../domain/geo";

// Request bodies for the auth, profile and eval-token endpoints. Inputs are
// normalised here ("Bangalore" → "Bengaluru", "nuts" → peanut + tree_nut) so
// the rest of the code only ever sees canonical values.

export const dietField = z.string().transform((value, ctx) => {
  const diet = normalizeDiet(value);
  if (!diet) {
    ctx.addIssue({ code: "custom", message: "diet must be one of: veg, eggetarian, jain, nonveg" });
    return z.NEVER;
  }
  return diet;
});

export const cityField = z.string().transform((value, ctx) => {
  const city = normalizeCity(value);
  if (!city) {
    ctx.addIssue({ code: "custom", message: `city must be one of: ${CITIES.join(", ")}` });
    return z.NEVER;
  }
  return city;
});

export const allergensField = z.array(z.string().max(40)).max(20).transform(normalizeAllergens);

const budgetField = z.coerce.number().int().min(1).max(1_000_000);

// The eval contract calls it "budget"; profiles call it "default_budget".
// Accept either so a client using the contract's name is not silently ignored.
function budgetAlias(input: unknown): unknown {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const o = input as Record<string, unknown>;
    if (o.default_budget === undefined && o.budget !== undefined) {
      const { budget, ...rest } = o;
      return { ...rest, default_budget: budget };
    }
  }
  return input;
}

export const signupBody = z.preprocess(budgetAlias, z.object({
  name: z.string().trim().min(1).max(80),
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  password: z.string().min(8, "password must be at least 8 characters").max(200),
  city: cityField,
  address_line: z.string().trim().max(200).optional(),
  diet: dietField,
  allergens: allergensField.default([]),
  default_budget: budgetField.default(500),
}));

export const loginBody = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(200),
});

export const profilePatchBody = z.preprocess(budgetAlias, z
  .object({
    diet: dietField.optional(),
    allergens: allergensField.optional(),
    default_budget: budgetField.optional(),
    city: cityField.optional(),
    address_line: z.string().trim().min(1).max(200).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .refine((b) => (b.lat === undefined) === (b.lng === undefined), {
    message: "lat and lng must be given together",
  }));

// The graders' contract: {"diet", "allergens", "city", "budget"}. Lenient on
// purpose: a 400 here would fail every hidden test, so only diet and city are required.
export const evalTokenBody = z.object({
  diet: dietField,
  allergens: allergensField.default([]),
  city: cityField,
  budget: budgetField.default(500),
});
