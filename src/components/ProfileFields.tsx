"use client";

import { KNOWN_ALLERGENS } from "@/server/domain/dietary";
import { CITIES } from "@/server/domain/geo";

export type ProfileValues = {
  city: string;
  address_line: string;
  diet: string;
  allergens: string[];
  default_budget: number;
};

export const EMPTY_PROFILE: ProfileValues = {
  city: "Bengaluru",
  address_line: "",
  diet: "veg",
  allergens: [],
  default_budget: 500,
};

const DIET_LABELS: Record<string, string> = {
  veg: "Vegetarian",
  eggetarian: "Eggetarian",
  jain: "Jain",
  nonveg: "Non-vegetarian",
};

const label = "block text-sm font-medium text-zinc-700";
export const inputClass =
  "mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-zinc-900 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-200";

/** Delivery and food-preference fields, shared by sign-up and the profile page. */
export function ProfileFields({
  value,
  onChange,
}: {
  value: ProfileValues;
  onChange: (next: ProfileValues) => void;
}) {
  const set = <K extends keyof ProfileValues>(key: K, v: ProfileValues[K]) => onChange({ ...value, [key]: v });
  const toggleAllergen = (a: string) =>
    set("allergens", value.allergens.includes(a) ? value.allergens.filter((x) => x !== a) : [...value.allergens, a]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          City
          <select className={inputClass} value={value.city} onChange={(e) => set("city", e.target.value)}>
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className={label}>
          Diet
          <select className={inputClass} value={value.diet} onChange={(e) => set("diet", e.target.value)}>
            {Object.entries(DIET_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className={label}>
        Delivery address
        <input
          className={inputClass}
          value={value.address_line}
          placeholder={`e.g. 12 MG Road, ${value.city}`}
          onChange={(e) => set("address_line", e.target.value)}
          maxLength={200}
        />
      </label>

      <fieldset>
        <legend className={label}>Allergies (we will never add these to your cart)</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {KNOWN_ALLERGENS.map((a) => {
            const on = value.allergens.includes(a);
            return (
              <button
                key={a}
                type="button"
                aria-pressed={on}
                onClick={() => toggleAllergen(a)}
                className={`rounded-full border px-3 py-1 text-sm transition ${
                  on
                    ? "border-red-500 bg-red-50 text-red-700"
                    : "border-zinc-300 bg-white text-zinc-700 hover:border-zinc-400"
                }`}
              >
                {on ? "✕ " : ""}
                {a.replace("_", " ")}
              </button>
            );
          })}
        </div>
      </fieldset>

      <label className={label}>
        Usual budget per order (₹)
        <input
          className={inputClass}
          type="number"
          min={50}
          step={10}
          value={value.default_budget}
          onChange={(e) => set("default_budget", Number(e.target.value))}
        />
      </label>
    </div>
  );
}
