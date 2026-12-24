// Friends pages: who someone is on the Friends side. A photo, a first name,
// an area, a line of their own, what you share. No age and nothing from the
// dating profile.
//   GET /api/friends/pages/:userId
//   PUT /api/friends/page            { line, taken }
import type { Express, Request } from "express";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db";
import { friendAnswers, friendPages, friendWaves, matches, profiles } from "@shared/schema";
import { LINE_MAX, cleanText, publicTextProblem, type FriendPageView, type Relation } from "@shared/friends-feed";
import { blockedIds, interestsOf } from "./index";
import { FriendsError, friendIds, friendPeople, friendsMember, friendsRoute, onFriends } from "./feed";

async function relationOf(me: string, them: string): Promise<{ relation: Relation; matchId: number | null }> {
  if (me === them) return { relation: "self", matchId: null };
  const [m] = await db.select({ id: matches.id }).from(matches).where(and(
    eq(matches.status, "matched"), eq(matches.kind, "friends"),
    or(and(eq(matches.user1Id, me), eq(matches.user2Id, them)), and(eq(matches.user1Id, them), eq(matches.user2Id, me))),
  ));
  if (m) return { relation: "friends", matchId: m.id };
  const waves = await db.select({ from: friendWaves.fromId }).from(friendWaves).where(or(
    and(eq(friendWaves.fromId, me), eq(friendWaves.toId, them)), and(eq(friendWaves.fromId, them), eq(friendWaves.toId, me)),
  ));
  if (waves.some((w) => w.from === me)) return { relation: "waved", matchId: null };
  return { relation: waves.length ? "waved_at_you" : "none", matchId: null };
}

export async function friendPage(viewerId: string, userId: string): Promise<FriendPageView> {
  await friendsMember(viewerId);
  const gone = () => new FriendsError(404, "This page isn't available.");
  const blocked = await blockedIds(viewerId);
  if (blocked.has(userId)) throw gone();
  const [ok] = await db.select({ id: profiles.userId }).from(profiles).where(and(eq(profiles.userId, userId), onFriends));
  if (!ok) throw gone();

  const theirs = alias(friendAnswers, "theirs");
  const isMe = viewerId === userId;
  const [page, interests, relation, sameAnswers, myFriends, theirFriends] = await Promise.all([
    db.select().from(friendPages).where(eq(friendPages.userId, userId)),
    interestsOf([viewerId, userId]),
    relationOf(viewerId, userId),
    isMe ? [] : db.select({ text: theirs.question, answer: theirs.answer }).from(friendAnswers)
      .innerJoin(theirs, and(eq(theirs.day, friendAnswers.day), eq(theirs.answer, friendAnswers.answer), eq(theirs.userId, userId)))
      .where(eq(friendAnswers.userId, viewerId)).orderBy(desc(friendAnswers.day)).limit(5),
    friendIds(viewerId),
    friendIds(userId),
  ]);
  // Friends in common: only people still on Friends and not blocked by me.
  const common = isMe ? [] : Array.from(myFriends).filter((id) => theirFriends.has(id) && !blocked.has(id));
  const shown = common.length
    ? (await db.select({ id: profiles.userId }).from(profiles).where(and(inArray(profiles.userId, common), onFriends))).map((r) => r.id)
    : [];
  const people = await friendPeople([userId, ...shown.slice(0, 5)]);
  const mine = new Set((interests.get(viewerId) ?? []).map((i) => i.toLowerCase()));
  const all = interests.get(userId) ?? [];
  return {
    person: people.get(userId)!,
    line: page[0]?.line ?? null,
    taken: page[0]?.taken ?? false,
    interests: all,
    shared: isMe ? [] : all.filter((i) => mine.has(i.toLowerCase())),
    sameAnswers,
    mutuals: { people: shown.slice(0, 5).flatMap((id) => people.get(id) ?? []), total: shown.length },
    ...relation,
  };
}

export async function savePage(userId: string, input: { line?: unknown; taken?: unknown }): Promise<void> {
  const me = await friendsMember(userId);
  if (me.moderationStatus !== "active") throw new FriendsError(403, "Your account can't change this right now.");
  const line = cleanText(input.line, LINE_MAX).replace(/\n+/g, " ") || null;
  const problem = line && publicTextProblem(line);
  if (problem) throw new FriendsError(400, problem);
  const row = { line, taken: input.taken === true };
  await db.insert(friendPages).values({ userId, ...row })
    .onConflictDoUpdate({ target: friendPages.userId, set: { ...row, updatedAt: sql`now()` } });
}

export function registerFriendPageRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.get("/api/friends/pages/:userId", friendsRoute(getUserId, async (req, res, userId) => res.json(await friendPage(userId, String(req.params.userId)))));
  app.put("/api/friends/page", friendsRoute(getUserId, async (req, res, userId) => {
    await savePage(userId, req.body ?? {});
    res.json(await friendPage(userId, userId));
  }));
}
