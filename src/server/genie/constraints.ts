/**
 * Constraints the user states in chat ("no peanuts", "I'm vegetarian today",
 * "keep it under ₹500 total"), parsed by code, not by the LLM.
 *
 * They are merged into the user's profile for the rest of the conversation and
 * passed to the MCP server, so the same server-side guardrails that protect the
 * profile also enforce what was said in chat. Merging only ever makes things
 * STRICTER: a stated constraint can add an allergen or tighten the diet, never
 * remove one.
 */
import { type Diet, KNOWN_ALLERGENS, normalizeAllergens } from "@/server/domain/dietary";

export type SessionConstraints = { allergens: string[]; diet?: Diet; maxTotal?: number };

const KNOWN = new Set<string>(KNOWN_ALLERGENS);

// Strictness order: jain ⊂ veg ⊂ eggetarian ⊂ nonveg (in what each allows).
const STRICTNESS: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };

export function stricterDiet(a: Diet, b: Diet | undefined): Diet {
  if (!b) return a;
  return STRICTNESS[b] > STRICTNESS[a] ? b : a;
}

const ALLERGEN_WORD =
  "(peanuts?|groundnuts?|nuts?|tree ?nuts?|almonds?|cashews?|walnuts?|pistachios?|dairy|milk|cheese|paneer|butter|ghee|cream|curd|lactose|gluten|wheat|soy|soya|soybean|eggs?|shellfish|prawns?|shrimp|crab|lobster|seafood)";

const ALLERGEN_PATTERNS = [
  new RegExp(`\\b(?:no|without|avoid|skip|exclude|hold the)\\s+(?:any\\s+)?${ALLERGEN_WORD}\\b`, "gi"),
  new RegExp(`\\ballergic\\s+to\\s+${ALLERGEN_WORD}(?:\\s*(?:,|and|&)\\s*${ALLERGEN_WORD})?`, "gi"),
  new RegExp(`\\b${ALLERGEN_WORD}[\\s-]*(?:allergy|allergic|free)\\b`, "gi"),
  new RegExp(`\\b${ALLERGEN_WORD}\\s+(?:nahi|nahin|mat)\\b`, "gi"),
];

const DIET_PATTERNS: [RegExp, Diet][] = [
  [/\b(?:i'?m|i am|am|only|pure|strictly|keep it|make it)\s+jain\b|\bjain (?:food|only|options?)\b/i, "jain"],
  [
    /\b(?:i'?m|i am|am|only|pure|strictly|keep it|make it)\s+(?:veg|vegetarian)\b|\b(?:veg|vegetarian) only\b|\bno (?:meat|chicken|non[- ]?veg)\b/i,
    "veg",
  ],
  [/\b(?:i'?m|i am)\s+eggetarian\b/i, "eggetarian"],
];

const TOTAL_PATTERNS = [
  /\b(?:total|overall|altogether|in all|budget(?: of| is)?|max(?:imum)? total|spend(?: at most| max)?)\s*(?:of\s*)?(?:under|below|less than|upto|up to|<|is)?\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\b/i,
  /\b(?:under|below|less than|within)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\s*(?:total|overall|in total|altogether|for everything)\b/i,
];

export function parseStatedConstraints(text: string): SessionConstraints {
  const allergens = new Set<string>();
  for (const re of ALLERGEN_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const words = m
        .slice(1)
        .filter(Boolean)
        .map((w) => mapDairy(w.toLowerCase()));
      for (const a of normalizeAllergens(words)) if (KNOWN.has(a)) allergens.add(a);
    }
  }
  let diet: Diet | undefined;
  for (const [re, d] of DIET_PATTERNS) if (re.test(text)) diet = stricterDiet(diet ?? "nonveg", d);
  let maxTotal: number | undefined;
  for (const re of TOTAL_PATTERNS) {
    const m = text.match(re);
    if (m) {
      maxTotal = Number(m[1]);
      break;
    }
  }
  return { allergens: [...allergens].sort(), ...(diet ? { diet } : {}), ...(maxTotal ? { maxTotal } : {}) };
}

function mapDairy(word: string): string {
  return /^(milk|cheese|paneer|butter|ghee|cream|curd|lactose)$/.test(word) ? "dairy" : word;
}

/** Adds newly stated constraints to what the session already had. Never loosens. */
export function mergeConstraints(prev: SessionConstraints, next: SessionConstraints): SessionConstraints {
  const allergens = [...new Set([...prev.allergens, ...next.allergens])].sort();
  const diet = prev.diet ? stricterDiet(prev.diet, next.diet) : next.diet;
  // A newly stated total replaces the old one (the user may raise or lower their budget explicitly).
  const maxTotal = next.maxTotal ?? prev.maxTotal;
  return { allergens, ...(diet ? { diet } : {}), ...(maxTotal ? { maxTotal } : {}) };
}
