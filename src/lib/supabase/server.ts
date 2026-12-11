import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { secretKey, supabaseUrl } from "./env";

export type Db = SupabaseClient<Database>;

let client: Db | undefined;

/**
 * Server-side Supabase client using the secret key: it bypasses row-level
 * security, which is fine because browsers never get this key. Every read must
 * decide for itself what the caller is allowed to see.
 */
export function db(): Db {
  if (client) return client;
  const url = supabaseUrl();
  const key = secretKey();
  if (!url || !key) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY (see .env.example).");
  }
  client = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}
