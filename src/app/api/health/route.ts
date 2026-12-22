import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/server/db/client";
import { restaurants } from "@/server/db/schema";
import { apiError } from "@/server/http";

// GET /api/health: for uptime monitors. Checks the database answers.
export async function GET() {
  await connection(); // always run at request time, never prerendered at build
  try {
    const db = await getDb();
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(restaurants);
    return Response.json({ ok: true, database: "up", restaurants: n, time: new Date().toISOString() });
  } catch (err) {
    console.error(err);
    return apiError(503, "DATABASE_DOWN", "The database is not reachable right now.");
  }
}
