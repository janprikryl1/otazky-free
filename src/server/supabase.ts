import "server-only";

import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types";
import { serverSupabaseConfig } from "@/server/env";

let cached: ReturnType<typeof createClient<Database>> | null = null;

/**
 * Service-role client. It bypasses RLS and can therefore read the correct
 * answers, so it must never be imported by client code.
 */
export function supabaseAdmin() {
  if (cached) return cached;

  const { url, serviceRoleKey } = serverSupabaseConfig();

  cached = createClient<Database>(url, serviceRoleKey, {
    // Fail before the phone gives up (see fetcher.ts), and leave retrying to
    // the phone. Retrying on both sides multiplies load on a slow database.
    db: { timeout: 5000, retry: false },
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { "X-Client-Info": "narozeninovy-kviz-server" } },
  });

  return cached;
}
