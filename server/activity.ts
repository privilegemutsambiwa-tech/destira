// The bell and the "new since you last looked" markers (Part I).
//   GET  /api/activity            every notification of the last 60 days, newest first
//   POST /api/activity/read-all   mark them all read
//   GET  /api/activity/new        what's new, by surface, and whether anyone's waiting on a reply
//   POST /api/activity/seen/:surface
import type { Express, Request } from "express";
import { and, desc, eq, gt, ne, sql } from "drizzle-orm";
import { db } from "./db";
import { events, friendPasses, friendWaves, groupMembers, groupMessages, profiles, surfaceSeen, twinNotifications } from "@shared/schema";
import { fallbackUrl } from "@shared/notify";
import { genderMatchesSeeking } from "./storage";
import { newFriendPosts } from "./friends/feed";

export const SURFACES = ["discover", "lounge", "events", "friends"] as const;
export type Surface = (typeof SURFACES)[number];

export interface ActivityItem {
  id: number;
  type: string;
  title: string;
  body: string;
  url: string;
  read: boolean;
  createdAt: string;
}

export async function activityFor(userId: string): Promise<ActivityItem[]> {
  const rows = await db.select().from(twinNotifications)
    .where(and(eq(twinNotifications.userId, userId), sql`${twinNotifications.createdAt} > now() - interval '60 days'`))
    .orderBy(desc(twinNotifications.createdAt), desc(twinNotifications.id))
    .limit(150);
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    body: r.body,
    url: r.url || fallbackUrl(r.type),
    read: !!r.read,
    createdAt: (r.createdAt ?? new Date()).toISOString(),
  }));
}

/** Unread messages on each side, and waves you haven't answered. */
export interface Waiting { loveChats: boolean; friendChats: boolean; waves: boolean }

export async function waitingFor(userId: string): Promise<Waiting> {
  const [unread, waves] = await Promise.all([
    db.execute(sql`
      SELECT DISTINCT coalesce(m.kind, 'love') AS kind FROM matches m
      WHERE m.status = 'matched' AND (m.user1_id = ${userId} OR m.user2_id = ${userId})
        AND EXISTS (SELECT 1 FROM direct_messages d WHERE d.match_id = m.id AND d.sender_id <> ${userId}
          AND d.created_at > coalesce(CASE WHEN m.user1_id = ${userId} THEN m.user1_last_read_at ELSE m.user2_last_read_at END, 'epoch'::timestamp))`),
    db.execute(sql`
      SELECT 1 FROM ${friendWaves} w JOIN ${profiles} p ON p.user_id = w.from_id
      WHERE w.to_id = ${userId}
        AND p.moderation_status = 'active' AND p.is_public AND p.onboarding_completed AND p.looking_for IN ('friends', 'both')
        AND EXISTS (SELECT 1 FROM ${profiles} me WHERE me.user_id = ${userId} AND me.looking_for IN ('friends', 'both'))
        AND NOT EXISTS (SELECT 1 FROM ${friendWaves} b WHERE b.from_id = ${userId} AND b.to_id = w.from_id)
        AND NOT EXISTS (SELECT 1 FROM ${friendPasses} x WHERE x.user_id = ${userId} AND x.target_id = w.from_id)
        AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.status = 'matched'
          AND ((m.user1_id = ${userId} AND m.user2_id = w.from_id) OR (m.user2_id = ${userId} AND m.user1_id = w.from_id)))
        AND NOT EXISTS (SELECT 1 FROM blocked_users k
          WHERE (k.blocker_id = ${userId} AND k.blocked_id = w.from_id) OR (k.blocked_id = ${userId} AND k.blocker_id = w.from_id))
      LIMIT 1`),
  ]);
  const kinds = (unread.rows as { kind: string }[]).map((r) => r.kind);
  return { loveChats: kinds.includes("love"), friendChats: kinds.includes("friends"), waves: waves.rows.length > 0 };
}

/**
 * Something new since the member last opened each surface. A first visit
 * sets the mark and shows nothing, so a new member isn't greeted with dots.
 *   discover: someone new joined who they'd want to see
 *   lounge:   a new message from someone else in a room they're in (not muted)
 *   events:   a new public event coming up
 *   friends:  someone posted on Friends (only for members who are on it)
 */
export async function newSince(userId: string): Promise<Record<Surface, boolean>> {
  const seen = new Map((await db.select().from(surfaceSeen).where(eq(surfaceSeen.userId, userId))).map((r) => [r.surface, r.seenAt]));
  const out: Record<Surface, boolean> = { discover: false, lounge: false, events: false, friends: false };

  const d = seen.get("discover");
  if (d) {
    const [me] = await db.select({ seeking: profiles.seekingGenders }).from(profiles).where(eq(profiles.userId, userId));
    const seeking = (me?.seeking ?? []) as string[];
    const fresh = await db.select({ gender: profiles.gender }).from(profiles).where(and(
      ne(profiles.userId, userId), eq(profiles.isPublic, true), eq(profiles.onboardingCompleted, true), gt(profiles.createdAt, d),
    )).orderBy(desc(profiles.createdAt)).limit(40);
    out.discover = fresh.some((p) => seeking.includes("everyone") || genderMatchesSeeking(p.gender, seeking));
  }

  const l = seen.get("lounge");
  if (l) {
    const [hit] = await db.select({ id: groupMessages.id }).from(groupMessages)
      .innerJoin(groupMembers, and(eq(groupMembers.groupId, groupMessages.groupId), eq(groupMembers.userId, userId)))
      .where(and(
        ne(groupMessages.userId, userId), gt(groupMessages.createdAt, l),
        sql`coalesce(${groupMembers.isMuted}, false) = false`,
        sql`coalesce(${groupMessages.deletedForEveryone}, false) = false`,
        sql`coalesce(${groupMessages.isDeletedByAdmin}, false) = false`,
      )).limit(1);
    out.lounge = !!hit;
  }

  const e = seen.get("events");
  if (e) {
    const [hit] = await db.select({ id: events.id }).from(events).where(and(
      eq(events.status, "published"), eq(events.visibility, "public"),
      gt(events.createdAt, e), sql`${events.startsAt} > now()`,
    )).limit(1);
    out.events = !!hit;
  }

  const f = seen.get("friends");
  if (f) out.friends = await newFriendPosts(userId, f);
  return out;
}

export async function markSeen(userId: string, surface: Surface): Promise<void> {
  await db.insert(surfaceSeen).values({ userId, surface, seenAt: sql`now()` as any })
    .onConflictDoUpdate({ target: [surfaceSeen.userId, surfaceSeen.surface], set: { seenAt: sql`now()` } });
}

export function registerActivityRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.get("/api/activity", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      res.json(await activityFor(userId));
    } catch (e) {
      console.error("[activity] list failed:", e);
      res.status(500).json({ message: "Couldn't load your activity" });
    }
  });

  app.post("/api/activity/read-all", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    await db.update(twinNotifications).set({ read: true }).where(and(eq(twinNotifications.userId, userId), eq(twinNotifications.read, false)));
    res.json({ ok: true });
  });

  app.get("/api/activity/new", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      const [fresh, waiting] = await Promise.all([newSince(userId), waitingFor(userId)]);
      res.json({ ...fresh, ...waiting });
    } catch (e) {
      console.error("[activity] new-since failed:", e);
      res.json({ discover: false, lounge: false, events: false, friends: false, loveChats: false, friendChats: false, waves: false });
    }
  });

  app.post("/api/activity/seen/:surface", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const surface = req.params.surface as Surface;
    if (!SURFACES.includes(surface)) return res.status(400).json({ message: "Unknown surface" });
    await markSeen(userId, surface);
    res.json({ ok: true });
  });
}
