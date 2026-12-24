// The question of the day (shared/friend-questions.ts): one a day, the split
// only once you've answered, and the people who picked the same as you.
//   GET  /api/friends/question
//   POST /api/friends/question   { day, choice }   change it until midnight
import type { Express, Request } from "express";
import { and, count, desc, eq, notInArray, or, sql } from "drizzle-orm";
import { db } from "../db";
import { friendAnswers, friendWaves, matches, profiles } from "@shared/schema";
import { dayBefore, harareDay, questionFor } from "@shared/friend-questions";
import type { FriendPerson, QuestionView } from "@shared/friends-feed";
import { areaOf, blockedIds } from "./index";
import { FriendsError, friendPeople, friendsMember, friendsRoute, onFriends } from "./feed";

const SAME_SHOWN = 6;

async function splitOf(day: string): Promise<Map<number, number>> {
  const rows = await db.select({ choice: friendAnswers.choice, n: count() }).from(friendAnswers).where(eq(friendAnswers.day, day)).groupBy(friendAnswers.choice);
  return new Map(rows.map((r) => [r.choice, Number(r.n)]));
}

/** People who gave the same answer and could become friends: near me first. */
async function sameAnswer(userId: string, day: string, choice: number, myArea: string | null): Promise<FriendPerson[]> {
  const [blocked, waved, connected] = await Promise.all([
    blockedIds(userId),
    db.select({ id: friendWaves.toId }).from(friendWaves).where(eq(friendWaves.fromId, userId)),
    db.select({ a: matches.user1Id, b: matches.user2Id }).from(matches)
      .where(and(eq(matches.status, "matched"), or(eq(matches.user1Id, userId), eq(matches.user2Id, userId)))),
  ]);
  const skip = [userId, ...Array.from(blocked), ...waved.map((w) => w.id), ...connected.map((m) => (m.a === userId ? m.b : m.a))];
  const rows = await db.select({ id: friendAnswers.userId, location: profiles.location, locationName: profiles.locationName }).from(friendAnswers)
    .innerJoin(profiles, eq(profiles.userId, friendAnswers.userId))
    .where(and(eq(friendAnswers.day, day), eq(friendAnswers.choice, choice), onFriends, eq(profiles.isPublic, true), notInArray(friendAnswers.userId, skip)))
    .orderBy(desc(friendAnswers.createdAt)).limit(60);
  const near = (r: (typeof rows)[number]) => (myArea && areaOf(r)?.toLowerCase() === myArea.toLowerCase() ? 0 : 1);
  const picked = [...rows].sort((a, b) => near(a) - near(b)).slice(0, SAME_SHOWN).map((r) => r.id);
  const people = await friendPeople(picked);
  return picked.flatMap((id) => people.get(id) ?? []);
}

export async function todaysQuestion(userId: string, now = new Date()): Promise<QuestionView> {
  const me = await friendsMember(userId);
  const day = harareDay(now);
  const q = questionFor(day);
  const before = dayBefore(day);
  const [[mine], last] = await Promise.all([
    db.select().from(friendAnswers).where(and(eq(friendAnswers.userId, userId), eq(friendAnswers.day, day))),
    splitOf(before),
  ]);
  const top = Array.from(last.entries()).sort((a, b) => b[1] - a[1])[0];
  const lastQ = questionFor(before);
  const yesterday = top && lastQ.choices[top[0]]
    ? { text: lastQ.text, top: lastQ.choices[top[0]], count: top[1], total: Array.from(last.values()).reduce((a, b) => a + b, 0) }
    : null;
  if (!mine) return { day, text: q.text, choices: q.choices, mine: null, counts: null, same: [], yesterday };
  const [split, same] = await Promise.all([splitOf(day), sameAnswer(userId, day, mine.choice, areaOf(me))]);
  return { day, text: q.text, choices: q.choices, mine: mine.choice, counts: q.choices.map((_, i) => split.get(i) ?? 0), same, yesterday };
}

export async function answerToday(userId: string, input: { day?: unknown; choice?: unknown }, now = new Date()): Promise<QuestionView> {
  const me = await friendsMember(userId);
  if (me.moderationStatus !== "active") throw new FriendsError(403, "Your account can't answer right now.");
  const day = harareDay(now);
  // Left open past midnight: don't put their answer on a question they never saw.
  if (input.day !== day) throw new FriendsError(409, "A new question is up. Have a look.");
  const q = questionFor(day);
  const choice = Number(input.choice);
  if (!Number.isInteger(choice) || !q.choices[choice]) throw new FriendsError(400, "Pick one of the answers.");
  const row = { choice, question: q.text, answer: q.choices[choice] };
  await db.insert(friendAnswers).values({ userId, day, ...row })
    .onConflictDoUpdate({ target: [friendAnswers.userId, friendAnswers.day], set: { ...row, createdAt: sql`now()` } });
  return todaysQuestion(userId, now);
}

export function registerFriendQuestionRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.get("/api/friends/question", friendsRoute(getUserId, async (_req, res, userId) => res.json(await todaysQuestion(userId))));
  app.post("/api/friends/question", friendsRoute(getUserId, async (req, res, userId) => res.json(await answerToday(userId, req.body ?? {}))));
}
