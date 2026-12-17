// Hangouts planned in a Lounge room (Phase 3: from room to real life).
//   GET    /api/groups/:id/hangouts     what's coming up, and whether I can plan one
//   POST   /api/groups/:id/hangouts     { place, area?, note?, startsAt } a member plans one
//   POST   /api/hangouts/:id/rsvp       { going } "I'm in" / "Can't make it"
//   DELETE /api/hangouts/:id            the host or a room admin calls it off
// Planning one posts a card in the chat and tells the room. Everyone who
// said "I'm in" gets a reminder two hours before.
import type { Express, Request } from "express";
import { and, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { db } from "./db";
import { groupMembers, groupMessages, groups, roomHangoutRsvps, roomHangouts, type RoomHangoutRow } from "@shared/schema";
import {
  HANGOUT_MAX_AHEAD_MS, HANGOUT_MIN_LEAD_MS, HANGOUT_NOTE_MAX, HANGOUT_ON_MS, HANGOUT_PLACE_MAX, HANGOUT_REMIND_MS,
  HANGOUT_UPCOMING_MAX, type RoomHangout, type RoomHangoutsView,
} from "@shared/lounge";
import { postingState } from "./lounge-moderation";
import { notify } from "./push";
import * as safety from "./safety";

const isMod = (role: string | null | undefined) => role === "owner" || role === "admin";
/** Members read times in Harare time: "Sat 14:00". */
export const hangoutWhen = (d: Date) =>
  d.toLocaleString("en-GB", { timeZone: "Africa/Harare", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

export async function ensureHangoutSchema(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS room_hangouts (
    id serial PRIMARY KEY,
    group_id integer NOT NULL REFERENCES groups(id),
    host_id varchar NOT NULL REFERENCES users(id),
    message_id integer,
    place text NOT NULL,
    area text,
    note text,
    starts_at timestamp NOT NULL,
    status text NOT NULL DEFAULT 'planned',
    reminded_at timestamp,
    created_at timestamp DEFAULT now()
  )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS room_hangouts_group_idx ON room_hangouts (group_id, status)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS room_hangout_rsvps (
    id serial PRIMARY KEY,
    hangout_id integer NOT NULL REFERENCES room_hangouts(id),
    user_id varchar NOT NULL REFERENCES users(id),
    created_at timestamp DEFAULT now()
  )`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS room_hangout_rsvps_pair_idx ON room_hangout_rsvps (hangout_id, user_id)`);
}

async function memberOf(groupId: number, userId: string) {
  const [m] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
  return m;
}

/** Why this member can't plan a hangout here now, or null when they can. */
async function cantPlan(groupId: number, userId: string, now: number): Promise<string | null> {
  const [room] = await db.select().from(groups).where(eq(groups.id, groupId));
  const me = await memberOf(groupId, userId);
  if (!room || !me) return "Join the room first";
  if (room.isEventChat) return "This room belongs to an event";
  if (!isMod(me.role)) {
    const st = await postingState(room, me);
    if (st.mutedUntil) return "A moderator has paused your messages in this room";
    if (!st.rulesAccepted) return "Read the room rules first";
    if (!st.hasPosted) return "Say hello in the room before you plan a hangout";
  }
  const upcoming = await db.select({ hostId: roomHangouts.hostId }).from(roomHangouts)
    .where(and(eq(roomHangouts.groupId, groupId), eq(roomHangouts.status, "planned"), gt(roomHangouts.startsAt, new Date(now))));
  if (upcoming.some((h) => h.hostId === userId)) return "You already have a hangout coming up here";
  if (upcoming.length >= HANGOUT_UPCOMING_MAX) return `A room can have ${HANGOUT_UPCOMING_MAX} hangouts coming up at a time`;
  return null;
}

export async function hangoutsFor(groupId: number, viewerId: string, now = Date.now()): Promise<RoomHangoutsView | null> {
  const me = await memberOf(groupId, viewerId);
  if (!me) return null;
  // Still to come or on now; called-off ones stay a day so their chat card can say so.
  const rows = (await db.select().from(roomHangouts)
    .where(and(eq(roomHangouts.groupId, groupId), gt(roomHangouts.startsAt, new Date(now - HANGOUT_ON_MS)))))
    .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());
  const ids = rows.map((h) => h.id);
  const rsvps = ids.length
    ? await db.select().from(roomHangoutRsvps).where(inArray(roomHangoutRsvps.hangoutId, ids))
    : [];
  const names = new Map(
    (await db.select({ userId: groupMembers.userId, nickname: groupMembers.nickname }).from(groupMembers).where(eq(groupMembers.groupId, groupId)))
      .map((m) => [m.userId, m.nickname || "Someone"]),
  );
  const hangouts: RoomHangout[] = rows.map((h) => {
    const going = rsvps.filter((r) => r.hangoutId === h.id && names.has(r.userId))
      .sort((a, b) => (a.userId === h.hostId ? -1 : b.userId === h.hostId ? 1 : new Date(a.createdAt!).getTime() - new Date(b.createdAt!).getTime()));
    const at = new Date(h.startsAt).getTime();
    return {
      id: h.id,
      messageId: h.messageId,
      place: h.place,
      area: h.area,
      note: h.note,
      startsAt: new Date(h.startsAt).toISOString(),
      status: h.status === "cancelled" ? "cancelled" : "planned",
      hostName: names.get(h.hostId) || "A member",
      isHost: h.hostId === viewerId,
      going: going.length,
      goingNames: going.slice(0, 5).map((r) => names.get(r.userId)!),
      imIn: going.some((r) => r.userId === viewerId),
      onNow: h.status === "planned" && at <= now,
      canCancel: h.status === "planned" && at > now && (h.hostId === viewerId || isMod(me.role)),
    };
  });
  const why = await cantPlan(groupId, viewerId, now);
  return { hangouts, canPlan: !why, cantPlanBecause: why };
}

type Fail = { error: number; message: string };
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

export async function planHangout(groupId: number, userId: string, body: any, now = Date.now()): Promise<RoomHangoutRow | Fail> {
  const why = await cantPlan(groupId, userId, now);
  if (why) return { error: why === "Join the room first" ? 404 : 403, message: why };
  const place = clean(body?.place, HANGOUT_PLACE_MAX);
  if (place.length < 3) return { error: 400, message: "Say where you'll meet" };
  const area = clean(body?.area, 40) || null;
  const note = clean(body?.note, HANGOUT_NOTE_MAX) || null;
  const startsAt = new Date(body?.startsAt);
  const t = startsAt.getTime();
  if (!Number.isFinite(t)) return { error: 400, message: "Pick a day and time" };
  if (t < now + HANGOUT_MIN_LEAD_MS) return { error: 400, message: "Give people at least an hour's notice" };
  if (t > now + HANGOUT_MAX_AHEAD_MS) return { error: 400, message: "Up to 30 days ahead" };

  const me = (await memberOf(groupId, userId))!;
  const nickname = me.nickname || "Someone";
  const [msg] = await db.insert(groupMessages).values({
    groupId, userId, nickname, contentType: "hangout",
    content: `📍 ${place}${area ? `, ${area}` : ""} · ${hangoutWhen(startsAt)}`,
  }).returning();
  const [h] = await db.insert(roomHangouts).values({ groupId, hostId: userId, messageId: msg.id, place, area, note, startsAt }).returning();
  await db.insert(roomHangoutRsvps).values({ hangoutId: h.id, userId }).onConflictDoNothing();

  safety.scanText({ senderId: userId, text: [place, area, note].filter(Boolean).join(" · "), source: "group", refId: msg.id, recipientId: `group:${groupId}` }).catch(() => {});
  const [room] = await db.select({ name: groups.name }).from(groups).where(eq(groups.id, groupId));
  const others = await db.select({ userId: groupMembers.userId }).from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), ne(groupMembers.userId, userId), sql`coalesce(${groupMembers.isMuted}, false) = false`));
  Promise.all(others.map((m) =>
    notify(m.userId, "lounge", {
      type: "hangout_planned",
      title: `${nickname} planned a hangout in ${room?.name ?? "your room"}`,
      body: `${place}, ${hangoutWhen(startsAt)}. Tap “I'm in” if you're coming.`,
      url: `/lounge/group/${groupId}`,
      tag: `hangout-${h.id}`,
    }).catch(() => {}),
  )).catch(() => {});
  return h;
}

async function hangoutById(id: number) {
  const [h] = await db.select().from(roomHangouts).where(eq(roomHangouts.id, id));
  return h;
}

export async function rsvpHangout(id: number, userId: string, going: boolean, now = Date.now()): Promise<{ ok: true } | Fail> {
  const h = await hangoutById(id);
  if (!h || !(await memberOf(h.groupId, userId))) return { error: 404, message: "Not found" };
  if (h.status !== "planned") return { error: 409, message: "This hangout was called off" };
  if (new Date(h.startsAt).getTime() + HANGOUT_ON_MS < now) return { error: 409, message: "This hangout has already happened" };
  if (!going) {
    if (h.hostId === userId) return { error: 400, message: "You're hosting. Call it off instead." };
    await db.delete(roomHangoutRsvps).where(and(eq(roomHangoutRsvps.hangoutId, id), eq(roomHangoutRsvps.userId, userId)));
  } else {
    await db.insert(roomHangoutRsvps).values({ hangoutId: id, userId }).onConflictDoNothing();
  }
  return { ok: true };
}

export async function cancelHangout(id: number, userId: string, now = Date.now()): Promise<{ ok: true } | Fail> {
  const h = await hangoutById(id);
  const me = h && (await memberOf(h.groupId, userId));
  if (!h || !me) return { error: 404, message: "Not found" };
  if (h.hostId !== userId && !isMod(me.role)) return { error: 403, message: "Only the host or a room admin can call it off" };
  if (new Date(h.startsAt).getTime() <= now) return { error: 409, message: "It's already started" };
  const done = await db.update(roomHangouts).set({ status: "cancelled" })
    .where(and(eq(roomHangouts.id, id), eq(roomHangouts.status, "planned"))).returning({ id: roomHangouts.id });
  if (!done.length) return { error: 409, message: "It's already been called off" };
  const going = await db.select({ userId: roomHangoutRsvps.userId }).from(roomHangoutRsvps).where(eq(roomHangoutRsvps.hangoutId, id));
  await Promise.all(going.filter((g) => g.userId !== userId).map((g) =>
    notify(g.userId, "lounge", {
      type: "hangout_off",
      title: `${h.place} on ${hangoutWhen(new Date(h.startsAt))} is off`,
      body: "The hangout was called off.",
      url: `/lounge/group/${h.groupId}`,
      tag: `hangout-${id}`,
    }).catch(() => {}),
  ));
  return { ok: true };
}

/** Reminds everyone who's in, two hours before. Returns how many hangouts it reminded. */
export async function runHangoutReminders(now = Date.now()): Promise<number> {
  const due = await db.select().from(roomHangouts)
    .where(and(eq(roomHangouts.status, "planned"), sql`${roomHangouts.remindedAt} IS NULL`,
      gt(roomHangouts.startsAt, new Date(now)), sql`${roomHangouts.startsAt} <= ${new Date(now + HANGOUT_REMIND_MS)}`));
  let n = 0;
  for (const h of due) {
    // Claimed first, so a second server never sends it twice.
    const claimed = await db.update(roomHangouts).set({ remindedAt: new Date(now) })
      .where(and(eq(roomHangouts.id, h.id), sql`${roomHangouts.remindedAt} IS NULL`)).returning({ id: roomHangouts.id });
    if (!claimed.length) continue;
    n++;
    const going = await db.select({ userId: roomHangoutRsvps.userId }).from(roomHangoutRsvps).where(eq(roomHangoutRsvps.hangoutId, h.id));
    const time = new Date(h.startsAt).toLocaleTimeString("en-GB", { timeZone: "Africa/Harare", hour: "2-digit", minute: "2-digit", hour12: false });
    await Promise.all(going.map((g) =>
      notify(g.userId, "lounge", {
        type: "hangout_soon",
        title: `${h.place} at ${time}`,
        body: `${going.length} going. Meet somewhere public and tell a friend where you'll be.`,
        url: `/lounge/group/${h.groupId}`,
        tag: `hangout-${h.id}`,
      }).catch(() => {}),
    ));
  }
  return n;
}

let timer: NodeJS.Timeout | null = null;
export function startHangoutReminders(): void {
  if (timer) return;
  const tick = () => runHangoutReminders().catch((e) => console.error("[hangouts] reminders failed:", e));
  setTimeout(tick, 30_000);
  timer = setInterval(tick, 5 * 60_000);
}

export function registerHangoutRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  ensureHangoutSchema().catch((e) => console.error("[hangouts] schema check failed:", e));
  const num = (v: string) => Number.parseInt(v, 10);

  app.get("/api/groups/:id/hangouts", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      const out = await hangoutsFor(num(req.params.id), userId);
      if (!out) return res.sendStatus(404);
      res.set("Cache-Control", "no-store").json(out);
    } catch (e) {
      console.error("[hangouts] list failed:", e);
      res.status(500).json({ message: "Couldn't load hangouts" });
    }
  });

  app.post("/api/groups/:id/hangouts", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    if (await safety.blockIfHeld(res, userId)) return;
    const r = await planHangout(num(req.params.id), userId, req.body);
    if ("error" in r) return res.status(r.error).json({ message: r.message });
    res.status(201).json(r);
  });

  app.post("/api/hangouts/:id/rsvp", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const r = await rsvpHangout(num(req.params.id), userId, req.body?.going !== false);
    if ("error" in r) return res.status(r.error).json({ message: r.message });
    res.json(r);
  });

  app.delete("/api/hangouts/:id", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const r = await cancelHangout(num(req.params.id), userId);
    if ("error" in r) return res.status(r.error).json({ message: r.message });
    res.json(r);
  });
}
