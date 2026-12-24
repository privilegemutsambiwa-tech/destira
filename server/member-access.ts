// May these two members see and reach each other? Asked by every route that
// hands out one member's profile, or carries something from one to another.
import { and, eq, inArray, or } from "drizzle-orm";
import type { Response } from "express";
import { db } from "./db";
import { blockedUsers, profiles, type Match } from "@shared/schema";
import { privateModeHides } from "./crown-perks";

/** Has either of them blocked the other? */
export async function blockedEitherWay(a: string, b: string): Promise<boolean> {
  const [row] = await db
    .select({ id: blockedUsers.id })
    .from(blockedUsers)
    .where(or(
      and(eq(blockedUsers.blockerId, a), eq(blockedUsers.blockedId, b)),
      and(eq(blockedUsers.blockerId, b), eq(blockedUsers.blockedId, a)),
    ))
    .limit(1);
  return !!row;
}

/** May this member open that one's profile, photos and twin? Not across a
 *  block, not someone we've suspended, and not a Crown member in private mode
 *  who hasn't liked them. Reads the same as "no such person". */
export async function mayView(targetId: string, viewerId: string): Promise<boolean> {
  if (targetId === viewerId) return true;
  const [target] = await db.select({ status: profiles.moderationStatus }).from(profiles).where(eq(profiles.userId, targetId));
  if (!target || target.status !== "active") return false;
  if (await blockedEitherWay(targetId, viewerId)) return false;
  return !(await privateModeHides(targetId, viewerId));
}

/** The same question for a list of people at once (a feed): who's left. */
export async function viewableAmong(ids: string[], viewerId: string): Promise<Set<string>> {
  const others = Array.from(new Set(ids)).filter((id) => id !== viewerId);
  const out = new Set(ids.includes(viewerId) ? [viewerId] : []);
  if (!others.length) return out;
  const [active, blocks] = await Promise.all([
    db.select({ id: profiles.userId }).from(profiles).where(and(inArray(profiles.userId, others), eq(profiles.moderationStatus, "active"))),
    db.select({ a: blockedUsers.blockerId, b: blockedUsers.blockedId }).from(blockedUsers)
      .where(or(eq(blockedUsers.blockerId, viewerId), eq(blockedUsers.blockedId, viewerId))),
  ]);
  const blocked = new Set(blocks.map((r) => (r.a === viewerId ? r.b : r.a)));
  for (const { id } of active) if (!blocked.has(id) && !(await privateModeHides(id, viewerId))) out.add(id);
  return out;
}

/** Nothing new goes between two people once either has blocked the other,
 *  even in a chat they already had. Sends the refusal and returns true. */
export async function denyIfBlocked(res: Response, match: Pick<Match, "user1Id" | "user2Id">): Promise<boolean> {
  if (!(await blockedEitherWay(match.user1Id, match.user2Id))) return false;
  res.status(403).json({ message: "You can't message this person any more." });
  return true;
}
