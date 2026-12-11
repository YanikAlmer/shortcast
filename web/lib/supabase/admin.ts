import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type Db = SupabaseClient;

let client: Db | undefined;

/**
 * Server-only client with the secret key. It bypasses row-level security, so use
 * it only in server routes, after the caller has been checked.
 */
export function adminDb(): Db {
  if (!client) {
    const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY;
    if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY must be set (see .env.example)");
    client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return client;
}
