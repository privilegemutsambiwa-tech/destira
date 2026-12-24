// The Lounge on the Friends side: rooms that are alive, rooms friends are in,
// and what starts in the next few hours.
//   GET /api/friends/lounge
// Rooms are the ones this member is in plus open ones. Circles, plans and
// event chats are never here. Counts leave out anyone across a block.
import type { Express, Request } from "express";
import { and, count, eq, gt, inArray, isNotNull, lt, notInArray, or, sql } from "drizzle-orm";
import { db } from "../db";
import {
  gameNightRsvps, gameNights, groupMembers, groupMessages, groups, profiles, roomGames, roomHangoutRsvps, roomHangouts,
} from "@shared/schema";
import { LATER_HOURS, LIVE_FROM, type FriendsLoungeView, type FriendsRoom, type LaterItem, type LiveRoom } from "@shared/friends-lounge";
import { gameName } from "@shared/room-games";
import { hereNow } from "../room-live";
import { friendPeople, friendsMember, friendsRoute, onFriends, viewer, type Viewer } from "./feed";

const HOUR = 3600_000;
const FACES = 4;
const LIVE_MAX = 6;
const FRIENDS_MAX = 8;

async function live(v: Viewer, rooms: number[], mine: Set<number>, now: Date): Promise<LiveRoom[]> {
  const [wrote, games] = await Promise.all([
    db.select({ groupId: groupMessages.groupId, userId: groupMessages.userId }).from(groupMessages).where(and(
      inArray(groupMessages.groupId, rooms), gt(groupMessages.createdAt, new Date(now.getTime() - HOUR)),
      notInArray(groupMessages.contentType, ["system", "prompt"]),
      sql`coalesce(${groupMessages.deletedForEveryone}, false) = false`, sql`coalesce(${groupMessages.isDeletedByAdmin}, false) = false`,
    )).groupBy(groupMessages.groupId, groupMessages.userId),
    db.select({ groupId: roomGames.groupId, id: roomGames.id, kind: roomGames.kind, playing: roomGames.playing }).from(roomGames)
      .where(and(inArray(roomGames.groupId, rooms), eq(roomGames.status, "open"), gt(roomGames.playing, 0))),
  ]);
  const ok = (id: string) => !v.blocked.has(id);
  const found = rooms.map((groupId) => {
    const writers = wrote.filter((w) => w.groupId === groupId && ok(w.userId)).map((w) => w.userId);
    const here = hereNow(groupId, now.getTime()).filter(ok);
    const g = games.find((x) => x.groupId === groupId);
    return { groupId, here, writers, game: g ? { id: g.id, kind: g.kind, playing: g.playing } : null };
  }).filter((r) => r.game || r.here.length >= LIVE_FROM || r.writers.length >= LIVE_FROM)
    .sort((a, b) => Number(!!b.game) - Number(!!a.game) || b.here.length - a.here.length || b.writers.length - a.writers.length)
    .slice(0, LIVE_MAX);
  const ids = Array.from(new Set(found.flatMap((r) => [...r.here, ...r.writers])));
  // Only people who show their profile, the same rule as a room's faces.
  const shown = ids.length ? await db.select({ id: profiles.userId }).from(profiles)
    .where(and(inArray(profiles.userId, ids), eq(profiles.isPublic, true), eq(profiles.moderationStatus, "active"), isNotNull(profiles.coverPhotoUrl))) : [];
  const people = await friendPeople(shown.map((s) => s.id));
  // Who's inside is for the people inside: from outside, a count and your own friends.
  return found.map((r) => ({
    groupId: r.groupId, here: r.here.length, talking: r.writers.length, game: r.game,
    faces: Array.from(new Set([...r.here, ...r.writers])).filter((id) => id !== v.id && (mine.has(r.groupId) || v.friends.has(id)))
      .sort((a, b) => Number(v.friends.has(b)) - Number(v.friends.has(a))).flatMap((id) => people.get(id) ?? []).slice(0, FACES),
  }));
}

async function friendsIn(v: Viewer, rooms: number[]): Promise<FriendsRoom[]> {
  const ids = Array.from(v.friends).filter((id) => !v.blocked.has(id));
  if (!ids.length) return [];
  const rows = await db.select({ groupId: groupMembers.groupId, userId: groupMembers.userId }).from(groupMembers)
    .innerJoin(profiles, and(eq(profiles.userId, groupMembers.userId), onFriends))
    .where(and(inArray(groupMembers.groupId, rooms), inArray(groupMembers.userId, ids)));
  const people = await friendPeople(rows.map((r) => r.userId));
  const by = new Map<number, FriendsRoom>();
  for (const r of rows) {
    const p = people.get(r.userId);
    if (!p) continue;
    const room = by.get(r.groupId) ?? { groupId: r.groupId, friends: [], faces: [] };
    room.friends.push(p.name);
    if (room.faces.length < FACES) room.faces.push(p);
    by.set(r.groupId, room);
  }
  return Array.from(by.values()).sort((a, b) => b.friends.length - a.friends.length || a.groupId - b.groupId).slice(0, FRIENDS_MAX);
}

async function later(v: Viewer, rooms: { id: number; name: string }[], mine: Set<number>, now: Date): Promise<LaterItem[]> {
  const until = new Date(now.getTime() + LATER_HOURS * HOUR);
  const ids = rooms.map((r) => r.id);
  const own = ids.filter((id) => mine.has(id));
  const [nights, hangs] = await Promise.all([
    db.select().from(gameNights).where(and(inArray(gameNights.groupId, ids), eq(gameNights.status, "scheduled"), gt(gameNights.startsAt, now), lt(gameNights.startsAt, until))),
    // Where people are meeting is only for people in the room.
    own.length ? db.select().from(roomHangouts).where(and(inArray(roomHangouts.groupId, own), eq(roomHangouts.status, "planned"), gt(roomHangouts.startsAt, now), lt(roomHangouts.startsAt, until))) : [],
  ]);
  const [inGames, inHangs] = await Promise.all([
    nights.length ? db.select({ id: gameNightRsvps.gameNightId, n: count() }).from(gameNightRsvps).where(inArray(gameNightRsvps.gameNightId, nights.map((n) => n.id))).groupBy(gameNightRsvps.gameNightId) : [],
    hangs.length ? db.select({ id: roomHangoutRsvps.hangoutId, n: count() }).from(roomHangoutRsvps).where(inArray(roomHangoutRsvps.hangoutId, hangs.map((h) => h.id))).groupBy(roomHangoutRsvps.hangoutId) : [],
  ]);
  const room = new Map(rooms.map((r) => [r.id, r.name]));
  const going = (rows: { id: number; n: number }[], id: number) => Number(rows.find((r) => r.id === id)?.n ?? 0);
  return [
    ...nights.filter((n) => !v.blocked.has(n.hostId)).map((n): LaterItem => ({
      key: `game-${n.id}`, kind: "game", groupId: n.groupId, title: `${gameName(n.kind)} in ${room.get(n.groupId)}`, startsAt: n.startsAt.toISOString(), going: going(inGames, n.id),
    })),
    ...hangs.filter((h) => !v.blocked.has(h.hostId)).map((h): LaterItem => ({
      key: `hangout-${h.id}`, kind: "hangout", groupId: h.groupId, title: h.note || `Meet at ${h.place}`, startsAt: h.startsAt.toISOString(), going: going(inHangs, h.id),
    })),
  ].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export async function friendsLounge(userId: string, now = new Date()): Promise<FriendsLoungeView> {
  await friendsMember(userId);
  const [v, mineRows] = await Promise.all([viewer(userId), db.select({ id: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, userId))]);
  const mine = new Set(mineRows.map((r) => r.id));
  const rooms = await db.select({ id: groups.id, name: groups.name }).from(groups).where(and(
    sql`coalesce(${groups.isEventChat}, false) = false`,
    or(eq(groups.privacyMode, "open"), mine.size ? inArray(groups.id, Array.from(mine)) : undefined),
  ));
  if (!rooms.length) return { live: [], friends: [], later: [] };
  const ids = rooms.map((r) => r.id);
  const [on, friends, soon] = await Promise.all([live(v, ids, mine, now), friendsIn(v, ids), later(v, rooms, mine, now)]);
  return { live: on, friends, later: soon };
}

export function registerFriendLoungeRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.get("/api/friends/lounge", friendsRoute(getUserId, async (_req, res, userId) => res.json(await friendsLounge(userId))));
}
