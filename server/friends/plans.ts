// The Plans page: everything this member could be at in the next seven days,
// from wherever it was made, on one timeline.
//   GET /api/friends/plans
//   GET /api/friends/mine    my friends, to ask along
import type { Express, Request } from "express";
import { and, asc, eq, gt, inArray, isNull, lt } from "drizzle-orm";
import { db } from "../db";
import { circlePlanIns, circlePlans, circles, groupMembers, groups, profiles, roomHangoutRsvps, roomHangouts } from "@shared/schema";
import type { FriendPerson } from "@shared/friends-feed";
import { PLAN_DAYS, type PlanItem, type PlansView } from "@shared/plans";
import { weekendTimes } from "@shared/tables";
import { getEventsFeed } from "../events-feed";
import { pastPlans, planJoin, planState, planViews, weekPlans } from "./board";
import { circlesMe } from "./circles";
import { friendPeople, friendsMember, friendsRoute, onFriends, viewer, type Viewer } from "./feed";
import { freeView } from "./free";
import { tablesMe } from "./tables";

const FACES = 4;
const DAY_MS = 86_400_000;

/** A slow or failing source leaves its own things out; the rest of the week still shows. */
const orNone = (name: string, p: Promise<PlanItem[]>): Promise<PlanItem[]> =>
  p.catch((e) => { console.error(`[plans] ${name} left out:`, e); return []; });

async function madePlans(v: Viewer, now: Date): Promise<PlanItem[]> {
  const rows = await weekPlans(v, now);
  return (await planViews(rows.map((r) => r.plan), v)).filter((p) => p.myStatus !== "declined").map((p) => ({
    key: `plan-${p.id}`, kind: "plan", id: p.id, title: p.title, startsAt: p.startsAt, place: p.place.name,
    from: p.isMine ? null : p.host.name, faces: [p.host, ...p.going].slice(0, FACES), going: p.taken + 1,
    left: Math.max(0, p.seats - p.taken), state: planState(p), join: planJoin(p),
    waiting: p.requests.filter((r) => r.status === "pending").length, href: `/friends/plan/${p.id}`,
  }));
}

/** People who said yes to each thing, friends first. */
async function whoIsIn(rows: { on: number; userId: string }[], v: Viewer) {
  const people = await friendPeople(rows.map((r) => r.userId));
  return (on: number) => {
    const ins = rows.filter((r) => r.on === on);
    return {
      going: ins.length, imIn: ins.some((r) => r.userId === v.id),
      faces: ins.filter((r) => !v.blocked.has(r.userId)).sort((a, b) => Number(v.friends.has(b.userId)) - Number(v.friends.has(a.userId)))
        .flatMap((r) => people.get(r.userId) ?? []).slice(0, FACES),
    };
  };
}
const myGroups = (v: Viewer) => db.select({ id: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, v.id));

async function fromCircles(v: Viewer, now: Date): Promise<PlanItem[]> {
  const rows = await db.select({ p: circlePlans, name: circles.name }).from(circlePlans)
    .innerJoin(circles, eq(circles.id, circlePlans.circleId))
    .where(and(inArray(circles.groupId, myGroups(v)), isNull(circlePlans.cancelledAt), gt(circlePlans.startsAt, now))).orderBy(asc(circlePlans.startsAt)).limit(50);
  if (!rows.length) return [];
  const ins = await whoIsIn(await db.select({ on: circlePlanIns.planId, userId: circlePlanIns.userId }).from(circlePlanIns).where(inArray(circlePlanIns.planId, rows.map((r) => r.p.id))), v);
  return rows.filter(({ p }) => !v.blocked.has(p.authorId)).map(({ p, name }) => {
    const { going, imIn, faces } = ins(p.id);
    return {
      key: `circle-${p.id}`, kind: "circle", id: p.id, title: p.title, startsAt: p.startsAt.toISOString(), place: p.place, from: name, faces, going,
      left: null, state: p.authorId === v.id && imIn ? "mine" : imIn ? "going" : null, join: imIn ? null : "in", waiting: 0, href: `/circles/${p.circleId}`,
    };
  });
}

async function fromRooms(v: Viewer, now: Date): Promise<PlanItem[]> {
  const rows = await db.select({ h: roomHangouts, name: groups.name }).from(roomHangouts)
    .innerJoin(groups, eq(groups.id, roomHangouts.groupId))
    .where(and(inArray(roomHangouts.groupId, myGroups(v)), eq(roomHangouts.status, "planned"), gt(roomHangouts.startsAt, now), lt(roomHangouts.startsAt, new Date(now.getTime() + 60 * DAY_MS))))
    .orderBy(asc(roomHangouts.startsAt)).limit(50);
  if (!rows.length) return [];
  const ins = await whoIsIn(await db.select({ on: roomHangoutRsvps.hangoutId, userId: roomHangoutRsvps.userId }).from(roomHangoutRsvps).where(inArray(roomHangoutRsvps.hangoutId, rows.map((r) => r.h.id))), v);
  return rows.filter(({ h }) => !v.blocked.has(h.hostId)).map(({ h, name }) => {
    const { going, imIn, faces } = ins(h.id);
    return {
      key: `hangout-${h.id}`, kind: "hangout", id: h.id, title: h.note || `Meet at ${h.place}`, startsAt: h.startsAt.toISOString(),
      place: [h.place, h.area].filter(Boolean).join(", "), from: name, faces, going, left: null,
      state: h.hostId === v.id && imIn ? "mine" : imIn ? "going" : null, join: imIn ? null : "in", waiting: 0, href: `/lounge/group/${h.groupId}`,
    };
  });
}

async function fromEvents(v: Viewer, now: Date): Promise<PlanItem[]> {
  const { events } = await getEventsFeed(v.id);
  return events.filter((e) => new Date(e.startsAt) > now && !v.blocked.has(e.hostUserId)).map((e) => ({
    key: `event-${e.id}`, kind: "event", id: e.id, title: e.title, startsAt: new Date(e.startsAt).toISOString(),
    place: e.venueName || e.suburb || e.city || null, from: null, faces: [], going: e.resonance.goingCount, left: null,
    state: e.hostUserId === v.id ? "mine" : e.myStatus === "going" ? "going" : null, join: null, waiting: 0, href: `/events/${e.id}`,
  }));
}

async function sundayTable(v: Viewer, now: Date): Promise<PlanItem[]> {
  const t = await tablesMe(v.id, now);
  const said = t.signup && t.signup.status !== "unseated" ? t.signup : null;
  const startsAt = t.table ? new Date(t.table.startsAt) : weekendTimes((said ?? t).weekend).startsAt;
  if (startsAt <= now) return [];
  return [{
    key: "table", kind: "table", id: 0, title: "The Sunday Table", startsAt: startsAt.toISOString(),
    place: t.table?.place?.name ?? null, from: said || t.table ? null : "Lunch with five new people", faces: [], going: 0, left: null,
    state: t.table ? "going" : said ? "asked" : null, join: null, waiting: 0, href: "/tables",
  }];
}

export async function plansPage(userId: string, now = new Date()): Promise<PlansView> {
  await friendsMember(userId);
  const v = await viewer(userId);
  const [lists, free, mine, past] = await Promise.all([
    Promise.all([
      madePlans(v, now), orNone("circles", fromCircles(v, now)), orNone("rooms", fromRooms(v, now)),
      orNone("events", fromEvents(v, now)), orNone("table", sundayTable(v, now)),
    ]),
    freeView(v, now.getTime()), circlesMe(userId), pastPlans(v, now),
  ]);
  const weekOut = new Date(now.getTime() + PLAN_DAYS * DAY_MS).toISOString();
  return {
    items: lists.flat().filter((i) => i.startsAt < weekOut || i.state === "mine" || i.state === "going").sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    free,
    circles: mine.circles.map((c) => ({ ...c, members: c.members.filter((m) => !v.blocked.has(m.userId)).sort((a, b) => Number(a.userId === userId) - Number(b.userId === userId)) })),
    circleInvites: mine.invites.length,
    past: past.map((p) => ({
      id: p.id, title: p.title, startsAt: p.startsAt, place: p.place, chatGroupId: p.chatGroupId,
      people: [p.host, ...p.going].filter((x) => x.userId !== userId && !v.blocked.has(x.userId)),
    })).filter((p) => p.people.length > 0),
  };
}

/** My friends who are still on Friends, by name. */
export async function friendsList(userId: string): Promise<FriendPerson[]> {
  await friendsMember(userId);
  const v = await viewer(userId);
  const ids = Array.from(v.friends).filter((id) => !v.blocked.has(id));
  const here = ids.length ? await db.select({ id: profiles.userId }).from(profiles).where(and(inArray(profiles.userId, ids), onFriends)) : [];
  return Array.from((await friendPeople(here.map((r) => r.id))).values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function registerFriendPlansRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.get("/api/friends/plans", friendsRoute(getUserId, async (_req, res, userId) => res.json(await plansPage(userId))));
  app.get("/api/friends/mine", friendsRoute(getUserId, async (_req, res, userId) => res.json(await friendsList(userId))));
}
