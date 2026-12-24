// What every Friends file shares: who's blocked, where people stand with each
// other, and how a member is named and placed. Waves are in waves.ts and the
// People page in people.ts.
import { and, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db } from "../db";
import { blockedUsers, friendWaves, matches, profiles, twinProfilesStructured } from "@shared/schema";
import { wantsLove } from "@shared/friends";
import { WAVE_AGAIN_DAYS, type Relation } from "@shared/friends-feed";

export const firstName = (n: string | null | undefined) => (n || "Someone").trim().split(/\s+/)[0] || "Someone";

/**
 * Why two people can't be put together on the dating side, or null if they
 * can. Someone here for friends only never gets a like or an introduction.
 */
export async function loveBlockedReason(fromId: string, toId: string): Promise<string | null> {
  const rows = await db.select({ userId: profiles.userId, lookingFor: profiles.lookingFor }).from(profiles)
    .where(inArray(profiles.userId, [fromId, toId]));
  const of = (id: string) => rows.find((r) => r.userId === id)?.lookingFor;
  if (!wantsLove(of(fromId))) return "You're here for friends. Switch to Love or Both in Settings to date.";
  if (!wantsLove(of(toId))) return "They're here for friends, not dating.";
  return null;
}

export async function blockedIds(userId: string): Promise<Set<string>> {
  const rows = await db.select({ a: blockedUsers.blockerId, b: blockedUsers.blockedId }).from(blockedUsers)
    .where(or(eq(blockedUsers.blockerId, userId), eq(blockedUsers.blockedId, userId)));
  return new Set(rows.map((r) => (r.a === userId ? r.b : r.a)));
}

export async function interestsOf(ids: string[]): Promise<Map<string, string[]>> {
  if (!ids.length) return new Map();
  const rows = await db.select({ userId: twinProfilesStructured.userId, interests: twinProfilesStructured.interests })
    .from(twinProfilesStructured).where(inArray(twinProfilesStructured.userId, ids));
  return new Map(rows.map((r) => [r.userId, (r.interests ?? []).filter((i) => typeof i === "string" && i.trim()).slice(0, 8)]));
}

export const areaOf = (p: { locationName?: string | null; location?: string | null }) =>
  (p.locationName || p.location || "").split(",")[0].trim() || null;

/** A wave this recent still stands: it can't be sent again yet. */
export const waveStands = gt(friendWaves.createdAt, sql`now() - make_interval(days => ${sql.raw(String(WAVE_AGAIN_DAYS))})`);

/** Where I stand with each of these people. One query, however many. */
export async function relationsTo(me: string, ids: string[], friends: Set<string>): Promise<Map<string, Relation>> {
  const out = new Map<string, Relation>(ids.map((id) => [id, id === me ? "self" : friends.has(id) ? "friends" : "none"]));
  if (!ids.length) return out;
  const rows = await db.select({ from: friendWaves.fromId, to: friendWaves.toId }).from(friendWaves).where(or(
    and(eq(friendWaves.fromId, me), inArray(friendWaves.toId, ids), waveStands),
    and(eq(friendWaves.toId, me), inArray(friendWaves.fromId, ids), isNull(friendWaves.answeredAt)),
  ));
  for (const w of rows) if (w.from === me && out.get(w.to) === "none") out.set(w.to, "waved");
  // Theirs wins: it's waiting on me.
  for (const w of rows) if (w.to === me && !["self", "friends"].includes(out.get(w.from)!)) out.set(w.from, "waved_at_you");
  return out;
}

/** People not to suggest: me, blocks either way, anyone I'm already connected to or have waved at. */
export async function notForMe(userId: string): Promise<Set<string>> {
  const [blocked, waved, connected] = await Promise.all([
    blockedIds(userId),
    db.select({ id: friendWaves.toId }).from(friendWaves)
      .where(and(eq(friendWaves.fromId, userId), or(isNotNull(friendWaves.answeredAt), waveStands),
        // Unless they've waved since: then it's my turn to answer.
        sql`NOT EXISTS (SELECT 1 FROM friend_waves back WHERE back.from_id = ${friendWaves.toId} AND back.to_id = ${userId} AND back.answered_at IS NULL)`)),
    db.select({ a: matches.user1Id, b: matches.user2Id }).from(matches)
      .where(and(eq(matches.status, "matched"), or(eq(matches.user1Id, userId), eq(matches.user2Id, userId)))),
  ]);
  return new Set([userId, ...Array.from(blocked), ...waved.map((w) => w.id), ...connected.map((m) => (m.a === userId ? m.b : m.a))]);
}
