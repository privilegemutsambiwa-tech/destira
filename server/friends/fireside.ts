// Fireside (shared/fireside.ts): save a seat, meet three people, talk for 45
// minutes, then privately say who you'd like to stay in touch with.
//   GET    /api/friends/fireside                     the next evening, and my group if I have one
//   PUT    /api/friends/fireside/seat                { mix }
//   DELETE /api/friends/fireside/seat
//   GET    /api/friends/fireside/:id?typing=1        my group: faces, words, picks
//   POST   /api/friends/fireside/:id/say             { body }
//   POST   /api/friends/fireside/:id/next            { kind: "prompt" | "game" }
//   PUT    /api/friends/fireside/:id/lines/:lineId   { choice }
//   PUT    /api/friends/fireside/:id/picks           { userId, on }
//   POST   /api/friends/fireside/:id/leave
// It stays closed until the console opens it (server/admin/fireside.ts);
// until then only the people listed there can see it or take a seat.
import type { Express, Request } from "express";
import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db } from "../db";
import {
  appSettings, blockedUsers, circles, firesideLines, firesidePicks, firesides, firesideSeats, matches, profiles, type Profile,
} from "@shared/schema";
import {
  DAY_MS, FIRESIDE_APART_DAYS, FIRESIDE_KEEP_DAYS, FIRESIDE_NAME, FIRESIDE_TEXT_MAX, LAST_CALL, NO_SHOWS, NO_SHOW_DAYS, PAUSE_DAYS, PROMPT_EVERY_MIN, PROMPT_GAP_S,
  fireState, firesideAsk, firesideTimes, seatNight, type FiresideMix, type FiresideView, type FireLine, type FireView,
} from "@shared/fireside";
import { ageFromDob } from "@shared/essentials";
import { harareDay } from "@shared/friend-questions";
import { cleanText, unsafeText, type TodayTile } from "@shared/friends-feed";
import { storage } from "../storage";
import { notify } from "../push";
import * as safety from "../safety";
import { heartbeat, hereNow } from "../room-live";
import { FriendsError, friendPeople, friendsMember, friendsRoute, onFriends } from "./feed";
import { areaOf, blockedIds, firstName, interestsOf } from "./index";
import { pairKey, seatFireside, type Sitter } from "./fireside-seating";

type Fire = typeof firesides.$inferSelect;

export async function ensureFiresideSchema(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS firesides (
    id serial PRIMARY KEY,
    night text NOT NULL,
    mix text NOT NULL,
    asked integer NOT NULL DEFAULT 0,
    asked_at timestamp,
    last_call_at timestamp,
    reminded_at timestamp,
    ended_at timestamp,
    reported boolean NOT NULL DEFAULT false
  )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS firesides_night_idx ON firesides (night)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS fireside_seats (
    id serial PRIMARY KEY,
    user_id varchar NOT NULL REFERENCES users(id),
    night text NOT NULL,
    mix text NOT NULL DEFAULT 'mixed',
    status text NOT NULL DEFAULT 'waiting',
    fire_id integer REFERENCES firesides(id),
    came_at timestamp,
    left_at timestamp,
    created_at timestamp NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS fireside_seats_user_night_idx ON fireside_seats (user_id, night)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS fireside_seats_night_idx ON fireside_seats (night, status)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS fireside_seats_fire_idx ON fireside_seats (fire_id)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS fireside_lines (
    id serial PRIMARY KEY,
    fire_id integer NOT NULL REFERENCES firesides(id) ON DELETE CASCADE,
    user_id varchar REFERENCES users(id),
    kind text NOT NULL DEFAULT 'text',
    body text NOT NULL,
    choices jsonb,
    votes jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamp NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS fireside_lines_fire_idx ON fireside_lines (fire_id, id)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS fireside_picks (
    fire_id integer NOT NULL REFERENCES firesides(id) ON DELETE CASCADE,
    from_id varchar NOT NULL REFERENCES users(id),
    to_id varchar NOT NULL REFERENCES users(id),
    created_at timestamp NOT NULL DEFAULT now(),
    PRIMARY KEY (fire_id, from_id, to_id)
  )`);
}

// ── open or closed ─────────────────────────────────────────────────────

const SETTINGS_KEY = "fireside";
export interface FiresideSettings { open: boolean; /** Members who can use it while it's closed. */ testers: string[] }

export async function firesideSettings(): Promise<FiresideSettings> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, SETTINGS_KEY));
  const v = (row?.value ?? {}) as Partial<FiresideSettings>;
  return { open: v.open === true, testers: Array.isArray(v.testers) ? v.testers.filter((t) => typeof t === "string") : [] };
}
export async function setFiresideSettings(patch: Partial<FiresideSettings>, by: string): Promise<FiresideSettings> {
  const value = { ...(await firesideSettings()), ...patch };
  await db.insert(appSettings).values({ key: SETTINGS_KEY, value, updatedBy: by, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: by, updatedAt: new Date() } });
  return value;
}
const lets = (s: FiresideSettings, userId: string) => s.open || s.testers.includes(userId);

// ── seats ──────────────────────────────────────────────────────────────

/** Seats saved and not used, lately: after the third, a week off. */
async function pausedUntil(userId: string, now: Date): Promise<Date | null> {
  const missed = await db.select({ night: firesideSeats.night }).from(firesideSeats).where(and(
    eq(firesideSeats.userId, userId), eq(firesideSeats.status, "seated"), isNull(firesideSeats.cameAt),
    gte(firesideSeats.night, harareDay(new Date(now.getTime() - NO_SHOW_DAYS * DAY_MS))),
  )).orderBy(desc(firesideSeats.night));
  const over = missed.map((m) => firesideTimes(m.night).endsAt).filter((end) => end <= now);
  if (over.length < NO_SHOWS) return null;
  const until = new Date(over[0].getTime() + PAUSE_DAYS * DAY_MS);
  return until > now ? until : null;
}

async function countSeats(night: string): Promise<number> {
  const [{ n }] = await db.select({ n: count() }).from(firesideSeats).where(eq(firesideSeats.night, night));
  return Number(n);
}

export async function firesideView(userId: string, now = new Date()): Promise<FiresideView> {
  const me = await friendsMember(userId);
  const today = harareDay(now);
  const mySeats = await db.select().from(firesideSeats).where(and(
    eq(firesideSeats.userId, userId), gte(firesideSeats.night, harareDay(new Date(now.getTime() - 2 * DAY_MS))),
  )).orderBy(desc(firesideSeats.night));
  const seated = mySeats.find((s) => s.fireId && !s.leftAt && fireState(s.night, now) !== "gone");
  // Anyone already at a table finishes, even if it closes meanwhile.
  if (!seated && !lets(await firesideSettings(), userId)) throw new FriendsError(404, `${FIRESIDE_NAME} isn't open yet.`);

  const night = seatNight(now);
  const t = firesideTimes(night);
  const tonight = mySeats.find((s) => s.night === today && night !== today);
  const [seats, paused, tonightSeats, size] = await Promise.all([
    countSeats(night), pausedUntil(userId, now), tonight ? countSeats(today) : 0,
    seated ? db.select({ n: count() }).from(firesideSeats).where(eq(firesideSeats.fireId, seated.fireId!)).then(([r]) => Number(r.n)) : 0,
  ]);
  const st = seated && firesideTimes(seated.night);
  return {
    night, tonight: night === today, startsAt: t.startsAt.toISOString(), closesAt: t.closesAt.toISOString(), seats,
    mine: (mySeats.find((s) => s.night === night)?.mix as FiresideMix) ?? null,
    womenOnly: me.gender === "woman",
    pausedUntil: paused?.toISOString() ?? null,
    forming: tonight?.status === "waiting" && now < firesideTimes(today).lateAt,
    short: tonight && (tonight.status === "unseated" || (tonight.status === "waiting" && now >= firesideTimes(today).lateAt)) ? { seats: tonightSeats } : null,
    fire: seated && st ? { id: seated.fireId!, state: fireState(seated.night, now) as "ready", startsAt: st.startsAt.toISOString(), endsAt: st.endsAt.toISOString(), size } : null,
  };
}

export async function saveSeat(userId: string, mix: unknown, now = new Date()): Promise<void> {
  const me = await friendsMember(userId);
  if (!lets(await firesideSettings(), userId)) throw new FriendsError(404, `${FIRESIDE_NAME} isn't open yet.`);
  if (me.moderationStatus !== "active") throw new FriendsError(403, "Your account can't join right now.");
  if (mix !== "mixed" && mix !== "women") throw new FriendsError(400, "Pick who you'd like to sit with.");
  if (mix === "women" && me.gender !== "woman") throw new FriendsError(400, "Women-only groups are for women.");
  if (await pausedUntil(userId, now)) throw new FriendsError(403, "Your seat is paused for a week, because you missed three evenings.");
  await db.insert(firesideSeats).values({ userId, night: seatNight(now), mix })
    .onConflictDoUpdate({ target: [firesideSeats.userId, firesideSeats.night], set: { mix }, setWhere: eq(firesideSeats.status, "waiting") });
}

/** Any time before the groups are made. */
export async function giveUpSeat(userId: string, now = new Date()): Promise<void> {
  await db.delete(firesideSeats).where(and(
    eq(firesideSeats.userId, userId), eq(firesideSeats.status, "waiting"), gte(firesideSeats.night, harareDay(now)),
  ));
}

// ── making the groups ──────────────────────────────────────────────────

const cityOf = (p: { location: string | null }) => p.location?.split(",").map((x) => x.trim()).filter(Boolean).slice(1).pop() ?? null;

/** Seats everyone waiting for this evening. Safe to run twice: it only touches people still waiting. */
export async function makeGroups(night: string, now = new Date()): Promise<{ groups: number; seated: number; left: number }> {
  const settings = await firesideSettings();
  const late = now >= firesideTimes(night).lateAt;
  // Read first: inside the transaction only its own connection may be used.
  const early = await db.select({ id: firesideSeats.userId }).from(firesideSeats).where(and(eq(firesideSeats.night, night), eq(firesideSeats.status, "waiting")));
  if (!early.length) return { groups: 0, seated: 0, left: 0 };
  const interests = await interestsOf(early.map((e) => e.id));
  const out = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"fireside:" + night}))`);
    const waiting = await tx.select().from(firesideSeats).where(and(eq(firesideSeats.night, night), eq(firesideSeats.status, "waiting")));
    if (!waiting.length) return { groups: 0, seated: 0, left: [] as string[] };
    const ids = waiting.map((w) => w.userId);
    const since = harareDay(new Date(now.getTime() - FIRESIDE_APART_DAYS * DAY_MS));
    const [people, blocks, connected, before] = await Promise.all([
      tx.select().from(profiles).where(and(inArray(profiles.userId, ids), onFriends)),
      tx.select({ a: blockedUsers.blockerId, b: blockedUsers.blockedId }).from(blockedUsers).where(and(inArray(blockedUsers.blockerId, ids), inArray(blockedUsers.blockedId, ids))),
      tx.select({ a: matches.user1Id, b: matches.user2Id }).from(matches).where(and(eq(matches.status, "matched"), inArray(matches.user1Id, ids), inArray(matches.user2Id, ids))),
      tx.select({ fireId: firesideSeats.fireId, userId: firesideSeats.userId }).from(firesideSeats)
        .where(and(inArray(firesideSeats.userId, ids), isNotNull(firesideSeats.fireId), isNotNull(firesideSeats.cameAt), gte(firesideSeats.night, since))),
    ]);
    const apart = new Set(blocks.map((b) => pairKey(b.a, b.b)));
    for (const x of before) for (const y of before) if (x.fireId === y.fireId && x.userId < y.userId) apart.add(pairKey(x.userId, y.userId));
    const known = new Set(connected.map((m) => pairKey(m.a, m.b)));
    const sitters = new Map<string, Sitter>(people.filter((p) => lets(settings, p.userId)).map((p: Profile) => [p.userId, {
      userId: p.userId, age: (p.dateOfBirth ? ageFromDob(p.dateOfBirth) : null) ?? p.age ?? null, area: areaOf(p), city: cityOf(p), interests: interests.get(p.userId) ?? [],
    }]));
    const seated = new Set<string>();
    let groups = 0;
    for (const mix of late ? [] : (["women", "mixed"] as const)) {
      const pool = waiting.filter((w) => w.mix === mix).flatMap((w) => sitters.get(w.userId) ?? []);
      for (const g of seatFireside(pool, apart, known).groups) {
        const [fire] = await tx.insert(firesides).values({ night, mix }).returning({ id: firesides.id });
        const who = g.map((m) => m.userId);
        await tx.update(firesideSeats).set({ status: "seated", fireId: fire.id }).where(and(eq(firesideSeats.night, night), inArray(firesideSeats.userId, who)));
        who.forEach((id) => seated.add(id));
        groups++;
      }
    }
    const left = ids.filter((id) => !seated.has(id));
    if (left.length) await tx.update(firesideSeats).set({ status: "unseated" }).where(and(eq(firesideSeats.night, night), inArray(firesideSeats.userId, left)));
    return { groups, seated: seated.size, left };
  });
  for (const id of out.left) {
    notify(id, "fireside", {
      type: "fireside", title: `No ${FIRESIDE_NAME} group for you tonight`, body: "Not enough people this time. Save a seat for tomorrow, or see who's in the Lounge.",
      url: "/friends/fireside", tag: "fireside",
    }, { dedupeKey: `fireside-none-${night}` }).catch(() => {});
  }
  return { ...out, left: out.left.length };
}

// ── the evening ────────────────────────────────────────────────────────

/** My group, for as long as it's mine to see. */
async function myFire(fireId: number, userId: string, now: Date) {
  const rows = Number.isInteger(fireId) ? await db.select({ fire: firesides, seat: firesideSeats }).from(firesideSeats)
    .innerJoin(firesides, eq(firesides.id, firesideSeats.fireId)).where(eq(firesideSeats.fireId, fireId)) : [];
  const mine = rows.find((r) => r.seat.userId === userId);
  const state = mine && fireState(mine.fire.night, now);
  if (!mine || mine.seat.leftAt || !state || state === "gone") throw new FriendsError(404, "That evening is over.");
  return { fire: mine.fire, seat: mine.seat, seats: rows.map((r) => r.seat), state };
}
async function myLiveFire(fireId: number, userId: string, now: Date) {
  const f = await myFire(fireId, userId, now);
  if (f.state !== "live") throw new FriendsError(409, f.state === "ready" ? "It hasn't started yet." : "Time's up. The chat has closed.");
  return f;
}

/** Puts one question in the chat. Two people asking at once still get one. */
async function ask(fire: Fire, kind: "prompt" | "game" | undefined, now: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [won] = await tx.update(firesides).set({ asked: fire.asked + 1, askedAt: now })
      .where(and(eq(firesides.id, fire.id), eq(firesides.asked, fire.asked))).returning({ id: firesides.id });
    if (!won) return false;
    await tx.insert(firesideLines).values({ fireId: fire.id, ...firesideAsk(fire.night, fire.id, fire.asked, kind), createdAt: now });
    return true;
  });
}

/** The opening question, one every ten minutes, and a last one. Runs as people look, so it never talks to an empty room. */
async function keepGoing(fire: Fire, now: Date): Promise<void> {
  const t = firesideTimes(fire.night);
  if (now >= t.lastCallAt) {
    const [first] = await db.update(firesides).set({ lastCallAt: now, askedAt: now }).where(and(eq(firesides.id, fire.id), isNull(firesides.lastCallAt))).returning({ id: firesides.id });
    if (first) await db.insert(firesideLines).values({ fireId: fire.id, kind: "prompt", body: LAST_CALL, createdAt: now });
  } else if (!fire.askedAt || now.getTime() - fire.askedAt.getTime() >= PROMPT_EVERY_MIN * 60_000) {
    await ask(fire, undefined, now);
  }
}

/** This group's place in the "who's here" memory rooms use; ids below zero are never a room. */
const roomKey = (fireId: number) => -fireId;

export async function fireView(fireId: number, userId: string, typing: boolean | undefined, now = new Date()): Promise<FireView> {
  await friendsMember(userId);
  const { fire, seat, seats, state } = await myFire(fireId, userId, now);
  const t = firesideTimes(fire.night);
  const base = { id: fire.id, state, startsAt: t.startsAt.toISOString(), endsAt: t.endsAt.toISOString(), goneAt: t.goneAt.toISOString() };
  // Faces open with the chat, not before.
  if (state === "ready") return { ...base, people: [], typing: [], lines: [], picks: [], friends: [], canCircle: false };
  if (state === "live") {
    if (!seat.cameAt) await db.update(firesideSeats).set({ cameAt: now }).where(and(eq(firesideSeats.id, seat.id), isNull(firesideSeats.cameAt)));
    await keepGoing(fire, now);
  }
  const blocked = await blockedIds(userId);
  const others = seats.filter((s) => s.userId !== userId && !blocked.has(s.userId));
  const ids = others.map((s) => s.userId);
  const [people, me, lines, picks, connected] = await Promise.all([
    friendPeople(ids),
    storage.getProfile(userId),
    db.select().from(firesideLines).where(eq(firesideLines.fireId, fire.id)).orderBy(asc(firesideLines.id)),
    db.select({ id: firesidePicks.toId }).from(firesidePicks).where(and(eq(firesidePicks.fireId, fire.id), eq(firesidePicks.fromId, userId))),
    ids.length ? db.select({ id: matches.id, a: matches.user1Id, b: matches.user2Id }).from(matches).where(and(eq(matches.status, "matched"), eq(matches.kind, "friends"), or(
      and(eq(matches.user1Id, userId), inArray(matches.user2Id, ids)), and(eq(matches.user2Id, userId), inArray(matches.user1Id, ids)),
    ))) : [],
  ]);
  const came = others.filter((s) => s.cameAt);
  const all = state === "picks" && !!seat.cameAt && came.length > 1 && came.every((s) => connected.some((m) => m.a === s.userId || m.b === s.userId));
  const [circle] = all ? await db.select({ id: circles.id }).from(circles).where(and(eq(circles.source, "fireside"), eq(circles.sourceId, fire.id))) : [];
  const beat = state === "live" ? heartbeat(roomKey(fire.id), userId, firstName(me?.displayName), typing, now.getTime()) : null;
  const here = new Set(hereNow(roomKey(fire.id), now.getTime()));
  const shownNames = new Set(Array.from(people.values()).map((p) => p.name));
  return {
    ...base,
    people: others.flatMap((s) => {
      const p = people.get(s.userId);
      return p ? [{ ...p, came: !!s.cameAt, here: state === "live" && here.has(s.userId), left: !!s.leftAt }] : [];
    }),
    typing: (beat?.typing ?? []).filter((n) => shownNames.has(n)),
    lines: lines.filter((l) => !l.userId || !blocked.has(l.userId)).map((l): FireLine => {
      const mine = l.votes[userId] ?? null;
      const votes = Object.entries(l.votes).filter(([id]) => !blocked.has(id)).map(([id, choice]) => ({ userId: id, choice }));
      return { id: l.id, at: l.createdAt.toISOString(), kind: l.kind as FireLine["kind"], from: l.userId, body: l.body, choices: l.choices, mine, votes: mine === null ? null : votes, voted: votes.length };
    }),
    picks: picks.map((p) => p.id).filter((id) => !blocked.has(id)),
    friends: connected.map((m) => ({ userId: m.a === userId ? m.b : m.a, matchId: m.id })),
    canCircle: all && !circle,
  };
}

export async function say(fireId: number, userId: string, body: unknown, now = new Date()): Promise<void> {
  const { fire } = await myLiveFire(fireId, userId, now);
  const text = cleanText(body, FIRESIDE_TEXT_MAX + 1);
  if (!text) throw new FriendsError(400, "Write something first.");
  if (text.length > FIRESIDE_TEXT_MAX) throw new FriendsError(400, `Keep it under ${FIRESIDE_TEXT_MAX} characters.`);
  const unsafe = unsafeText(text);
  if (unsafe) {
    safety.scanText({ senderId: userId, text, source: "friends" }).catch(() => {});
    throw new FriendsError(400, unsafe === "money" ? "Asking for money isn't allowed on Destira." : "Keep numbers for later. If you pick each other at the end, your own chat opens.");
  }
  const [line] = await db.insert(firesideLines).values({ fireId: fire.id, userId, body: text, createdAt: now }).returning({ id: firesideLines.id });
  safety.scanText({ senderId: userId, text, source: "friends", refId: `fireside:${line.id}` }).catch(() => {});
}

export async function nextAsk(fireId: number, userId: string, kind: unknown, now = new Date()): Promise<void> {
  const { fire } = await myLiveFire(fireId, userId, now);
  if (kind !== "prompt" && kind !== "game") throw new FriendsError(400, "Pick a question or a quick pick.");
  if (fire.askedAt && now.getTime() - fire.askedAt.getTime() < PROMPT_GAP_S * 1000) throw new FriendsError(429, "That one only just landed. Give it a minute.");
  await ask(fire, kind, now);
}

export async function vote(fireId: number, userId: string, lineId: number, choice: unknown, now = new Date()): Promise<void> {
  const { fire } = await myLiveFire(fireId, userId, now);
  const [line] = Number.isInteger(lineId) ? await db.select().from(firesideLines).where(and(eq(firesideLines.id, lineId), eq(firesideLines.fireId, fire.id))) : [];
  if (!line?.choices || !Number.isInteger(choice) || !line.choices[choice as number]) throw new FriendsError(400, "Pick one of the answers.");
  // Merged in the database, so four people tapping at once all count.
  await db.update(firesideLines).set({ votes: sql`${firesideLines.votes} || ${JSON.stringify({ [userId]: choice })}::jsonb` }).where(eq(firesideLines.id, line.id));
}

export async function leaveFire(fireId: number, userId: string, now = new Date()): Promise<void> {
  const { seat } = await myFire(fireId, userId, now);
  await db.update(firesideSeats).set({ leftAt: now }).where(eq(firesideSeats.id, seat.id));
}

/** A private pick. If they've picked you too, you're friends and your chat opens; otherwise nobody is told anything. */
export async function pickPerson(fireId: number, userId: string, toId: string, on: boolean, now = new Date()): Promise<{ matchId: number | null }> {
  const { fire, seat, seats, state } = await myFire(fireId, userId, now);
  if (state !== "picks") throw new FriendsError(409, "You can pick once the time is up.");
  const them = seats.find((s) => s.userId === toId);
  // Both of them were really there.
  if (!them?.cameAt || !seat.cameAt || toId === userId || (await blockedIds(userId)).has(toId)) throw new FriendsError(404, "They aren't in this group.");
  const made = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${[userId, toId].sort().join(":")}))`);
    const pair = or(and(eq(matches.user1Id, userId), eq(matches.user2Id, toId)), and(eq(matches.user1Id, toId), eq(matches.user2Id, userId)));
    const existing = await tx.select({ id: matches.id, status: matches.status, kind: matches.kind }).from(matches).where(pair);
    const friends = existing.find((m) => m.status === "matched");
    if (!on) {
      // Too late to take back once you're friends.
      if (!friends) await tx.delete(firesidePicks).where(and(eq(firesidePicks.fireId, fire.id), eq(firesidePicks.fromId, userId), eq(firesidePicks.toId, toId)));
      return null;
    }
    await tx.insert(firesidePicks).values({ fireId: fire.id, fromId: userId, toId }).onConflictDoNothing();
    const [back] = await tx.select().from(firesidePicks).where(and(eq(firesidePicks.fireId, fire.id), eq(firesidePicks.fromId, toId), eq(firesidePicks.toId, userId)));
    if (!back) return null;
    if (friends) return { id: friends.id, fresh: false };
    const both = { status: "matched", kind: "friends", originNote: `You met at ${FIRESIDE_NAME}` };
    const [m] = existing[0]
      ? await tx.update(matches).set(both).where(eq(matches.id, existing[0].id)).returning({ id: matches.id })
      : await tx.insert(matches).values({ user1Id: toId, user2Id: userId, ...both }).returning({ id: matches.id });
    return { id: m.id, fresh: true };
  });
  if (made?.fresh) {
    const people = await friendPeople([userId, toId]);
    for (const [to, other] of [[userId, toId], [toId, userId]]) {
      notify(to, "matches", {
        type: "friend", title: `You and ${people.get(other)?.name ?? "someone"} picked each other`, body: `From ${FIRESIDE_NAME}. Your chat is open.`, url: `/chat/${made.id}`, tag: `friends-${made.id}`,
      }).catch(() => {});
    }
  }
  return { matchId: made?.id ?? null };
}

/** The first tile on Home: whatever is true about tonight. */
export async function firesideTile(userId: string, now = new Date()): Promise<TodayTile[]> {
  const v = await firesideView(userId, now).catch((e) => { if (e instanceof FriendsError) return null; throw e; });
  if (!v) return [];
  const tile = (title: string, note: string): TodayTile[] => [{ key: "fireside", kind: "fireside", title, startsAt: null, people: null, note, href: "/friends/fireside" }];
  const at = new Date(v.startsAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Harare" });
  if (v.fire?.state === "live") return tile(`${FIRESIDE_NAME} is on now`, "Your group is waiting");
  if (v.fire?.state === "ready" || v.forming) return tile(`${FIRESIDE_NAME} starts soon`, "You have a seat");
  if (v.fire) {
    const [picked] = await db.select({ id: firesidePicks.toId }).from(firesidePicks).where(and(eq(firesidePicks.fireId, v.fire.id), eq(firesidePicks.fromId, userId))).limit(1);
    const [came] = await db.select({ at: firesideSeats.cameAt }).from(firesideSeats).where(and(eq(firesideSeats.fireId, v.fire.id), eq(firesideSeats.userId, userId)));
    if (came?.at && !picked) return tile("Stay in touch?", `Your ${FIRESIDE_NAME} group`);
  }
  if (!v.tonight || v.pausedUntil) return [];
  const others = v.seats - (v.mine ? 1 : 0);
  if (v.mine) return tile(`${FIRESIDE_NAME} tonight, ${at}`, others ? `You and ${others} ${others === 1 ? "other" : "others"}` : "You have a seat");
  return tile(`${FIRESIDE_NAME} tonight, ${at}`, others ? `${others} ${others === 1 ? "person has" : "people have"} a seat` : "Save your seat");
}

// ── the clock ──────────────────────────────────────────────────────────

export async function runFireside(now = new Date()): Promise<void> {
  const today = harareDay(now);
  const t = firesideTimes(today);
  if (now >= t.formsAt) await makeGroups(today, now);
  if (now >= t.remindsAt && now < t.lateAt) {
    const due = await db.update(firesides).set({ remindedAt: now }).where(and(eq(firesides.night, today), isNull(firesides.remindedAt))).returning({ id: firesides.id });
    const seats = due.length ? await db.select().from(firesideSeats).where(inArray(firesideSeats.fireId, due.map((f) => f.id))) : [];
    for (const s of seats) {
      notify(s.userId, "fireside", {
        type: "fireside", title: now < t.startsAt ? `${FIRESIDE_NAME} starts in five minutes` : `${FIRESIDE_NAME} is on now`, body: `Your group of ${seats.filter((x) => x.fireId === s.fireId).length} is ready.`,
        url: "/friends/fireside", tag: "fireside",
      }, { dedupeKey: `fireside-${today}` }).catch(() => {});
    }
  }
  // Over: one line in the bell for those who came. The app itself asks them on the spot.
  const over = await db.select().from(firesides).where(and(isNull(firesides.endedAt), or(lt(firesides.night, today), now >= t.endsAt ? eq(firesides.night, today) : undefined)));
  for (const f of over) {
    const [mine] = await db.update(firesides).set({ endedAt: now }).where(and(eq(firesides.id, f.id), isNull(firesides.endedAt))).returning({ id: firesides.id });
    if (!mine || fireState(f.night, now) === "gone") continue;
    const came = await db.select({ userId: firesideSeats.userId }).from(firesideSeats).where(and(eq(firesideSeats.fireId, f.id), isNotNull(firesideSeats.cameAt), isNull(firesideSeats.leftAt)));
    if (came.length < 2) continue;
    for (const c of came) await storage.createNotification(c.userId, "fireside", "Who would you stay in touch with?", "Pick privately. If they pick you too, your chat opens.", "/friends/fireside");
  }
  // The words go after a week, unless someone reported something.
  const old = harareDay(new Date(now.getTime() - FIRESIDE_KEEP_DAYS * DAY_MS));
  await db.delete(firesideLines).where(inArray(firesideLines.fireId,
    db.select({ id: firesides.id }).from(firesides).where(and(lt(firesides.night, old), eq(firesides.reported, false)))));
}

let timer: NodeJS.Timeout | null = null;
export function startFireside(): void {
  if (timer) return;
  timer = setInterval(() => runFireside().catch((e) => console.error("[fireside] run failed:", e)), 30_000);
}

/** How evenings have gone, newest first, for the console. */
export async function firesideNights(days = 14, now = new Date()) {
  const from = harareDay(new Date(now.getTime() - days * DAY_MS));
  const [seats, fires, picks] = await Promise.all([
    db.select().from(firesideSeats).where(gte(firesideSeats.night, from)),
    db.select().from(firesides).where(gte(firesides.night, from)),
    db.select({ night: firesides.night, fireId: firesidePicks.fireId, from: firesidePicks.fromId, to: firesidePicks.toId }).from(firesidePicks)
      .innerJoin(firesides, eq(firesides.id, firesidePicks.fireId)).where(gte(firesides.night, from)),
  ]);
  const picked = new Set(picks.map((p) => `${p.fireId}|${p.from}|${p.to}`));
  const nights = Array.from(new Set(seats.map((s) => s.night))).sort().reverse().map((night) => {
    const those = seats.filter((s) => s.night === night);
    return {
      night, seats: those.length, groups: fires.filter((f) => f.night === night).length, came: those.filter((s) => s.cameAt).length,
      friendships: picks.filter((p) => p.night === night && p.from < p.to && picked.has(`${p.fireId}|${p.to}|${p.from}`)).length,
    };
  });
  const times = new Map<string, number>();
  for (const s of seats) if (s.cameAt) times.set(s.userId, (times.get(s.userId) ?? 0) + 1);
  return { nights, people: times.size, cameBack: Array.from(times.values()).filter((n) => n > 1).length };
}

// ── routes ─────────────────────────────────────────────────────────────

export function registerFiresideRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  ensureFiresideSchema().then(startFireside).catch((e) => console.error("[fireside] schema check failed:", e));

  app.get("/api/friends/fireside", friendsRoute(getUserId, async (_req, res, userId) => res.json(await firesideView(userId))));
  app.put("/api/friends/fireside/seat", friendsRoute(getUserId, async (req, res, userId) => {
    if (await safety.blockIfHeld(res, userId)) return;
    await saveSeat(userId, req.body?.mix ?? "mixed");
    res.json(await firesideView(userId));
  }));
  app.delete("/api/friends/fireside/seat", friendsRoute(getUserId, async (_req, res, userId) => {
    await giveUpSeat(userId);
    res.json(await firesideView(userId));
  }));
  app.get("/api/friends/fireside/:id", friendsRoute(getUserId, async (req, res, userId) => {
    res.set("Cache-Control", "no-store");
    res.json(await fireView(Number(req.params.id), userId, req.query.typing === "1" ? true : undefined));
  }));
  // Everything said answers with the chat as it now is.
  const then = (fn: (id: number, userId: string, req: Request) => Promise<unknown>) => friendsRoute(getUserId, async (req, res, userId) => {
    if (await safety.blockIfHeld(res, userId)) return;
    const id = Number(req.params.id);
    await fn(id, userId, req);
    res.json(await fireView(id, userId, false));
  });
  app.post("/api/friends/fireside/:id/say", then((id, me, req) => say(id, me, req.body?.body)));
  app.post("/api/friends/fireside/:id/next", then((id, me, req) => nextAsk(id, me, req.body?.kind)));
  app.put("/api/friends/fireside/:id/lines/:lineId", then((id, me, req) => vote(id, me, Number(req.params.lineId), req.body?.choice)));
  app.put("/api/friends/fireside/:id/picks", then((id, me, req) => pickPerson(id, me, String(req.body?.userId ?? ""), req.body?.on === true)));
  app.post("/api/friends/fireside/:id/leave", friendsRoute(getUserId, async (req, res, userId) => {
    await leaveFire(Number(req.params.id), userId);
    res.json({ ok: true });
  }));
}
