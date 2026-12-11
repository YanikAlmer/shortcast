import "server-only";
import postgres from "postgres";

// Server-only Postgres access through the Supabase pooler. Every pharmacy query is scoped by pharmacy id here;
// RLS on the tables is the second line of defence for anything that uses the publishable key.
const g = globalThis as unknown as { __sql?: ReturnType<typeof postgres> };
export const sql =
  g.__sql ??
  postgres(process.env.DATABASE_URL!, { max: 5, idle_timeout: 20, prepare: false});
if (process.env.NODE_ENV !== "production") g.__sql = sql;

export async function logEvent(source: string, message: string, data?: unknown, pharmacyId?: string | null) {
  await sql`insert into event_log (source, message, data, pharmacy_id)
            values (${source}, ${message}, ${data ? sql.json(data as never) : null}, ${pharmacyId ?? null})`;
}
