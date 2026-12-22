import { closeDb, getDb } from "../src/server/db/client";
import { seedDatabase } from "../src/server/db/seed";

// Upserts the dataset into whatever getDb() points at (Neon when DATABASE_URL
// is set, otherwise local PGlite). Safe to run repeatedly.
async function main() {
  const db = await getDb();
  const counts = await seedDatabase(db);
  console.log(`Seeded ${counts.restaurants} restaurants and ${counts.dishes} dishes.`);
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
