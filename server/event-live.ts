// The night keeps going (Events Phase 4, shared/event-live.ts).
//
//   GET    /api/events/:id/live              updates, photo roll, follow state
//   POST   /api/events/:id/updates           { body } host or co-host; everyone going hears it
//   DELETE /api/events/:id/updates/:uid      the author, or the host
//   POST   /api/events/:id/roll              multipart "image"; people going, while the roll is open
//   DELETE /api/events/:id/roll/:pid         who added it, or the host / a co-host
//   POST   /api/hosts/:hostId/follow         follow a host
//   DELETE /api/hosts/:hostId/follow
//
// Who sees what: updates and the roll are for the people on the event (going
// or waitlisted), its host and co-hosts. Following a host means their next
// published event reaches you first (notifyFollowers).
import type { Express, Request } from "express";
import sharp from "sharp";
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "./db";
import { eventAttendees, eventRollPhotos, eventUpdates, events, hostFollows, profiles, type Event } from "@shared/schema";
import { runsEvent } from "@shared/event-access";
import { ROLL_PHOTOS_EACH, UPDATE_MAX_CHARS, rollWindow, type EventLive } from "@shared/event-live";
import { notify } from "./push";
import { putObject, generateFilename } from "./storage/objectStorage";
import { upload } from "./routes/shared";

export class LiveError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function ensureLiveSchema(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS event_updates (
    id serial PRIMARY KEY,
    event_id integer NOT NULL REFERENCES events(id),
    author_id varchar NOT NULL REFERENCES users(id),
    body text NOT NULL,
    created_at timestamp NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS event_updates_event_idx ON event_updates (event_id)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS event_roll_photos (
    id serial PRIMARY KEY,
    event_id integer NOT NULL REFERENCES events(id),
    user_id varchar NOT NULL REFERENCES users(id),
    url text NOT NULL,
    width integer,
    height integer,
    created_at timestamp NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS event_roll_photos_event_idx ON event_roll_photos (event_id)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS host_follows (
    follower_id varchar NOT NULL REFERENCES users(id),
    host_id varchar NOT NULL REFERENCES users(id),
    created_at timestamp NOT NULL DEFAULT now(),
    PRIMARY KEY (follower_id, host_id)
  )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS host_follows_host_idx ON host_follows (host_id)`);
}

async function loadEvent(eventId: number): Promise<Event> {
  const [e] = await db.select().from(events).where(eq(events.id, eventId));
  if (!e) throw new LiveError(404, "Not found");
  return e;
}

async function statusOn(eventId: number, userId: string): Promise<string | null> {
  const [a] = await db.select({ s: eventAttendees.status }).from(eventAttendees)
    .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.userId, userId)));
  return a?.s ?? null;
}

/** On the event: host, co-host, going or waitlisted. */
async function onEvent(e: Event, userId: string): Promise<boolean> {
  if (runsEvent(e, userId)) return true;
  const s = await statusOn(e.id, userId);
  return s === "going" || s === "waitlisted";
}

async function names(ids: string[]): Promise<Map<string, string>> {
  const u = Array.from(new Set(ids));
  if (!u.length) return new Map();
  const rows = await db.select({ id: profiles.userId, nick: profiles.groupNickname, name: profiles.displayName })
    .from(profiles).where(inArray(profiles.userId, u));
  return new Map(rows.map((r) => [r.id, r.nick || r.name || "A member"]));
}

export async function eventLive(eventId: number, viewerId: string, now = new Date()): Promise<EventLive> {
  const e = await loadEvent(eventId);
  const allowed = await onEvent(e, viewerId);
  const w = rollWindow(e);
  const [f] = await db.select({ x: hostFollows.followerId }).from(hostFollows)
    .where(and(eq(hostFollows.followerId, viewerId), eq(hostFollows.hostId, e.hostUserId)));
  const followers = e.hostUserId === viewerId
    ? Number((await db.select({ c: count() }).from(hostFollows).where(eq(hostFollows.hostId, e.hostUserId)))[0].c)
    : null;
  if (!allowed) {
    return { updates: [], roll: [], canPost: false, canAddPhotos: false, rollOpensAt: w.opensAt.toISOString(), rollClosesAt: w.closesAt.toISOString(), following: !!f, followers };
  }
  const ups = await db.select().from(eventUpdates).where(eq(eventUpdates.eventId, eventId)).orderBy(desc(eventUpdates.createdAt)).limit(50);
  const roll = await db.select().from(eventRollPhotos).where(eq(eventRollPhotos.eventId, eventId)).orderBy(desc(eventRollPhotos.createdAt)).limit(200);
  const nm = await names([...ups.map((u) => u.authorId), ...roll.map((r) => r.userId)]);
  const going = runsEvent(e, viewerId) || (await statusOn(eventId, viewerId)) === "going";
  return {
    updates: ups.map((u) => ({ id: u.id, body: u.body, authorName: nm.get(u.authorId) ?? "The host", createdAt: u.createdAt.toISOString(), mine: u.authorId === viewerId })),
    roll: roll.map((r) => ({ id: r.id, url: r.url, width: r.width, height: r.height, byName: nm.get(r.userId) ?? "A guest", mine: r.userId === viewerId, createdAt: r.createdAt.toISOString() })),
    canPost: runsEvent(e, viewerId) && e.status === "published",
    canAddPhotos: going && e.status === "published" && now >= w.opensAt && now < w.closesAt,
    rollOpensAt: w.opensAt.toISOString(),
    rollClosesAt: w.closesAt.toISOString(),
    following: !!f,
    followers,
  };
}

/** The host or a co-host posts an update; everyone going hears it. */
export async function postUpdate(eventId: number, authorId: string, raw: unknown): Promise<number> {
  const e = await loadEvent(eventId);
  if (!runsEvent(e, authorId)) throw new LiveError(403, "Only the host and co-hosts post updates.");
  if (e.status !== "published") throw new LiveError(409, "This event isn't on.");
  const body = typeof raw === "string" ? raw.trim() : "";
  if (!body) throw new LiveError(400, "Write something first.");
  if (body.length > UPDATE_MAX_CHARS) throw new LiveError(400, `Keep it under ${UPDATE_MAX_CHARS} characters.`);
  const [u] = await db.insert(eventUpdates).values({ eventId, authorId, body }).returning({ id: eventUpdates.id });
  const going = await db.select({ userId: eventAttendees.userId }).from(eventAttendees)
    .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.status, "going")));
  const to = new Set([...going.map((g) => g.userId), e.hostUserId, ...(e.coHostIds ?? [])]);
  to.delete(authorId);
  const preview = body.length > 120 ? `${body.slice(0, 117)}...` : body;
  for (const userId of Array.from(to)) {
    notify(userId, "events", { type: "event_update", title: e.title, body: preview, url: `/events/${eventId}`, tag: `event-update-${eventId}` }).catch(() => {});
  }
  return u.id;
}

export async function deleteUpdate(eventId: number, actorId: string, updateId: number): Promise<void> {
  const e = await loadEvent(eventId);
  const [u] = await db.select().from(eventUpdates).where(and(eq(eventUpdates.id, updateId), eq(eventUpdates.eventId, eventId)));
  if (!u) throw new LiveError(404, "Not found");
  if (u.authorId !== actorId && e.hostUserId !== actorId) throw new LiveError(403, "Not yours to remove.");
  await db.delete(eventUpdates).where(eq(eventUpdates.id, updateId));
}

/** May this member add to the roll now? Throws why not. */
export async function assertCanAddPhoto(eventId: number, userId: string, now = new Date()): Promise<Event> {
  const e = await loadEvent(eventId);
  if (e.status !== "published") throw new LiveError(409, "This event isn't on.");
  if (!runsEvent(e, userId) && (await statusOn(eventId, userId)) !== "going") throw new LiveError(403, "The photo roll is for the people going.");
  const w = rollWindow(e);
  if (now < w.opensAt) throw new LiveError(409, "The photo roll opens 3 hours before the start.");
  if (now >= w.closesAt) throw new LiveError(409, "The photo roll for this event has closed.");
  const [{ c }] = await db.select({ c: count() }).from(eventRollPhotos)
    .where(and(eq(eventRollPhotos.eventId, eventId), eq(eventRollPhotos.userId, userId)));
  if (Number(c) >= ROLL_PHOTOS_EACH) throw new LiveError(422, `You've added ${ROLL_PHOTOS_EACH} photos, the most one person can.`);
  return e;
}

export async function addRollPhoto(eventId: number, userId: string, photo: { url: string; width: number | null; height: number | null }): Promise<number> {
  await assertCanAddPhoto(eventId, userId);
  const [r] = await db.insert(eventRollPhotos).values({ eventId, userId, ...photo }).returning({ id: eventRollPhotos.id });
  return r.id;
}

export async function deleteRollPhoto(eventId: number, actorId: string, photoId: number): Promise<void> {
  const e = await loadEvent(eventId);
  const [p] = await db.select().from(eventRollPhotos).where(and(eq(eventRollPhotos.id, photoId), eq(eventRollPhotos.eventId, eventId)));
  if (!p) throw new LiveError(404, "Not found");
  if (p.userId !== actorId && !runsEvent(e, actorId)) throw new LiveError(403, "Not yours to remove.");
  await db.delete(eventRollPhotos).where(eq(eventRollPhotos.id, photoId));
}

export async function followHost(followerId: string, hostId: string): Promise<void> {
  if (followerId === hostId) throw new LiveError(400, "That's you.");
  const [h] = await db.select({ id: profiles.userId }).from(profiles).where(eq(profiles.userId, hostId));
  if (!h) throw new LiveError(404, "Not found");
  await db.insert(hostFollows).values({ followerId, hostId }).onConflictDoNothing();
}

export async function unfollowHost(followerId: string, hostId: string): Promise<void> {
  await db.delete(hostFollows).where(and(eq(hostFollows.followerId, followerId), eq(hostFollows.hostId, hostId)));
}

/** A host's new event is up: the people who follow them hear first. Returns how many. */
export async function notifyFollowers(e: Pick<Event, "id" | "hostUserId" | "title" | "status" | "isOfficial">): Promise<number> {
  if (e.status !== "published" || e.isOfficial) return 0;
  const rows = await db.select({ f: hostFollows.followerId }).from(hostFollows).where(eq(hostFollows.hostId, e.hostUserId));
  for (const { f } of rows) {
    notify(f, "events", {
      type: "host_new_event", title: "A host you follow has a new event", body: e.title, url: `/events/${e.id}`, tag: `host-new-${e.id}`,
    }, { dedupeKey: `host-new-${e.id}-${f}` }).catch(() => {});
  }
  return rows.length;
}

export function registerEventLiveRoutes(app: Express, getUserId: (req: Request) => string | null) {
  ensureLiveSchema().catch((err) => console.error("[live] schema check failed:", err));
  const wrap = (fn: (req: any, res: any, userId: string) => Promise<void>) => async (req: any, res: any) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      await fn(req, res, userId);
    } catch (err) {
      if (err instanceof LiveError) return res.status(err.status).json({ message: err.message });
      console.error("[live] request failed:", err);
      res.status(500).json({ message: "Something went wrong. Try again." });
    }
  };
  const id = (req: any) => Number(req.params.id);

  app.get("/api/events/:id/live", wrap(async (req, res, userId) => { res.json(await eventLive(id(req), userId)); }));
  app.post("/api/events/:id/updates", wrap(async (req, res, userId) => { res.status(201).json({ id: await postUpdate(id(req), userId, req.body?.body) }); }));
  app.delete("/api/events/:id/updates/:uid", wrap(async (req, res, userId) => { await deleteUpdate(id(req), userId, Number(req.params.uid)); res.json({ ok: true }); }));
  app.post("/api/events/:id/roll", upload.single("image"), wrap(async (req, res, userId) => {
    if (!req.file) throw new LiveError(400, "No photo attached.");
    await assertCanAddPhoto(id(req), userId);
    // Re-encoding through sharp drops EXIF (and GPS); small sizes save data.
    const buf = req.file.buffer as Buffer;
    const base = generateFilename(req.file.originalname).replace(/\.[^.]+$/, "");
    const meta = await sharp(buf).rotate().metadata();
    for (const w of [480, 960, 1600]) {
      const out = await sharp(buf).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
      await putObject(`${base}-${w}.webp`, out, "image/webp");
    }
    const pid = await addRollPhoto(id(req), userId, { url: `/uploads/${base}-1600.webp`, width: meta.width ?? null, height: meta.height ?? null });
    res.status(201).json({ id: pid });
  }));
  app.delete("/api/events/:id/roll/:pid", wrap(async (req, res, userId) => { await deleteRollPhoto(id(req), userId, Number(req.params.pid)); res.json({ ok: true }); }));
  app.post("/api/hosts/:hostId/follow", wrap(async (req, res, userId) => { await followHost(userId, String(req.params.hostId)); res.json({ following: true }); }));
  app.delete("/api/hosts/:hostId/follow", wrap(async (req, res, userId) => { await unfollowHost(userId, String(req.params.hostId)); res.json({ following: false }); }));
}
