/**
 * Diet and allergen rules. This is the core of the guardrails: cart, preview and
 * place_order (Day 2) all call checkDish(), so the rules hold for every caller,
 * whether that is Genie, an MCP client such as Claude Desktop, or the graders' agent.
 */

export const DIETS = ["veg", "eggetarian", "jain", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

// The 7 allergens that appear in data/dishes.json.
export const KNOWN_ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;

const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg",
  vegetarian: "veg",
  eggetarian: "eggetarian",
  egg: "eggetarian",
  jain: "jain",
  nonveg: "nonveg",
  "non-veg": "nonveg",
  non_veg: "nonveg",
  "non veg": "nonveg",
  "non-vegetarian": "nonveg",
};

export function normalizeDiet(input: string): Diet | null {
  return DIET_ALIASES[input.trim().toLowerCase()] ?? null;
}

// Words people use → the dataset's allergen names. "nuts" is ambiguous, so it
// maps to both nut allergens (the cautious choice for an allergy).
const ALLERGEN_SYNONYMS: Record<string, string[]> = {
  dairy: ["dairy"],
  milk: ["dairy"],
  lactose: ["dairy"],
  cheese: ["dairy"],
  paneer: ["dairy"],
  gluten: ["gluten"],
  wheat: ["gluten"],
  soy: ["soy"],
  soya: ["soy"],
  soybean: ["soy"],
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  tree_nut: ["tree_nut"],
  "tree nut": ["tree_nut"],
  "tree nuts": ["tree_nut"],
  treenut: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  walnut: ["tree_nut"],
  pistachio: ["tree_nut"],
  egg: ["egg"],
  eggs: ["egg"],
  shellfish: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
  lobster: ["shellfish"],
  seafood: ["shellfish"],
};

/**
 * ["Peanuts", "milk", "nuts"] → ["dairy", "peanut", "tree_nut"] (sorted, unique).
 * Unknown words are kept as lower-case slugs rather than dropped, so a user's
 * stated allergy is never silently lost.
 */
export function normalizeAllergens(input: string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const key = raw.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
    if (!key) continue;
    const mapped = ALLERGEN_SYNONYMS[key] ?? ALLERGEN_SYNONYMS[key.replace(/ /g, "_")];
    if (mapped) mapped.forEach((a) => out.add(a));
    else out.add(key.replace(/ /g, "_"));
  }
  return [...out].sort();
}

export type DishFacts = { vegType: "veg" | "egg" | "nonveg"; jainFriendly: boolean; allergens: string[] };
export type DietaryNeeds = { diet: Diet; allergens: string[] };

export type Violation =
  | { kind: "allergen"; allergen: string; message: string }
  | { kind: "diet"; diet: Diet; message: string };

export function dietAllows(diet: Diet, dish: Pick<DishFacts, "vegType" | "jainFriendly">): boolean {
  switch (diet) {
    case "veg":
      return dish.vegType === "veg";
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly;
    case "nonveg":
      return true;
  }
}

/** Every reason this dish is unsafe for this person. Empty array = safe. */
export function checkDish(dish: DishFacts, needs: DietaryNeeds): Violation[] {
  const violations: Violation[] = [];

  for (const allergen of needs.allergens) {
    // An egg allergy also rules out dishes typed as "egg", whatever their allergen list says.
    const hit = dish.allergens.includes(allergen) || (allergen === "egg" && dish.vegType === "egg");
    if (hit) violations.push({ kind: "allergen", allergen, message: `contains ${allergen.replace("_", " ")}` });
  }

  if (!dietAllows(needs.diet, dish)) {
    const what = needs.diet === "jain" ? "not Jain-friendly" : `not suitable for a ${needs.diet} diet`;
    violations.push({ kind: "diet", diet: needs.diet, message: `${what} (${dish.vegType})` });
  }

  return violations;
}
