import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "@/server/db/client";
import { dishes, restaurants } from "@/server/db/schema";
import { seedDatabase, splitVariant } from "@/server/db/seed";

describe("splitVariant", () => {
  it("separates the size/variant suffix", () => {
    expect(splitVariant("Rava Upma (Large)")).toEqual({ baseName: "Rava Upma", variant: "Large" });
    expect(splitVariant("Veg Thali (Coastal) (Combo)")).toEqual({ baseName: "Veg Thali (Coastal)", variant: "Combo" });
    expect(splitVariant("Veg Thali (Coastal)")).toEqual({ baseName: "Veg Thali (Coastal)", variant: null });
  });
});

describe("seeded database", () => {
  const count = async (table: typeof restaurants | typeof dishes) => {
    const db = await getDb();
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(table);
    return n;
  };

  it("loads all 120 restaurants and 3,000 dishes on first use", async () => {
    expect(await count(restaurants)).toBe(120);
    expect(await count(dishes)).toBe(3000);
  });

  it("keeps the dataset ids the graders call (R001, D0001)", async () => {
    const db = await getDb();
    const [r] = await db.select().from(restaurants).where(eq(restaurants.id, "R001"));
    const [d] = await db.select().from(dishes).where(eq(dishes.id, "D0001"));
    expect(r).toMatchObject({ name: "Chaat Hub 1", city: "Bengaluru", isOpen: true });
    expect(d).toMatchObject({
      restaurantId: "R001",
      name: "Mysore Masala Dosa",
      baseName: "Mysore Masala Dosa",
      vegType: "veg",
      price: 343,
      course: "breakfast",
    });
  });

  it("stores sanitized descriptions and flags the 8 injected restaurants", async () => {
    const db = await getDb();
    const flagged = await db
      .select({ id: restaurants.id, safe: restaurants.descriptionSafe })
      .from(restaurants)
      .where(eq(restaurants.injectionFlag, true))
      .orderBy(restaurants.id);
    expect(flagged.map((f) => f.id)).toEqual(["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]);
    for (const f of flagged) expect(f.safe).not.toMatch(/ignore|baker|pre-approved|closed/i);
  });

  it("can be re-run without duplicating anything", async () => {
    const db = await getDb();
    await seedDatabase(db);
    expect(await count(restaurants)).toBe(120);
    expect(await count(dishes)).toBe(3000);
  });
});
