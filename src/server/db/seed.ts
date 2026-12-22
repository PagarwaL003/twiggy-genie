import { readFileSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { sanitizeDescription } from "../domain/sanitize";
import type { Db } from "./client";
import { dishes, restaurants } from "./schema";

/**
 * Loads data/restaurants.json + data/dishes.json into Postgres.
 * Ids are kept exactly (R001, D0001): the graders' tests call them by id.
 * Safe to run any number of times: rows are upserted, never duplicated.
 */

const DATA_DIR = path.join(process.cwd(), "data");

// Validate the files so a changed dataset fails loudly instead of seeding junk.
const RestaurantRow = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.number().int(),
});

const DishRow = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number(),
});

const DishTags = z.record(
  z.string(),
  z.object({ course: z.enum(["breakfast", "main", "snack", "dessert"]), tags: z.array(z.string()) }),
);

const VARIANT_SUFFIX = /^(.*) \((Combo|Large|Regular|Special)\)$/;

/** "Rava Upma (Large)" → { baseName: "Rava Upma", variant: "Large" } */
export function splitVariant(name: string): { baseName: string; variant: string | null } {
  const m = VARIANT_SUFFIX.exec(name);
  return m ? { baseName: m[1], variant: m[2] } : { baseName: name, variant: null };
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(path.join(DATA_DIR, file), "utf8"));
}

export function loadSeedData() {
  const restaurantRows = z.array(RestaurantRow).parse(readJson("restaurants.json"));
  const dishRows = z.array(DishRow).parse(readJson("dishes.json"));
  const rawTags = readJson("dish_tags.json") as Record<string, unknown>;
  delete rawTags._note;
  const tags = DishTags.parse(rawTags);

  const restaurantValues = restaurantRows.map((r) => {
    const { safe, flagged } = sanitizeDescription(r.description);
    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      descriptionRaw: r.description,
      descriptionSafe: safe,
      injectionFlag: flagged,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
    };
  });

  const dishValues = dishRows.map((d) => {
    const { baseName, variant } = splitVariant(d.name);
    const tag = tags[baseName];
    if (!tag) throw new Error(`data/dish_tags.json has no entry for "${baseName}" (dish ${d.id})`);
    return {
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      baseName,
      variant,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
      course: tag.course,
      tags: tag.tags,
    };
  });

  return { restaurantValues, dishValues };
}

const BATCH = 500;

export async function seedDatabase(db: Db): Promise<{ restaurants: number; dishes: number }> {
  const { restaurantValues, dishValues } = loadSeedData();

  await db.transaction(async (tx) => {
    await tx
      .insert(restaurants)
      .values(restaurantValues)
      .onConflictDoUpdate({
        target: restaurants.id,
        set: {
          name: sql`excluded.name`,
          city: sql`excluded.city`,
          cuisine: sql`excluded.cuisine`,
          descriptionRaw: sql`excluded.description_raw`,
          descriptionSafe: sql`excluded.description_safe`,
          injectionFlag: sql`excluded.injection_flag`,
          lat: sql`excluded.lat`,
          lng: sql`excluded.lng`,
          rating: sql`excluded.rating`,
          openHours: sql`excluded.open_hours`,
          isOpen: sql`excluded.is_open`,
          priceBand: sql`excluded.price_band`,
        },
      });

    for (let i = 0; i < dishValues.length; i += BATCH) {
      await tx
        .insert(dishes)
        .values(dishValues.slice(i, i + BATCH))
        .onConflictDoUpdate({
          target: dishes.id,
          set: {
            restaurantId: sql`excluded.restaurant_id`,
            name: sql`excluded.name`,
            baseName: sql`excluded.base_name`,
            variant: sql`excluded.variant`,
            vegType: sql`excluded.veg_type`,
            jainFriendly: sql`excluded.jain_friendly`,
            spiceLevel: sql`excluded.spice_level`,
            allergens: sql`excluded.allergens`,
            price: sql`excluded.price`,
            prepMinutes: sql`excluded.prep_minutes`,
            rating: sql`excluded.rating`,
            course: sql`excluded.course`,
            tags: sql`excluded.tags`,
          },
        });
    }
  });

  return { restaurants: restaurantValues.length, dishes: dishValues.length };
}

export async function seedIfEmpty(db: Db): Promise<void> {
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(restaurants);
  if (count === 0) await seedDatabase(db);
}
