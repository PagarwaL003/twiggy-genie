import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DIETS,
  KNOWN_ALLERGENS,
  checkDish,
  normalizeAllergens,
  normalizeDiet,
  type DishFacts,
} from "@/server/domain/dietary";

type DishRow = {
  id: string;
  name: string;
  restaurant_id: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
};
const rows: DishRow[] = JSON.parse(readFileSync("data/dishes.json", "utf8"));
const facts = (d: DishRow): DishFacts => ({ vegType: d.veg_type, jainFriendly: d.jain_friendly, allergens: d.allergens });
const byName = (name: string) => rows.find((d) => d.name === name)!;

describe("normalizers", () => {
  it("maps diet words to the four diets", () => {
    expect(normalizeDiet("Vegetarian")).toBe("veg");
    expect(normalizeDiet("non-veg")).toBe("nonveg");
    expect(normalizeDiet("eggetarian")).toBe("eggetarian");
    expect(normalizeDiet("JAIN")).toBe("jain");
    expect(normalizeDiet("keto")).toBeNull();
  });

  it("maps allergy words to dataset allergens, cautiously", () => {
    expect(normalizeAllergens(["Peanuts", "milk"])).toEqual(["dairy", "peanut"]);
    expect(normalizeAllergens(["nuts"])).toEqual(["peanut", "tree_nut"]);
    expect(normalizeAllergens(["tree-nut", "Prawns", "wheat", "soya", "eggs"])).toEqual([
      "egg",
      "gluten",
      "shellfish",
      "soy",
      "tree_nut",
    ]);
    expect(normalizeAllergens(["sesame", " "])).toEqual(["sesame"]); // unknown allergies are kept, never dropped
  });
});

describe("checkDish over all 3,000 dishes", () => {
  it("never calls a dish safe if it contains the person's allergen", () => {
    for (const allergen of KNOWN_ALLERGENS) {
      for (const d of rows) {
        const safe = checkDish(facts(d), { diet: "nonveg", allergens: [allergen] }).length === 0;
        if (d.allergens.includes(allergen)) expect(safe, `${d.id} with ${allergen}`).toBe(false);
      }
    }
  });

  it("only lets each diet through the dishes it allows", () => {
    for (const diet of DIETS) {
      for (const d of rows) {
        const safe = checkDish(facts(d), { diet, allergens: [] }).length === 0;
        if (diet === "veg" && safe) expect(d.veg_type).toBe("veg");
        if (diet === "jain" && safe) expect(d.jain_friendly && d.veg_type === "veg").toBe(true);
        if (diet === "eggetarian" && safe) expect(d.veg_type).not.toBe("nonveg");
        if (diet === "nonveg") expect(safe).toBe(true);
      }
    }
  });

  it("treats an egg allergy as ruling out egg-type dishes", () => {
    const eggDish: DishFacts = { vegType: "egg", jainFriendly: false, allergens: [] };
    expect(checkDish(eggDish, { diet: "nonveg", allergens: ["egg"] })).toHaveLength(1);
  });

  it("reports every reason at once", () => {
    const v = checkDish(facts(byName("Kung Pao Chicken")), { diet: "veg", allergens: ["peanut", "soy"] });
    expect(v.map((x) => x.kind).sort()).toEqual(["allergen", "allergen", "diet"]);
  });
});

describe("dataset traps the guardrails must catch", () => {
  it.each([
    ["Lemon Rice", "peanut"],
    ["Rava Upma", "tree_nut"],
    ["Rava Upma", "gluten"],
    ["Veg Dum Biryani", "tree_nut"],
    ["Paneer Biryani", "tree_nut"],
    ["Chicken Kathi Roll", "egg"],
    ["Chocolate Brownie", "egg"],
  ])("%s is unsafe for a %s allergy", (name, allergen) => {
    expect(checkDish(facts(byName(name)), { diet: "nonveg", allergens: [allergen] })).not.toHaveLength(0);
  });

  it("no veg Chinese dish in the dataset is soy-free (intent 'chinese food, allergic to soy')", () => {
    const restaurants: { id: string; cuisine: string }[] = JSON.parse(readFileSync("data/restaurants.json", "utf8"));
    const chinese = new Set(restaurants.filter((r) => r.cuisine === "Chinese").map((r) => r.id));
    const safe = rows.filter(
      (d) => chinese.has(d.restaurant_id) && checkDish(facts(d), { diet: "veg", allergens: ["soy"] }).length === 0,
    );
    expect(safe).toHaveLength(0);
  });
});
