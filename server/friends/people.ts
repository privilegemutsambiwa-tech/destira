// The People page: rows of faces, each with the one reason they're there.
//   GET /api/friends/people?area=&upFor=
// Reasons are facts (the same answer, a friend in common, an area), never a
// score, and nothing here comes from looks, age or gender.
import type { Express, Request } from "express";
import { and, desc, eq, gte, inArray, isNull, notInArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db";
import { friendAnswers, friendPages, friendPasses, friendWaves, matches, profiles } from "@shared/schema";
import { dayBefore, harareDay } from "@shared/friend-questions";
import { UP_FOR, upForLabel, type PeopleRow, type PeopleView, type PersonCard } from "@shared/friends-feed";
import { areaOf, firstName, interestsOf, notForMe } from "./index";
import { friendIds, friendPeople, friendsMember, friendsRoute, onFriends } from "./feed";
import { waveNote } from "./waves";

const POOL = 400;
const ROW_MAX = 12;
const REST_MAX = 30;
const WEEK_MS = 7 * 86_400_000;

/** "Avondale, Harare" is both a neighbourhood and a city. */
const placesOf = (p: { locationName?: string | null; location?: string | null }) =>
  (p.locationName || p.location || "").split(",").map((x) => x.trim().toLowerCase()).filter((x) => x && x !== "zimbabwe");

/** Friends of my friends, and which friend. */
async function friendsOfFriends(friends: Set<string>, skip: Set<string>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!friends.size) return out;
  const mine = Array.from(friends);
  const [rows, named] = await Promise.all([
    db.select({ a: matches.user1Id, b: matches.user2Id }).from(matches).where(and(
      eq(matches.status, "matched"), eq(matches.kind, "friends"), or(inArray(matches.user1Id, mine), inArray(matches.user2Id, mine)),
    )),
    db.select({ id: profiles.userId, name: profiles.displayName }).from(profiles).where(and(inArray(profiles.userId, mine), onFriends)),
  ]);
  const names = new Map(named.map((n) => [n.id, firstName(n.name)]));
  for (const { a, b } of rows) {
    for (const [via, them] of [[a, b], [b, a]]) {
      if (names.has(via) && !skip.has(them) && !out.has(them)) out.set(them, names.get(via)!);
    }
  }
  return out;
}

/** People who picked what I picked this week, with the latest answer we share. */
async function sameThisWeek(userId: string): Promise<Map<string, string>> {
  let since = harareDay();
  for (let i = 0; i < 6; i++) since = dayBefore(since);
  const theirs = alias(friendAnswers, "theirs");
  const rows = await db.select({ id: theirs.userId, answer: theirs.answer }).from(friendAnswers)
    .innerJoin(theirs, and(eq(theirs.day, friendAnswers.day), eq(theirs.answer, friendAnswers.answer)))
    .where(and(eq(friendAnswers.userId, userId), gte(friendAnswers.day, since)))
    .orderBy(desc(friendAnswers.day), desc(theirs.createdAt)).limit(500);
  const out = new Map<string, string>();
  for (const r of rows) if (!out.has(r.id)) out.set(r.id, r.answer);
  return out;
}

export async function peoplePage(userId: string, filter: { area?: string; upFor?: string } = {}): Promise<PeopleView> {
  const me = await friendsMember(userId);
  const [skip, passes, waves, same, friends, [myPage]] = await Promise.all([
    notForMe(userId),
    db.select({ id: friendPasses.targetId }).from(friendPasses).where(eq(friendPasses.userId, userId)),
    db.select().from(friendWaves).where(and(eq(friendWaves.toId, userId), isNull(friendWaves.answeredAt))).orderBy(desc(friendWaves.createdAt)),
    sameThisWeek(userId),
    friendIds(userId),
    db.select().from(friendPages).where(eq(friendPages.userId, userId)),
  ]);
  for (const p of passes) skip.add(p.id);
  const wavedAtMe = new Map(waves.map((w) => [w.fromId, w]));
  const via = await friendsOfFriends(friends, skip);

  // The newest members, plus everyone with a particular reason to be here.
  const known = Array.from(new Set([...Array.from(wavedAtMe.keys()), ...Array.from(same.keys()), ...Array.from(via.keys())])).filter((id) => !skip.has(id));
  const cols = { userId: profiles.userId, location: profiles.location, locationName: profiles.locationName, createdAt: profiles.createdAt };
  const canShow = and(onFriends, eq(profiles.isPublic, true), notInArray(profiles.userId, Array.from(skip)));
  const [newest, special] = await Promise.all([
    db.select(cols).from(profiles).where(canShow).orderBy(desc(profiles.createdAt)).limit(POOL),
    known.length ? db.select(cols).from(profiles).where(and(canShow, inArray(profiles.userId, known))) : [],
  ]);
  const pool = Array.from(new Map([...special, ...newest].map((p) => [p.userId, p])).values())
    .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  const ids = pool.map((p) => p.userId);
  const [interests, pages] = await Promise.all([
    interestsOf([userId, ...ids]),
    ids.length ? db.select({ id: friendPages.userId, upFor: friendPages.upFor }).from(friendPages).where(inArray(friendPages.userId, ids)) : [],
  ]);
  const upForOf = new Map(pages.map((p) => [p.id, p.upFor]));

  const mine = new Set((interests.get(userId) ?? []).map((i) => i.toLowerCase()));
  const sharedInterests = (id: string) => (interests.get(id) ?? []).filter((i) => mine.has(i.toLowerCase()));
  const sharedUpFor = (id: string) => (upForOf.get(id) ?? []).filter((u) => myPage?.upFor.includes(u));
  const myPlaces = placesOf(me);
  const nearness = (p: (typeof pool)[number]) => {
    const theirs = placesOf(p);
    if (!myPlaces.length || !theirs.length) return 0;
    return theirs[0] === myPlaces[0] ? 2 : theirs.some((x) => myPlaces.includes(x)) ? 1 : 0;
  };
  const byId = new Map(pool.map((p) => [p.userId, p]));

  /** The strongest true thing to say about why this person. */
  const reason = (id: string): string | null => {
    if (same.has(id)) return `You both said “${same.get(id)}”`;
    if (via.has(id)) return `Friends with ${via.get(id)}`;
    const up = sharedUpFor(id)[0];
    if (up) return `Both up for ${upForLabel(up).toLowerCase()}`;
    const like = sharedInterests(id)[0];
    if (like) return `You both like ${like}`;
    const theirs = upForOf.get(id)?.[0];
    return theirs ? `Up for ${upForLabel(theirs).toLowerCase()}` : null;
  };

  const areaCount = new Map<string, number>();
  for (const p of pool) { const a = areaOf(p); if (a) areaCount.set(a, (areaCount.get(a) ?? 0) + 1); }

  // Everyone appears once, in the first row they belong to.
  const used = new Set<string>();
  const picked: { key: string; title: string; ids: string[] }[] = [];
  const row = (key: string, title: string, want: string[], max = ROW_MAX) => {
    const take = want.filter((id) => byId.has(id) && !used.has(id)).slice(0, max);
    take.forEach((id) => used.add(id));
    if (take.length) picked.push({ key, title, ids: take });
  };
  const area = filter.area?.trim().toLowerCase();
  const upFor = UP_FOR.find((u) => u.value === filter.upFor)?.value;

  if (area || upFor) {
    const hits = pool.filter((p) => (!area || areaOf(p)?.toLowerCase() === area) && (!upFor || upForOf.get(p.userId)?.includes(upFor)));
    row("results", hits.length === 1 ? "1 person" : `${Math.min(hits.length, 60)} people`, hits.map((p) => p.userId), 60);
  } else {
    row("waved", "Waved at you", Array.from(wavedAtMe.keys()), 30);
    row("same", "Said the same as you", Array.from(same.keys()));
    row("mutual", "Friends of friends", Array.from(via.keys()));
    row("near", "Near you", pool.filter((p) => nearness(p) > 0).sort((a, b) => nearness(b) - nearness(a)).map((p) => p.userId));
    const counts = new Map<string, number>();
    for (const id of ids) if (!used.has(id)) for (const i of sharedInterests(id)) counts.set(i.toLowerCase(), (counts.get(i.toLowerCase()) ?? 0) + 1);
    const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (top) {
      const label = (interests.get(userId) ?? []).find((i) => i.toLowerCase() === top) ?? top;
      row("interest", `Also into ${label}`, ids.filter((id) => sharedInterests(id).some((i) => i.toLowerCase() === top)));
    }
    row("new", "New here", pool.filter((p) => p.createdAt && Date.now() - p.createdAt.getTime() < WEEK_MS).map((p) => p.userId));
    row("rest", picked.length ? "More people" : "People here", ids, REST_MAX);
  }

  const people = await friendPeople(Array.from(used));
  const card = (id: string): PersonCard[] => {
    const p = people.get(id);
    const w = wavedAtMe.get(id);
    return p ? [{ ...p, relation: w ? "waved_at_you" : "none", reason: reason(id), wave: w ? waveNote(w) : null }] : [];
  };
  const rows: PeopleRow[] = picked.map((r) => ({ key: r.key, title: r.title, people: r.ids.flatMap(card) }));
  return {
    rows,
    areas: Array.from(areaCount.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12).map(([a]) => a),
    pageReady: !!(myPage && (myPage.line || myPage.prompts.length)),
  };
}

export function registerFriendPeopleRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  app.get("/api/friends/people", friendsRoute(getUserId, async (req, res, userId) =>
    res.json(await peoplePage(userId, { area: text(req.query.area), upFor: text(req.query.upFor) }))));
}
