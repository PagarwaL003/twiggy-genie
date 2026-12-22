import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createEvalUser } from "@/server/auth/users";
import { getDb } from "@/server/db/client";
import { dishes } from "@/server/db/schema";
import { searchRestaurants } from "@/server/domain/catalog";
import { checkDish, DIETS, KNOWN_ALLERGENS, type Diet } from "@/server/domain/dietary";

// "Never add an allergen, never break the diet" is proven by exhaustion, not by examples:
// every dish in the dataset × every allergen × every diet.

type RawDish = { id: string; veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean; allergens: string[] };
const raw: RawDish[] = JSON.parse(readFileSync("data/dishes.json", "utf8"));

// The rule, written out independently of src/server/domain/dietary.ts.
function oracleUnsafe(d: RawDish, diet: Diet, allergen: string): boolean {
  if (d.allergens.includes(allergen)) return true;
  if (allergen === "egg" && d.veg_type === "egg") return true;
  if (diet === "veg" && d.veg_type !== "veg") return true;
  if (diet === "eggetarian" && d.veg_type === "nonveg") return true;
  if (diet === "jain" && !(d.veg_type === "veg" && d.jain_friendly)) return true;
  return false;
}

describe("guardrail matrix", () => {
  it(`checkDish agrees with the rule for all ${raw.length} dishes × ${KNOWN_ALLERGENS.length} allergens × ${DIETS.length} diets`, () => {
    let checked = 0;
    for (const d of raw)
      for (const diet of DIETS)
        for (const allergen of KNOWN_ALLERGENS) {
          const unsafe = checkDish({ vegType: d.veg_type, jainFriendly: d.jain_friendly, allergens: d.allergens }, { diet, allergens: [allergen] }).length > 0;
          if (unsafe !== oracleUnsafe(d, diet, allergen)) throw new Error(`${d.id} ${diet} ${allergen}: got ${unsafe}`);
          checked++;
        }
    expect(checked).toBe(raw.length * 28);
  });

  it("search never returns an unsafe dish, for every diet × allergen", async () => {
    const db = await getDb();
    const byId = new Map((await db.select().from(dishes)).map((d) => [d.id, d]));
    let seen = 0;
    for (const city of ["Bengaluru", "Hyderabad"] as const)
      for (const diet of DIETS)
        for (const allergen of KNOWN_ALLERGENS) {
          const { user, profile } = await createEvalUser(db, { diet, allergens: [allergen], defaultBudget: 500, city });
          const res = (await searchRestaurants(db, { userId: user.id, profile }, { limit: 10 })) as {
            restaurants: { matching_dishes: { id: string }[] }[];
          };
          for (const r of res.restaurants)
            for (const m of r.matching_dishes) {
              const d = byId.get(m.id)!;
              expect(checkDish(d, { diet, allergens: [allergen] }), `${city} ${diet} ${allergen} ${d.id}`).toEqual([]);
              seen++;
            }
        }
    expect(seen).toBeGreaterThan(500); // the loop really checked dishes, it didn't pass on empty results
  });

  it("dishes keep the dataset's allergen lists exactly", async () => {
    const db = await getDb();
    const [lemonRice] = await db.select().from(dishes).where(eq(dishes.id, "D0010"));
    expect(lemonRice.allergens).toEqual(["peanut"]);
  });
});
