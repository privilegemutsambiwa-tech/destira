// Friends pages: who someone is on the Friends side. A photo, a first name,
// an area, a line of their own, what you share. No age and nothing from the
// dating profile.
//   GET    /api/friends/pages/:userId
//   PUT    /api/friends/page            any of { line, taken, prompts, upFor }
//   PUT    /api/friends/page/cover      multipart: photo
//   DELETE /api/friends/page/cover
import type { Express, Request } from "express";
import { and, desc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db";
import {
  boardPlanRequests, boardPlans, circles, friendAnswers, friendPages, friendWaves, groupMembers, groups, matches, profiles, sundayTables, tableSignups,
} from "@shared/schema";
import {
  LINE_MAX, PAGE_PROMPTS, PROMPT_MAX, PROMPTS_MAX, UP_FOR, UP_FOR_MAX, cleanText, type FriendPageView, type PostPhoto,
} from "@shared/friends-feed";
import { upload } from "../routes/shared";
import { blockedIds, interestsOf, relationsTo } from "./index";
import {
  FriendsError, dropPhotos, friendIds, friendPeople, friendsMember, friendsRoute, onFriends, pageHighlights, refuseUnsafe, storePhoto,
} from "./feed";
import { shownFor } from "./vouches";
import { waveNote } from "./waves";

async function chatWith(me: string, them: string): Promise<number | null> {
  const [m] = await db.select({ id: matches.id }).from(matches).where(and(
    eq(matches.status, "matched"), eq(matches.kind, "friends"),
    or(and(eq(matches.user1Id, me), eq(matches.user2Id, them)), and(eq(matches.user1Id, them), eq(matches.user2Id, me))),
  ));
  return m?.id ?? null;
}

/** Circles and rooms we're both in. Never one only they are in, and never a one-off plan's chat. */
async function together(me: string, them: string): Promise<string[]> {
  const theirs = alias(groupMembers, "their_membership");
  const rows = await db.select({ name: groups.name }).from(groups)
    .innerJoin(groupMembers, and(eq(groupMembers.groupId, groups.id), eq(groupMembers.userId, me)))
    .innerJoin(theirs, and(eq(theirs.groupId, groups.id), eq(theirs.userId, them)))
    .where(and(sql`${groups.isEventChat} is not true`, notInArray(groups.type, ["plan", "table"]))).orderBy(desc(groupMembers.joinedAt)).limit(4);
  return rows.map((r) => r.name);
}

/** Real things done through Destira: counted, never estimated. */
async function metCounts(userId: string): Promise<FriendPageView["met"]> {
  const { rows } = await db.execute(sql`SELECT
    (SELECT count(*) FROM ${tableSignups} s JOIN ${sundayTables} t ON t.id = s.table_id
      WHERE s.user_id = ${userId} AND s.status = 'seated' AND t.starts_at <= now())::int AS tables,
    (SELECT count(*) FROM ${boardPlans} p WHERE p.cancelled_at IS NULL AND p.starts_at <= now() AND EXISTS (
      SELECT 1 FROM ${boardPlanRequests} r WHERE r.plan_id = p.id AND r.status = 'approved' AND (r.user_id = ${userId} OR p.host_id = ${userId})))::int AS plans,
    (SELECT count(*) FROM ${circles} c JOIN ${groupMembers} m ON m.group_id = c.group_id WHERE m.user_id = ${userId}
      AND EXISTS (SELECT 1 FROM ${groupMembers} o WHERE o.group_id = c.group_id AND o.user_id <> ${userId}))::int AS circles`);
  return rows[0] as FriendPageView["met"];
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
  const [pages, interests, matchId, highlights, inCommon, vouches, met, waves, sameAnswers, myFriends, theirFriends] = await Promise.all([
    db.select().from(friendPages).where(inArray(friendPages.userId, [viewerId, userId])),
    interestsOf([viewerId, userId]),
    isMe ? null : chatWith(viewerId, userId),
    pageHighlights(userId, viewerId),
    isMe ? [] : together(viewerId, userId),
    shownFor(userId, viewerId),
    metCounts(userId),
    isMe ? [] : db.select().from(friendWaves).where(and(eq(friendWaves.fromId, userId), eq(friendWaves.toId, viewerId), isNull(friendWaves.answeredAt))),
    isMe ? [] : db.select({ day: theirs.day, text: theirs.question, answer: theirs.answer }).from(friendAnswers)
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
  const page = pages.find((p) => p.userId === userId);
  const upFor = page?.upFor ?? [];
  const myUpFor = pages.find((p) => p.userId === viewerId)?.upFor ?? [];
  const relation = (await relationsTo(viewerId, [userId], myFriends)).get(userId)!;
  return {
    person: people.get(userId)!,
    line: page?.line ?? null,
    taken: page?.taken ?? false,
    cover: page?.cover ?? null,
    prompts: page?.prompts ?? [],
    upFor,
    sharedUpFor: isMe ? [] : upFor.filter((u) => myUpFor.includes(u)),
    interests: all,
    shared: isMe ? [] : all.filter((i) => mine.has(i.toLowerCase())),
    sameAnswers,
    mutuals: { people: shown.slice(0, 5).flatMap((id) => people.get(id) ?? []), total: shown.length },
    relation,
    matchId,
    together: inCommon,
    ...highlights,
    vouches: vouches.filter((v) => !blocked.has(v.from.userId)),
    met,
    wave: relation === "waved_at_you" && waves[0] ? waveNote(waves[0]) : null,
  };
}

function promptsFrom(raw: unknown): { key: string; text: string }[] {
  if (!Array.isArray(raw)) throw new FriendsError(400, "That didn't come through. Try again.");
  const out = new Map<string, string>();
  for (const p of raw) {
    const key = PAGE_PROMPTS.find((x) => x.key === p?.key)?.key;
    const text = cleanText(p?.text, PROMPT_MAX).replace(/\n+/g, " ");
    if (key && text) out.set(key, text);
  }
  if (out.size > PROMPTS_MAX) throw new FriendsError(400, `Up to ${PROMPTS_MAX} of these.`);
  return Array.from(out, ([key, text]) => ({ key, text }));
}

async function canEdit(userId: string) {
  const me = await friendsMember(userId);
  if (me.moderationStatus !== "active") throw new FriendsError(403, "Your account can't change this right now.");
}
const keep = (userId: string, row: Partial<typeof friendPages.$inferInsert>) =>
  db.insert(friendPages).values({ userId, ...row }).onConflictDoUpdate({ target: friendPages.userId, set: { ...row, updatedAt: sql`now()` } });

/** Changes only what was sent; the rest of the page stays as it was. */
export async function savePage(userId: string, input: { line?: unknown; taken?: unknown; prompts?: unknown; upFor?: unknown }): Promise<void> {
  await canEdit(userId);
  const row: Partial<typeof friendPages.$inferInsert> = {};
  if (input.line !== undefined) row.line = cleanText(input.line, LINE_MAX).replace(/\n+/g, " ") || null;
  if (input.taken !== undefined) row.taken = input.taken === true;
  if (input.prompts !== undefined) row.prompts = promptsFrom(input.prompts);
  if (input.upFor !== undefined) {
    const picks = Array.isArray(input.upFor) ? input.upFor : [];
    row.upFor = UP_FOR.map((u) => u.value as string).filter((u) => picks.includes(u));
    if (row.upFor.length > UP_FOR_MAX) throw new FriendsError(400, `Pick up to ${UP_FOR_MAX}.`);
  }
  for (const text of [row.line, ...(row.prompts ?? []).map((p) => p.text)]) if (text) refuseUnsafe(userId, text);
  await keep(userId, row);
}

export async function saveCover(userId: string, cover: PostPhoto | null): Promise<void> {
  await canEdit(userId);
  const [before] = await db.select({ cover: friendPages.cover }).from(friendPages).where(eq(friendPages.userId, userId));
  await keep(userId, { cover });
  if (before?.cover) void dropPhotos([before.cover]);
}

export function registerFriendPageRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  const route = (fn: (req: Request, userId: string) => Promise<FriendPageView>) => friendsRoute(getUserId, async (req, res, userId) => res.json(await fn(req, userId)));
  app.get("/api/friends/pages/:userId", route((req, userId) => friendPage(userId, String(req.params.userId))));
  app.put("/api/friends/page", route(async (req, userId) => {
    await savePage(userId, req.body ?? {});
    return friendPage(userId, userId);
  }));
  app.put("/api/friends/page/cover", upload.single("photo"), route(async (req, userId) => {
    if (!req.file) throw new FriendsError(400, "Pick a photo first.");
    await canEdit(userId);
    const cover = await storePhoto(req.file);
    await saveCover(userId, cover).catch((e) => { void dropPhotos([cover]); throw e; });
    return friendPage(userId, userId);
  }));
  app.delete("/api/friends/page/cover", route(async (_req, userId) => {
    await saveCover(userId, null);
    return friendPage(userId, userId);
  }));
}
