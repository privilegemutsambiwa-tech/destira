// The Today strip and the photo theme on Friends, Home.
//   GET /api/friends/today
// Everything here is a fact: a plan they said yes to, a room of theirs where
// people wrote in the last hour, a game with people at the table. When there
// is nothing, there is no strip.
import type { Express, Request } from "express";
import { and, asc, desc, eq, exists, gt, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { db } from "../db";
import { boardPlanRequests, boardPlans, eventAttendees, events, friendPosts, groupMembers, groupMessages, groups, roomGames } from "@shared/schema";
import { harareDay, photoThemeFor } from "@shared/friend-questions";
import type { TodayTile, TodayView } from "@shared/friends-feed";
import { harareDayOf, namesList, slotName } from "@shared/plans";
import { gameName } from "@shared/room-games";
import { friendPeople, friendsMember, friendsRoute, viewer, visible, type Viewer } from "./feed";
import { firesideTile } from "./fireside";
import { friendsFreeToday, hasSaidFree } from "./free";

const DAYS_AHEAD = 3;
const ROOMS_MAX = 2;
/** One person writing isn't a conversation. */
const TALKING_FROM = 2;
const THEME_PHOTOS = 20;

async function nextPlans(userId: string, now: Date): Promise<TodayTile[]> {
  const until = new Date(now.getTime() + DAYS_AHEAD * 86_400_000);
  const [plans, going] = await Promise.all([
    db.select({ id: boardPlans.id, title: boardPlans.title, startsAt: boardPlans.startsAt }).from(boardPlans)
      .where(and(isNull(boardPlans.cancelledAt), gt(boardPlans.startsAt, now), lt(boardPlans.startsAt, until), or(
        eq(boardPlans.hostId, userId),
        exists(db.select({ x: sql`1` }).from(boardPlanRequests)
          .where(and(eq(boardPlanRequests.planId, boardPlans.id), eq(boardPlanRequests.userId, userId), eq(boardPlanRequests.status, "approved")))),
      ))).orderBy(asc(boardPlans.startsAt)).limit(1),
    db.select({ id: events.id, title: events.title, startsAt: events.startsAt }).from(eventAttendees)
      .innerJoin(events, eq(events.id, eventAttendees.eventId))
      .where(and(eq(eventAttendees.userId, userId), eq(eventAttendees.status, "going"), eq(events.status, "published"), gt(events.startsAt, now), lt(events.startsAt, until)))
      .orderBy(asc(events.startsAt)).limit(1),
  ]);
  const tile = (kind: "plan" | "event", href: string) => (p: { id: number; title: string; startsAt: Date }): TodayTile =>
    ({ key: `${kind}-${p.id}`, kind, title: p.title, startsAt: p.startsAt.toISOString(), people: null, href: href.replace(":id", String(p.id)) });
  return [...plans.map(tile("plan", "/friends/plan/:id")), ...going.map(tile("event", "/events/:id"))]
    .sort((a, b) => a.startsAt!.localeCompare(b.startsAt!));
}

/** My rooms with a conversation or a game going on right now. */
async function liveRooms(v: Viewer, now: Date): Promise<TodayTile[]> {
  const mine = db.select({ id: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, v.id));
  const writers = sql<number>`count(distinct ${groupMessages.userId})::int`;
  const [games, talking] = await Promise.all([
    db.select({ id: roomGames.id, groupId: roomGames.groupId, kind: roomGames.kind, playing: roomGames.playing, name: groups.name }).from(roomGames)
      .innerJoin(groups, eq(groups.id, roomGames.groupId))
      .where(and(inArray(roomGames.groupId, mine), eq(roomGames.status, "open"), gt(roomGames.playing, 0)))
      .orderBy(desc(roomGames.playing)).limit(ROOMS_MAX),
    db.select({ id: groups.id, name: groups.name, n: writers }).from(groupMessages)
      .innerJoin(groups, eq(groups.id, groupMessages.groupId))
      .where(and(
        inArray(groupMessages.groupId, mine), gt(groupMessages.createdAt, new Date(now.getTime() - 3600_000)), ne(groupMessages.userId, v.id),
        notInArray(groupMessages.contentType, ["system", "prompt"]), eq(groupMessages.deletedForEveryone, false), eq(groupMessages.isDeletedByAdmin, false),
        v.blocked.size ? notInArray(groupMessages.userId, Array.from(v.blocked)) : undefined,
      ))
      .groupBy(groups.id, groups.name).having(sql`${writers} >= ${TALKING_FROM}`).orderBy(desc(writers)).limit(ROOMS_MAX * 2),
  ]);
  const playing = new Set(games.map((g) => g.groupId));
  return [
    ...games.map((g): TodayTile => ({ key: `game-${g.id}`, kind: "game", title: `${gameName(g.kind)} in ${g.name}`, startsAt: null, people: g.playing, href: `/lounge/group/${g.groupId}/games/${g.id}` })),
    ...talking.filter((r) => !playing.has(r.id)).map((r): TodayTile => ({ key: `room-${r.id}`, kind: "room", title: r.name, startsAt: null, people: r.n, href: `/lounge/group/${r.id}` })),
  ].slice(0, ROOMS_MAX);
}

/** Friends free today, or on a Monday, the nudge to say when I am. */
async function freeTile(v: Viewer, now: Date): Promise<TodayTile[]> {
  const base = { key: "free", kind: "free" as const, startsAt: null, people: null };
  const free = await friendsFreeToday(v, now.getTime());
  if (free) return [{ ...base, title: namesList(free.names), note: `Free ${slotName(free.slot, now.getTime())}`, href: "/friends/plans" }];
  const monday = new Date(`${harareDayOf(now)}T00:00:00Z`).getUTCDay() === 1;
  if (!monday || await hasSaidFree(v.id, now.getTime())) return [];
  return [{ ...base, title: "When are you free this week?", note: "See which friends are too", href: "/friends/plans?free=1" }];
}

async function themeToday(v: Viewer, now: Date): Promise<TodayView["theme"]> {
  const theme = photoThemeFor(harareDay(now));
  if (!theme) return null;
  const rows = await db.select({ id: friendPosts.id, authorId: friendPosts.authorId, photos: friendPosts.photos }).from(friendPosts)
    .where(and(eq(friendPosts.theme, theme.key), visible(v))).orderBy(desc(friendPosts.id)).limit(THEME_PHOTOS);
  const people = await friendPeople(rows.map((r) => r.authorId));
  return {
    ...theme,
    posted: rows.some((r) => r.authorId === v.id),
    photos: rows.flatMap((r) => (r.photos[0] && people.has(r.authorId) ? [{ postId: r.id, thumb: r.photos[0].thumb, name: people.get(r.authorId)!.name }] : [])),
  };
}

export async function today(userId: string, now = new Date()): Promise<TodayView> {
  await friendsMember(userId);
  const v = await viewer(userId);
  const [fireside, plans, free, rooms, theme] = await Promise.all([firesideTile(userId, now), nextPlans(userId, now), freeTile(v, now), liveRooms(v, now), themeToday(v, now)]);
  return { tiles: [...fireside, ...plans, ...free, ...rooms], theme };
}

export function registerFriendTodayRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.get("/api/friends/today", friendsRoute(getUserId, async (_req, res, userId) => res.json(await today(userId))));
}
