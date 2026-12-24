// Supabase gives every project a public web address for its database, and the
// key that opens it (the "anon" key) ships inside our website, because Google
// sign-in needs it. What keeps members' data out of reach through that door is
// row-level security: with it on and no rules written, that address answers
// nothing. Destira itself connects as the tables' owner, which it doesn't
// apply to, so nothing in the app changes.
//
// Run at start-up, after every table exists, so a new table can't be left open.
import { sql } from "drizzle-orm";
import { db } from "./db";

export async function lockTables(): Promise<{ locked: number }> {
  return db.transaction(async (tx) => {
    // Waiting on a busy table would hold up members; the next start tries again.
    await tx.execute(sql`SET LOCAL lock_timeout = '3s'`);
    const open = await tx.execute(sql`
      SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
        AND pg_get_userbyid(c.relowner) = current_user`);
    const names = (open.rows as { name: string }[]).map((r) => r.name);
    for (const name of names) await tx.execute(sql`ALTER TABLE ${sql.identifier("public")}.${sql.identifier(name)} ENABLE ROW LEVEL SECURITY`);
    // The same door again, one step earlier: its two public roles get no
    // rights here at all, now or on tables made later. They exist only on Supabase.
    const roles = await tx.execute(sql`SELECT rolname AS name FROM pg_roles WHERE rolname IN ('anon', 'authenticated')`);
    for (const { name } of roles.rows as { name: string }[]) {
      const role = sql.identifier(name);
      await tx.execute(sql`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${role}`);
      await tx.execute(sql`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${role}`);
      await tx.execute(sql`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM ${role}`);
      await tx.execute(sql`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM ${role}`);
    }
    return { locked: names.length };
  });
}
