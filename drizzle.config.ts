import { defineConfig } from "drizzle-kit";

// Used by `npm run db:generate` to turn src/server/db/schema.ts into SQL
// migrations in ./drizzle. Applying them is done by our own scripts
// (scripts/migrate.ts for Postgres, and automatically for local PGlite).
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
});
