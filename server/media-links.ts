// Storage links that survive a restart.
//
// Storage signs a different link every time it's asked, and to a phone a
// different link is a different photo. Kept only in memory, every deploy made
// every phone download every face again. So they're kept in the database too.
import { eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "./db";
import { mediaLinks } from "@shared/schema";
import { setLinkStore } from "./storage/objectStorage";

export async function ensureMediaLinks(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS media_links (
    key text PRIMARY KEY,
    url text NOT NULL,
    until timestamp NOT NULL
  )`);
  await db.delete(mediaLinks).where(lt(mediaLinks.until, new Date()));
  setLinkStore(linkStore);
}

export const linkStore = {
  async get(key: string) {
    const [row] = await db.select().from(mediaLinks).where(eq(mediaLinks.key, key));
    return row ? { url: row.url, until: row.until.getTime() } : null;
  },
  /** Keeps this link unless one good until at least `enough` is already there
   *  (the old and new server overlap in a deploy). Returns the one kept. */
  async keep(key: string, link: { url: string; until: number }, enough: number) {
    await db.insert(mediaLinks).values({ key, url: link.url, until: new Date(link.until) })
      .onConflictDoUpdate({
        target: mediaLinks.key,
        set: { url: link.url, until: new Date(link.until) },
        setWhere: lt(mediaLinks.until, new Date(enough)),
      });
    return (await this.get(key)) ?? link;
  },
  async drop(keys: string[]) {
    if (keys.length) await db.delete(mediaLinks).where(inArray(mediaLinks.key, keys));
  },
};
