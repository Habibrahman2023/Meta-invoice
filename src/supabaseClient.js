import { createClient } from "@supabase/supabase-js";

// ============================================================================
// Paste your Supabase Project URL and Public (Publishable / Anon) Key below.
// You can find both in your Supabase Dashboard -> Project Settings -> API Keys.
// ============================================================================

const metaEnv =
  typeof import.meta !== "undefined" && import.meta.env ? import.meta.env : {};

// Paste your Supabase Project URL here (or set VITE_SUPABASE_URL in .env):
const SUPABASE_URL =
  metaEnv.VITE_SUPABASE_URL || "https://kvmbtvdramdgqyzhggzl.supabase.co";

// Paste your Supabase Public Key here (or set VITE_SUPABASE_PUBLIC_KEY in .env):
const SUPABASE_PUBLIC_KEY =
  metaEnv.VITE_SUPABASE_PUBLIC_KEY || "sb_publishable_eI0MhYnVj76I76u2kQohcg_5phVFtu_";

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLIC_KEY);
export { SUPABASE_URL, SUPABASE_PUBLIC_KEY };
