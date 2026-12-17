// How many connections this process may hold. Supabase's pooler in SESSION
// mode (port 5432 on *.pooler.supabase.com) gives each client its own
// server connection and refuses new ones past the project's pool size (15
// on the smallest plan) with EMAXCONNSESSION. During a Render deploy the old
// and new server run side by side, so each must stay well under half of it.
// Transaction mode (port 6543) shares server connections between clients,
// so it can take more. PG_POOL_MAX overrides either default.
export function poolMax(url: string | undefined, override = process.env.PG_POOL_MAX): number {
  const forced = Number(override);
  if (Number.isInteger(forced) && forced > 0) return forced;
  try {
    const u = new URL(url ?? "");
    if (u.hostname.endsWith(".pooler.supabase.com") && (u.port || "5432") === "5432") return 6;
  } catch {
    /* unparseable: fall through to the default */
  }
  return 12;
}
