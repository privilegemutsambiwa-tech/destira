// What makes a room feel alive (Lounge plan, Phase 2):
//   POST   /api/groups/:id/presence            { typing? } a heartbeat while the room is open;
//                                              answers who's here and who's typing
//   GET    /api/groups/:id/peek                an open room's last few messages, for people deciding to join
//   GET    /api/groups/:id/pins                pinned messages, newest first (members)
//   POST   /api/groups/:id/pins                { messageId } admins; past ROOM_PIN_MAX the oldest goes
//   DELETE /api/groups/:id/pins/:messageId     admins
//   PATCH  /api/groups/:id/messages/:messageId { content } your own text message, for ROOM_EDIT_MINUTES
//
// Presence lives in this process's memory, not the database: it only means
// anything for half a minute, and the service runs as one instance. A
// restart simply forgets it until the next heartbeats.
import type { Express, Request } from "express";
import { and, asc, desc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import { db } from "./db";
import { blockedUsers, groupMembers, groupMessages, groups, roomPins } from "@shared/schema";
import {
  PRESENCE_HERE_MS, PRESENCE_TYPING_MS, ROOM_EDIT_MINUTES, ROOM_PEEK_SIZE, ROOM_PIN_MAX,
  type RoomPeekMessage, type RoomPin, type RoomPresence,
} from "@shared/lounge";
import * as safety from "./safety";
import { denyIfFiltered } from "./room-safety";

type Seen = { at: number; typingUntil: number; name: string };
const presence = new Map<number, Map<string, Seen>>();

/** Records a heartbeat and answers for the room (exported for tests). */
export function heartbeat(groupId: number, userId: string, name: string, typing: boolean | undefined, now = Date.now()): RoomPresence {
  let room = presence.get(groupId);
  if (!room) presence.set(groupId, (room = new Map()));
  const prev = room.get(userId);
  room.set(userId, {
    at: now,
    name,
    // Sending (typing: false) ends it straight away; a plain heartbeat keeps it.
    typingUntil: typing ? now + PRESENCE_TYPING_MS : prev && typing === undefined ? prev.typingUntil : 0,
  });
  let here = 0;
  const typingNames: string[] = [];
  for (const [id, s] of Array.from(room.entries())) {
    if (now - s.at > PRESENCE_HERE_MS) {
      room.delete(id);
      continue;
    }
    here++;
    if (id !== userId && s.typingUntil > now) typingNames.push(s.name);
  }
  return { here, typing: typingNames.slice(0, 5) };
}

/** Who's in the room's chat right now. */
export function hereNow(groupId: number, now = Date.now()): string[] {
  return Array.from(presence.get(groupId)?.entries() ?? []).filter(([, s]) => now - s.at <= PRESENCE_HERE_MS).map(([id]) => id);
}

/** Someone left the room (or the app): they stop counting at once. */
export function leave(groupId: number, userId: string) {
  presence.get(groupId)?.delete(userId);
}

export async function ensureRoomLiveSchema(): Promise<void> {
  await db.execute(sql`ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS edited_at timestamp`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS room_pins (
    id serial PRIMARY KEY,
    group_id integer NOT NULL REFERENCES groups(id),
    message_id integer NOT NULL REFERENCES group_messages(id),
    pinned_by varchar NOT NULL REFERENCES users(id),
    created_at timestamp DEFAULT now()
  )`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS room_pins_group_message_idx ON room_pins (group_id, message_id)`);
}

async function membership(groupId: number, userId: string) {
  const [m] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
  return m;
}
const isMod = (role: string | null | undefined) => role === "owner" || role === "admin";

export async function roomPinList(groupId: number): Promise<RoomPin[]> {
  const rows = await db
    .select({
      messageId: roomPins.messageId, pinnedAt: roomPins.createdAt,
      content: groupMessages.content, contentType: groupMessages.contentType, nickname: groupMessages.nickname,
      removed: sql<boolean>`coalesce(${groupMessages.isDeletedByAdmin}, false) or coalesce(${groupMessages.deletedForEveryone}, false)`,
    })
    .from(roomPins)
    .innerJoin(groupMessages, eq(groupMessages.id, roomPins.messageId))
    .where(eq(roomPins.groupId, groupId))
    .orderBy(desc(roomPins.createdAt), desc(roomPins.id));
  return rows
    .filter((r) => !r.removed)
    .map((r) => ({
      messageId: r.messageId,
      content: r.content,
      contentType: r.contentType,
      nickname: r.nickname,
      pinnedAt: (r.pinnedAt ?? new Date()).toISOString(),
    }));
}

export async function roomPeek(groupId: number, viewerId: string): Promise<RoomPeekMessage[]> {
  const [g] = await db.select({ privacyMode: groups.privacyMode, isEventChat: groups.isEventChat }).from(groups).where(eq(groups.id, groupId));
  if (!g || (g.privacyMode ?? "open") !== "open" || g.isEventChat) return [];
  const blocks = await db.select({ a: blockedUsers.blockerId, b: blockedUsers.blockedId }).from(blockedUsers)
    .where(or(eq(blockedUsers.blockerId, viewerId), eq(blockedUsers.blockedId, viewerId)));
  const hidden = new Set(blocks.map((r) => (r.a === viewerId ? r.b : r.a)));
  const rows = await db.select().from(groupMessages)
    .where(and(eq(groupMessages.groupId, groupId), notInArray(groupMessages.contentType, ["system"])))
    .orderBy(desc(groupMessages.createdAt), desc(groupMessages.id))
    .limit(ROOM_PEEK_SIZE * 2);
  return rows
    .filter((m) => !hidden.has(m.userId) && !m.isDeletedByAdmin && !m.deletedForEveryone)
    .slice(0, ROOM_PEEK_SIZE)
    .reverse()
    .map((m) => ({
      id: m.id,
      nickname: m.nickname,
      contentType: m.contentType,
      content: m.contentType === "text" || m.contentType === "prompt" ? m.content : PEEK_LABELS[m.contentType] ?? "Message",
      createdAt: (m.createdAt ?? new Date()).toISOString(),
    }));
}
const PEEK_LABELS: Record<string, string> = { image: "Photo", video: "Video", voice: "Voice note", poll: "Poll", game: "Game" };

/** Pins a message; past the limit the oldest pin is dropped. */
export async function pinMessage(groupId: number, messageId: number, by: string): Promise<RoomPin[]> {
  await db.insert(roomPins).values({ groupId, messageId, pinnedBy: by }).onConflictDoNothing();
  const all = await db.select({ id: roomPins.id }).from(roomPins).where(eq(roomPins.groupId, groupId)).orderBy(asc(roomPins.createdAt), asc(roomPins.id));
  const extra = all.slice(0, Math.max(0, all.length - ROOM_PIN_MAX)).map((r) => r.id);
  if (extra.length) await db.delete(roomPins).where(inArray(roomPins.id, extra));
  return roomPinList(groupId);
}

export function registerRoomLiveRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  ensureRoomLiveSchema().catch((e) => console.error("[lounge] live schema check failed:", e));

  app.post("/api/groups/:id/presence", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    try {
      const me = await membership(groupId, userId);
      if (!me) return res.sendStatus(403);
      if (req.body?.leaving) {
        leave(groupId, userId);
        return res.sendStatus(204);
      }
      const typing = req.body?.typing === true ? true : req.body?.typing === false ? false : undefined;
      res.set("Cache-Control", "no-store");
      res.json(heartbeat(groupId, userId, me.nickname || "Someone", typing));
    } catch (e) {
      res.status(500).json({ message: "Couldn't update the room" });
    }
  });

  // A look inside an open room before joining: its last few messages, read
  // only. Never private, invite-only, request-to-join or event rooms, and
  // never people the viewer blocked or who blocked them.
  app.get("/api/groups/:id/peek", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    try {
      res.json(await roomPeek(groupId, userId));
    } catch (e) {
      res.status(500).json({ message: "Couldn't load the room" });
    }
  });

  app.get("/api/groups/:id/pins", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    try {
      if (!(await membership(groupId, userId))) return res.json([]);
      res.json(await roomPinList(groupId));
    } catch (e) {
      res.status(500).json({ message: "Couldn't load pinned messages" });
    }
  });

  app.post("/api/groups/:id/pins", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    const messageId = parseInt(req.body?.messageId);
    if (!Number.isFinite(messageId)) return res.status(400).json({ message: "messageId is required" });
    try {
      const me = await membership(groupId, userId);
      if (!me || !isMod(me.role)) return res.status(403).json({ message: "Only the room's admins can pin messages" });
      const [msg] = await db.select().from(groupMessages).where(and(eq(groupMessages.id, messageId), eq(groupMessages.groupId, groupId)));
      if (!msg || msg.isDeletedByAdmin || msg.deletedForEveryone) return res.status(404).json({ message: "That message isn't in this room any more" });
      res.json(await pinMessage(groupId, messageId, userId));
    } catch (e) {
      res.status(500).json({ message: "Couldn't pin that" });
    }
  });

  app.delete("/api/groups/:id/pins/:messageId", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    const messageId = parseInt(req.params.messageId);
    try {
      const me = await membership(groupId, userId);
      if (!me || !isMod(me.role)) return res.status(403).json({ message: "Only the room's admins can unpin messages" });
      await db.delete(roomPins).where(and(eq(roomPins.groupId, groupId), eq(roomPins.messageId, messageId)));
      res.json(await roomPinList(groupId));
    } catch (e) {
      res.status(500).json({ message: "Couldn't unpin that" });
    }
  });

  app.patch("/api/groups/:id/messages/:messageId", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    const messageId = parseInt(req.params.messageId);
    const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    if (!content) return res.status(400).json({ message: "Write something first" });
    if (content.length > 4000) return res.status(400).json({ message: "That's too long" });
    try {
      const me = await membership(groupId, userId);
      if (!me) return res.sendStatus(403);
      if (me.mutedUntil && new Date(me.mutedUntil) > new Date()) {
        return res.status(403).json({ code: "paused", message: "A moderator has paused your messages in this room for now." });
      }
      const [msg] = await db.select().from(groupMessages).where(and(eq(groupMessages.id, messageId), eq(groupMessages.groupId, groupId)));
      if (!msg || msg.userId !== userId) return res.status(404).json({ message: "You can only edit your own messages" });
      if (msg.contentType !== "text" || msg.isDeletedByAdmin || msg.deletedForEveryone) return res.status(400).json({ message: "This message can't be edited" });
      if (!msg.createdAt || Date.now() - new Date(msg.createdAt).getTime() > ROOM_EDIT_MINUTES * 60_000) {
        return res.status(400).json({ code: "too_late", message: `Messages can be edited for ${ROOM_EDIT_MINUTES} minutes after sending.` });
      }
      if (content === msg.content) return res.json({ ...msg, originalContent: null, mediaKey: null });
      if (await denyIfFiltered(res, groupId, me, content)) return;
      if (await safety.blockIfHeld(res, userId)) return;
      const [saved] = await db.update(groupMessages)
        // The first version stays on the server for reports, never sent to clients.
        .set({ content, editedAt: new Date(), originalContent: msg.originalContent ?? msg.content })
        .where(eq(groupMessages.id, messageId))
        .returning();
      res.json({ ...saved, originalContent: null, mediaKey: null });
      safety.scanText({ senderId: userId, text: content, source: "group", refId: messageId, recipientId: `group:${groupId}` }).catch(() => {});
    } catch (e) {
      res.status(500).json({ message: "Couldn't edit that" });
    }
  });
}
