import { randomUUID } from "node:crypto";
import path from "node:path";
import { afterAll, inject } from "vitest";
import { closeDb } from "@/server/db/client";

// Runs before each test file. Points the file at its own private database, so
// files can't see each other's users or orders. The prebuilt template is only
// copied if the file actually opens the database (see openPglite).
process.env.PGLITE_TEMPLATE_DIR = inject("pgliteTemplate");
process.env.PGLITE_DIR = path.join(process.cwd(), ".data", "test-runs", randomUUID());

// Close the file's database so its worker can exit cleanly.
afterAll(() => closeDb());
