// Waves: how two people on Friends start talking. A wave can answer something
// of theirs in a few words; two waves make friends, and the words open the chat.
//   POST /api/friends/wave/:userId   { body?, about?: { kind, id } }
//   POST /api/friends/pass/:userId   "not now" to someone who waved
import type { Express, Request } from "express";
import { and, count, eq, gt, inArray, or, sql } from "drizzle-orm";
import { db } from "../db";
import { directMessages, friendAnswers, friendPages, friendPasses, friendWaves, matches, profiles } from "@shared/schema";
import { wantsFriends } from "@shared/friends";
import { WAVES_PER_DAY, WAVE_AGAIN_DAYS, WAVE_KINDS, WAVE_MAX, cleanText, promptLabel, upForLabel, type WaveKind, type WaveNote } from "@shared/friends-feed";
import { notify, sendCategorizedPush } from "../push";
import * as safety from "../safety";
import { blockedIds, firstName } from "./index";
import { FriendsError, friendsRoute, refuseUnsafe, viewer, visiblePost } from "./feed";

export type WaveOutcome = { status: "waved" } | { status: "friends"; matchId: number };
export interface WaveInput { body?: unknown; about?: unknown }

/**
 * What the wave answers, in the owner's own words. Looked up here and never
 * taken from the sender, so nobody can be quoted saying something they didn't.
 */
async function resolveAbout(fromId: string, toId: string, raw: unknown): Promise<{ kind: WaveKind; text: string } | null> {
  const { kind, id } = (raw && typeof raw === "object" ? raw : {}) as { kind?: WaveKind; id?: unknown };
  if (!kind || !WAVE_KINDS.includes(kind)) return null;
  if (kind === "post" || kind === "photo") {
    const p = await visiblePost(Number(id), await viewer(fromId)).catch(() => null);
    if (p?.authorId !== toId) return null;
    if (kind === "photo") return p.photos.length ? { kind, text: "" } : null;
    return p.body ? { kind, text: p.body.replace(/\s+/g, " ").slice(0, 80) } : null;
  }
  if (kind === "answer") {
    const rows = await db.select().from(friendAnswers).where(and(eq(friendAnswers.day, String(id)), inArray(friendAnswers.userId, [fromId, toId])));
    return rows.length === 2 && rows[0].answer === rows[1].answer ? { kind, text: rows[0].answer } : null;
  }
  const [page] = await db.select().from(friendPages).where(eq(friendPages.userId, toId));
  const text = kind === "line" ? page?.line
    : kind === "prompt" ? page?.prompts.find((p) => p.key === id)?.text && `${promptLabel(String(id))}: ${page.prompts.find((p) => p.key === id)!.text}`
    : page?.upFor.includes(String(id)) ? upForLabel(String(id)) : null;
  return text ? { kind, text } : null;
}

const ABOUT: Record<WaveKind, (text: string) => string> = {
  line: (t) => `About your line: ${t}`,
  prompt: (t) => t,
  answer: (t) => `You both said: ${t}`,
  post: (t) => `About your post: ${t}`,
  photo: () => "About your photo",
  up_for: (t) => `You're up for: ${t}`,
};
export const waveNote = (w: typeof friendWaves.$inferSelect): WaveNote => ({
  id: w.id, body: w.body, about: w.about ? ABOUT[w.about.kind as WaveKind]?.(w.about.text) ?? null : null, at: w.createdAt.toISOString(),
});

/** Who's waiting for my answer, newest first: people I could still wave back at. */
export async function wavesWaiting(userId: string, limit = 50): Promise<string[]> {
  const rows = await db.execute(sql`
    SELECT w.from_id AS id FROM ${friendWaves} w JOIN ${profiles} p ON p.user_id = w.from_id
    WHERE w.to_id = ${userId} AND w.answered_at IS NULL
      AND p.moderation_status = 'active' AND p.is_public AND p.onboarding_completed AND p.looking_for IN ('friends', 'both')
      AND EXISTS (SELECT 1 FROM ${profiles} me WHERE me.user_id = ${userId} AND me.looking_for IN ('friends', 'both'))
      AND NOT EXISTS (SELECT 1 FROM ${friendPasses} x WHERE x.user_id = ${userId} AND x.target_id = w.from_id)
      AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.status = 'matched'
        AND ((m.user1_id = ${userId} AND m.user2_id = w.from_id) OR (m.user2_id = ${userId} AND m.user1_id = w.from_id)))
      AND NOT EXISTS (SELECT 1 FROM blocked_users k
        WHERE (k.blocker_id = ${userId} AND k.blocked_id = w.from_id) OR (k.blocked_id = ${userId} AND k.blocker_id = w.from_id))
    ORDER BY w.created_at DESC LIMIT ${limit}`);
  return (rows.rows as { id: string }[]).map((r) => r.id);
}

/** A wave. If they'd already waved, it's a friendship: one chat, made once. */
export async function wave(fromId: string, toId: string, input: WaveInput = {}): Promise<WaveOutcome> {
  if (fromId === toId) throw new FriendsError(400, "That's you.");
  const rows = await db.select({ userId: profiles.userId, lookingFor: profiles.lookingFor, name: profiles.displayName, moderationStatus: profiles.moderationStatus, onboardingCompleted: profiles.onboardingCompleted })
    .from(profiles).where(inArray(profiles.userId, [fromId, toId]));
  const me = rows.find((r) => r.userId === fromId);
  const them = rows.find((r) => r.userId === toId);
  if (!me || !wantsFriends(me.lookingFor)) throw new FriendsError(403, "Turn on Friends in Settings to wave at people.");
  if (!them || them.moderationStatus !== "active" || !them.onboardingCompleted) throw new FriendsError(404, "This profile isn't available.");
  if (!wantsFriends(them.lookingFor)) throw new FriendsError(403, "They're not looking for friends right now.");
  if ((await blockedIds(fromId)).has(toId)) throw new FriendsError(403, "You can't wave at this person.");
  const words = cleanText(input.body, WAVE_MAX + 1).replace(/\n+/g, " ");
  if (words.length > WAVE_MAX) throw new FriendsError(400, `Keep it under ${WAVE_MAX} characters.`);
  if (words) refuseUnsafe(fromId, words);
  const body = words || null;
  const about = await resolveAbout(fromId, toId, input.about);

  // One pair at a time, so two waves crossing still make one friendship.
  const out = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${[fromId, toId].sort().join(":")}))`);
    const pair = await tx.select().from(friendWaves).where(or(
      and(eq(friendWaves.fromId, fromId), eq(friendWaves.toId, toId)), and(eq(friendWaves.fromId, toId), eq(friendWaves.toId, fromId)),
    ));
    const mine = pair.find((w) => w.fromId === fromId);
    const theirs = pair.find((w) => w.fromId === toId && !w.answeredAt);
    const now = new Date();
    const save = (answeredAt: Date | null) => tx.insert(friendWaves).values({ fromId, toId, body, about, answeredAt, createdAt: now })
      .onConflictDoUpdate({ target: [friendWaves.fromId, friendWaves.toId], set: { body, about, answeredAt, createdAt: now } });

    if (!theirs) {
      if (mine && now.getTime() - mine.createdAt.getTime() < WAVE_AGAIN_DAYS * 86_400_000) return { status: "waved" as const, tell: false };
      const [{ n }] = await tx.select({ n: count() }).from(friendWaves)
        .where(and(eq(friendWaves.fromId, fromId), gt(friendWaves.createdAt, new Date(now.getTime() - 86_400_000))));
      if (Number(n) >= WAVES_PER_DAY) throw new FriendsError(429, `That's ${WAVES_PER_DAY} waves today. Come back tomorrow for more.`);
      await save(null);
      return { status: "waved" as const, tell: !mine };
    }

    await save(now);
    await tx.update(friendWaves).set({ answeredAt: now }).where(eq(friendWaves.id, theirs.id));
    // One chat per pair: if they're already connected, that chat stands.
    const [existing] = await tx.select({ id: matches.id }).from(matches).where(and(
      eq(matches.status, "matched"),
      or(and(eq(matches.user1Id, fromId), eq(matches.user2Id, toId)), and(eq(matches.user1Id, toId), eq(matches.user2Id, fromId))),
    ));
    if (existing) return { status: "friends" as const, matchId: existing.id, fresh: false };
    // I've just read their words in the wave, so the chat isn't unread for me.
    const [m] = await tx.insert(matches).values({ user1Id: toId, user2Id: fromId, status: "matched", kind: "friends", user2LastReadAt: now }).returning({ id: matches.id });
    const opening = [
      { senderId: toId, content: theirs.body, createdAt: new Date(now.getTime() - 1000) },
      { senderId: fromId, content: body, createdAt: now },
    ].flatMap((x) => (x.content ? [{ ...x, content: x.content, matchId: m.id }] : []));
    if (opening.length) await tx.insert(directMessages).values(opening);
    return { status: "friends" as const, matchId: m.id, fresh: true };
  });

  if (body) safety.scanText({ senderId: fromId, text: body, source: "friends", recipientId: toId }).catch(() => {});
  if (out.status === "waved") {
    if (out.tell) {
      sendCategorizedPush(toId, "matches", {
        title: `${firstName(me.name)} waved at you`, body: body ?? "Wave back and you can chat.", url: "/friends/people", tag: "friend-waves",
      }).catch(() => {});
    }
    return { status: "waved" };
  }
  if (out.fresh) {
    for (const [to, other, said] of [[fromId, them.name, null], [toId, me.name, body]] as const) {
      notify(to, "matches", {
        type: "friend", title: `You and ${firstName(other)} are friends on Destira`, body: said ?? "Your chat is open.",
        url: `/chat/${out.matchId}`, tag: `friends-${out.matchId}`,
      }).catch(() => {});
    }
  }
  return { status: "friends", matchId: out.matchId };
}

export function registerFriendWaveRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.post("/api/friends/wave/:userId", friendsRoute(getUserId, async (req, res, userId) => {
    if (await safety.blockIfHeld(res, userId)) return;
    const out = await wave(userId, String(req.params.userId), req.body ?? {});
    res.status(out.status === "friends" ? 200 : 201).json(out);
  }));
  app.post("/api/friends/pass/:userId", friendsRoute(getUserId, async (req, res, userId) => {
    const targetId = String(req.params.userId);
    if (targetId === userId) throw new FriendsError(400, "That's you.");
    await db.insert(friendPasses).values({ userId, targetId }).onConflictDoNothing();
    res.json({ ok: true });
  }));
}
