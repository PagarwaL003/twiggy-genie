import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    pgliteTemplate: string;
  }
}

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, ".data");
const RUNS_DIR = path.join(DATA_DIR, "test-runs");

// The template is rebuilt only when something that shapes the seeded DB changes.
function fingerprint(): string {
  const files = [
    ...readdirSync(path.join(ROOT, "drizzle"))
      .filter((f) => f.endsWith(".sql"))
      .map((f) => `drizzle/${f}`),
    "data/restaurants.json",
    "data/dishes.json",
    "data/dish_tags.json",
    "src/server/db/seed.ts",
    "src/server/domain/sanitize.ts",
  ].sort();
  const hash = createHash("sha256");
  for (const f of files) hash.update(f).update(readFileSync(path.join(ROOT, f)));
  return hash.digest("hex").slice(0, 12);
}

export default async function setup(project: TestProject) {
  mkdirSync(DATA_DIR, { recursive: true });
  const template = path.join(DATA_DIR, `test-template-${fingerprint()}`);

  if (!existsSync(template)) {
    for (const d of readdirSync(DATA_DIR)) {
      if (d.startsWith("test-template-")) rmSync(path.join(DATA_DIR, d), { recursive: true, force: true });
    }
    const building = `${template}.building`;
    rmSync(building, { recursive: true, force: true });
    const { openPglite } = await import("../src/server/db/client");
    const { close } = await openPglite(building); // migrates + seeds
    await close();
    renameSync(building, template);
  }

  project.provide("pgliteTemplate", template);
  return () => rmSync(RUNS_DIR, { recursive: true, force: true });
}
