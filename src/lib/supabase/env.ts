// Supabase connection settings. Vercel's Supabase integration may provide the
// older key names (anon / service role), so both spellings are accepted.
// NEXT_PUBLIC_* values must be read with literal names to be built into the browser bundle.

export const supabaseUrl = () => process.env.NEXT_PUBLIC_SUPABASE_URL;

export const publishableKey = () =>
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/** Server only: bypasses row-level security. */
export const secretKey = () => process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
