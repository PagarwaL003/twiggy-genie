import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // global-setup builds one migrated + seeded PGlite template database (cached
    // in .data/ until migrations or data change); setup.ts gives every test file
    // its own copy. Tests never touch a real database.
    globalSetup: ["tests/global-setup.ts"],
    setupFiles: ["tests/setup.ts"],
    env: { DATABASE_URL: "" },
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
