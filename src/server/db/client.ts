import { cpSync, existsSync } from "node:fs";
import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

/**
 * One database handle for the whole server.
 *
 * - DATABASE_URL set (Vercel + Neon, or any Postgres): connect with postgres.js.
 *   Migrations and the seed are applied by `npm run db:migrate` / `db:seed`.
 * - DATABASE_URL not set (local dev, tests): use PGlite, an in-process Postgres.
 *   It migrates and seeds itself on first use, so `npm run dev` needs no setup.
 *   PGLITE_DIR picks where it lives; "memory://" gives a throwaway DB for tests.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const MIGRATIONS_FOLDER = path.join(process.cwd(), "drizzle");

// Survive Next.js hot reloads in dev: keep the handle on globalThis.
const globalForDb = globalThis as unknown as {
  __twiggyDb?: Promise<Db>;
  __twiggyDbClose?: () => Promise<void>;
};

/** Closes the shared connection (used by tests and scripts so processes can exit). */
export async function closeDb(): Promise<void> {
  const close = globalForDb.__twiggyDbClose;
  globalForDb.__twiggyDb = undefined;
  globalForDb.__twiggyDbClose = undefined;
  await close?.();
}

export function getDb(): Promise<Db> {
  if (!globalForDb.__twiggyDb) {
    globalForDb.__twiggyDb = createDb().catch((err) => {
      globalForDb.__twiggyDb = undefined; // let the next call retry
      throw err;
    });
  }
  return globalForDb.__twiggyDb;
}

async function createDb(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    // prepare:false is required behind Neon's pooled (PgBouncer) endpoint.
    const client = postgres(url, { prepare: false, max: 5 });
    globalForDb.__twiggyDbClose = () => client.end();
    return drizzle(client, { schema }) as unknown as Db;
  }
  const { db, close } = await openPglite(process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data", "pglite"));
  globalForDb.__twiggyDbClose = close;
  return db;
}

/**
 * A self-contained PGlite database: migrated and seeded. Used by dev and tests.
 * Creating a brand-new data directory is slow (PGlite runs initdb, up to a
 * minute on some machines); reopening an existing one takes ~2 s. That is why
 * dev keeps .data/pglite between runs and tests copy a prebuilt template.
 */
export async function openPglite(dataDir: string): Promise<{ db: Db; close: () => Promise<void> }> {
  // Tests point PGLITE_TEMPLATE_DIR at a prebuilt, seeded database: copying it
  // is much faster than creating a new one (see tests/global-setup.ts).
  const template = process.env.PGLITE_TEMPLATE_DIR;
  if (template && !existsSync(dataDir)) cpSync(template, dataDir, { recursive: true });

  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const { seedIfEmpty } = await import("./seed");

  const client = new PGlite(dataDir);
  const pglite = drizzle(client, { schema });
  await migrate(pglite, { migrationsFolder: MIGRATIONS_FOLDER });
  const db = pglite as unknown as Db;
  await seedIfEmpty(db);
  return { db, close: () => client.close() };
}
