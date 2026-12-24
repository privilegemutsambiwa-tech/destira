// Fireside against a real database: who gets a seat, who sees what, and what
// stays private (server/friends/fireside.ts).
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "../../server/db";
import { blockedUsers, firesideLines, firesideSeats, firesides, matches, pushLog, twinNotifications } from "@shared/schema";
import { LAST_CALL } from "@shared/fireside";
import {
  ensureFiresideSchema, firesideNights, firesideTile, firesideView, fireView, giveUpSeat, leaveFire, makeGroups, nextAsk, pickPerson, runFireside, saveSeat, say, setFiresideSettings, vote,
} from "../../server/friends/fireside";
import { firesideWords, keepForReport, removeFiresideWords } from "../../server/friends/fireside-reports";
import { createCircle } from "../../server/friends/circles";
import { storage } from "../../server/storage";
import { addMember } from "./fixtures";

const member = (id: string, fields = {}) => addMember(id, {
  displayName: id, lookingFor: "friends", isPublic: true, onboardingCompleted: true, moderationStatus: "active", location: "Avondale, Harare", dateOfBirth: "1996-01-01", gender: "woman", ...fields,
});
const members = (...ids: string[]) => Promise.all(ids.map((id) => member(id)));
const why = (p: Promise<unknown>) => p.then(() => null, (e) => e.status as number);
// Each test has an evening of its own, far enough apart not to touch.
let day = 0;
let night: string;
const at = (hm: string, plus = 0) => new Date(Date.parse(`${night}T${hm}:00+02:00`) + plus * 86_400_000);
beforeEach(() => { night = new Date(Date.UTC(2027, 0, 1) + 60 * 86_400_000 * day++).toISOString().slice(0, 10); });
const seats = (...ids: string[]) => Promise.all(ids.map((id) => saveSeat(id, "mixed", at("12:00"))));
/** Seats these people and gives back their group. */
async function gather(...ids: string[]): Promise<number> {
  await seats(...ids);
  await makeGroups(night, at("19:50"));
  const [s] = await db.select().from(firesideSeats).where(and(eq(firesideSeats.night, night), eq(firesideSeats.userId, ids[0])));
  return s.fireId!;
}
const arrive = async (id: number, ...who: string[]) => { for (const u of who) await fireView(id, u, undefined, at("20:01")); };

beforeAll(async () => {
  await ensureFiresideSchema();
  await setFiresideSettings({ open: true, testers: [] }, "test");
});

describe("open or closed", () => {
  it("doesn't exist for anyone but testers until it's opened", async () => {
    await members("o1", "o2");
    await setFiresideSettings({ open: false, testers: ["o1"] }, "test");
    try {
      expect(await why(firesideView("o2", at("12:00")))).toBe(404);
      expect(await why(saveSeat("o2", "mixed", at("12:00")))).toBe(404);
      expect(await firesideTile("o2", at("12:00"))).toEqual([]);
      expect((await firesideView("o1", at("12:00"))).seats).toBe(0);
    } finally {
      await setFiresideSettings({ open: true, testers: [] }, "test");
    }
  });
  it("is for the Friends side", async () => {
    await member("o3", { lookingFor: "love" });
    expect(await why(firesideView("o3", at("12:00")))).toBe(403);
  });
});

describe("seats", () => {
  it("counts them truly, and lets one go again until 19:45", async () => {
    await members("s1", "s2");
    await seats("s1", "s2");
    await seats("s1");
    expect(await firesideView("s1", at("12:00"))).toMatchObject({ seats: 2, mine: "mixed", tonight: true });
    await giveUpSeat("s1", at("12:01"));
    expect(await firesideView("s1", at("12:02"))).toMatchObject({ seats: 1, mine: null });
  });
  it("keeps women-only groups to women", async () => {
    await members("w1", "w2", "w3", "w4");
    await member("w5", { gender: "man" });
    expect(await why(saveSeat("w5", "women", at("12:00")))).toBe(400);
    for (const w of ["w1", "w2", "w3"]) await saveSeat(w, "women", at("12:00"));
    await seats("w4", "w5");
    expect(await makeGroups(night, at("19:50"))).toEqual({ groups: 1, seated: 3, left: 2 });
    expect((await firesideView("w4", at("19:51"))).short).toEqual({ seats: 5 });
  });
  it("pauses after three evenings missed, for a week", async () => {
    await members("p1", "p2", "p3", "p4");
    const first = night;
    for (const d of [0, 1, 2]) {
      const n = new Date(Date.parse(`${first}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
      const [f] = await db.insert(firesides).values({ night: n, mix: "mixed" }).returning();
      await db.insert(firesideSeats).values([{ userId: "p1", night: n, status: "seated", fireId: f.id }, { userId: "p2", night: n, status: "seated", fireId: f.id, cameAt: new Date() }]);
    }
    expect(await why(saveSeat("p1", "mixed", at("21:00", 2)))).toBe(403);
    expect(await why(saveSeat("p2", "mixed", at("21:00", 2)))).toBe(null);
    expect((await firesideView("p1", at("21:00", 2))).pausedUntil).toBe(at("20:45", 9).toISOString());
    expect(await why(saveSeat("p1", "mixed", at("21:00", 9)))).toBe(null);
  });
});

describe("the groups", () => {
  it("never seats people across a block, or who sat together lately", async () => {
    await members("g1", "g2", "g3", "g4", "g5", "g6");
    await db.insert(blockedUsers).values({ blockerId: "g1", blockedId: "g2" });
    await gather("g1", "g2", "g3", "g4", "g5", "g6");
    const rows = await db.select().from(firesideSeats).where(eq(firesideSeats.night, night));
    const of = (u: string) => rows.find((r) => r.userId === u)!.fireId;
    expect(of("g1")).not.toBe(of("g2"));
    // They all came, so nobody who shared a group can share the next night's.
    await db.update(firesideSeats).set({ cameAt: at("20:00") }).where(eq(firesideSeats.night, night));
    const next = new Date(Date.parse(`${night}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    for (const u of ["g1", "g2", "g3", "g4", "g5", "g6"]) await saveSeat(u, "mixed", at("12:00", 1));
    expect(await makeGroups(next, at("19:50", 1))).toMatchObject({ groups: 0, left: 6 });
  });
  it("makes them once, however often it runs, and says so to whoever is left", async () => {
    await members("h1", "h2", "h3", "h4");
    await db.insert(blockedUsers).values([{ blockerId: "h1", blockedId: "h4" }]);
    await seats("h1", "h2", "h3", "h4");
    expect((await makeGroups(night, at("19:50"))).seated).toBe(3);
    expect(await makeGroups(night, at("19:51"))).toEqual({ groups: 0, seated: 0, left: 0 });
  });
  it("lets everyone go if it couldn't run in time", async () => {
    await members("l1", "l2", "l3");
    await seats("l1", "l2", "l3");
    expect((await firesideView("l1", at("19:55"))).forming).toBe(true);
    expect(await makeGroups(night, at("20:30"))).toMatchObject({ groups: 0, left: 3 });
  });
});

describe("the chat", () => {
  it("shows no faces before it starts, and nobody outside the group anything", async () => {
    await members("c1", "c2", "c3", "c4", "cx");
    const id = await gather("c1", "c2", "c3", "c4");
    expect((await firesideView("c1", at("19:51"))).fire).toMatchObject({ id, state: "ready", size: 4 });
    expect(await fireView(id, "c1", undefined, at("19:59"))).toMatchObject({ state: "ready", people: [], lines: [] });
    expect(await why(say(id, "c1", "early", at("19:59")))).toBe(409);
    const live = await fireView(id, "c1", undefined, at("20:00"));
    expect(live.people.map((p) => p.userId).sort()).toEqual(["c2", "c3", "c4"]);
    expect(live.lines).toMatchObject([{ kind: "game", from: null, mine: null, votes: null }]);
    expect(JSON.stringify(live)).not.toMatch(/"(age|gender|dateOfBirth)"/);
    for (const p of [fireView(id, "cx", undefined, at("20:05")), say(id, "cx", "hi", at("20:05")), nextAsk(id, "cx", "game", at("20:05")), pickPerson(id, "cx", "c1", true, at("20:50"))]) expect(await why(p)).toBe(404);
  });
  it("asks something every ten minutes, once, and has a last call", async () => {
    await members("q1", "q2", "q3");
    const id = await gather("q1", "q2", "q3");
    const asked = async (hm: string) => { await Promise.all(["q1", "q2", "q3"].map((u) => fireView(id, u, undefined, at(hm)))); return (await fireView(id, "q1", undefined, at(hm))).lines.length; };
    expect([await asked("20:00"), await asked("20:09"), await asked("20:10"), await asked("20:12")]).toEqual([1, 1, 2, 2]);
    await nextAsk(id, "q2", "game", at("20:13"));
    expect(await why(nextAsk(id, "q3", "prompt", at("20:13")))).toBe(429);
    expect(await asked("20:14")).toBe(3);
    await asked("20:40");
    expect((await fireView(id, "q1", undefined, at("20:44"))).lines.filter((l) => l.body === LAST_CALL)).toHaveLength(1);
  });
  it("opens a quick pick's answers only once you've picked", async () => {
    await members("v1", "v2", "v3");
    const id = await gather("v1", "v2", "v3");
    await arrive(id, "v1", "v2");
    const line = (await fireView(id, "v1", undefined, at("20:02"))).lines[0];
    await Promise.all([vote(id, "v1", line.id, 1, at("20:02")), vote(id, "v3", line.id, 0, at("20:02"))]);
    expect((await fireView(id, "v2", undefined, at("20:03"))).lines[0]).toMatchObject({ mine: null, votes: null, voted: 2 });
    expect((await fireView(id, "v1", undefined, at("20:03"))).lines[0].votes).toHaveLength(2);
    expect(await why(vote(id, "v1", line.id, 9, at("20:03")))).toBe(400);
  });
  it("keeps numbers and money out, and closes at 20:45", async () => {
    await members("n1", "n2", "n3");
    const id = await gather("n1", "n2", "n3");
    await say(id, "n1", "Evening all", at("20:01"));
    expect(await why(say(id, "n1", "call me on 0771234567", at("20:02")))).toBe(400);
    expect(await why(say(id, "n1", "one more thing", at("20:45")))).toBe(409);
    expect((await fireView(id, "n2", undefined, at("21:30"))).lines.map((l) => l.body)).toContain("Evening all");
    expect(await why(fireView(id, "n2", undefined, at("20:46", 1)))).toBe(404);
  });
  it("goes on when someone leaves, and hides a blocked person's words", async () => {
    await members("b1", "b2", "b3");
    const id = await gather("b1", "b2", "b3");
    await arrive(id, "b1", "b2", "b3");
    await say(id, "b2", "from b2", at("20:02"));
    await leaveFire(id, "b3", at("20:03"));
    expect(await why(fireView(id, "b3", undefined, at("20:04")))).toBe(404);
    expect((await fireView(id, "b1", undefined, at("20:04"))).people.find((p) => p.userId === "b3")?.left).toBe(true);
    await db.insert(blockedUsers).values({ blockerId: "b1", blockedId: "b2" });
    const after = await fireView(id, "b1", undefined, at("20:05"));
    expect(after.people.map((p) => p.userId)).toEqual(["b3"]);
    expect(after.lines.some((l) => l.from === "b2")).toBe(false);
    expect((await fireView(id, "b2", undefined, at("20:05"))).people.map((p) => p.userId)).toEqual(["b3"]);
  });
});

describe("staying in touch", () => {
  it("makes a friendship only when both pick, and tells nobody anything else", async () => {
    await members("k1", "k2", "k3", "k4");
    const id = await gather("k1", "k2", "k3", "k4");
    await arrive(id, "k1", "k2", "k3");
    expect(await why(pickPerson(id, "k1", "k2", true, at("20:30")))).toBe(409);
    expect(await pickPerson(id, "k1", "k2", true, at("20:50"))).toEqual({ matchId: null });
    expect(JSON.stringify(await fireView(id, "k2", undefined, at("20:51")))).not.toContain('"picks":["');
    expect(await why(pickPerson(id, "k1", "k4", true, at("20:50")))).toBe(404); // never came
    const [x, y] = await Promise.all([pickPerson(id, "k2", "k1", true, at("20:52")), pickPerson(id, "k1", "k2", true, at("20:52"))]);
    expect(x.matchId).toBe(y.matchId ?? x.matchId);
    const made = (await db.select().from(matches)).filter((m) => [m.user1Id, m.user2Id].sort().join() === "k1,k2");
    expect(made).toMatchObject([{ status: "matched", kind: "friends", originNote: "You met at Fireside" }]);
    expect((await fireView(id, "k1", undefined, at("20:55"))).friends).toEqual([{ userId: "k2", matchId: made[0].id }]);
    await pickPerson(id, "k3", "k1", true, at("20:53"));
    await pickPerson(id, "k3", "k1", false, at("20:54"));
    expect(await pickPerson(id, "k1", "k3", true, at("20:55"))).toEqual({ matchId: null });
    expect((await firesideNights(400, at("21:00"))).nights.find((n) => n.night === night)).toEqual({ night, seats: 4, groups: 1, came: 3, friendships: 1 });
  });
  it("a friendship doesn't come from a dating match, and that match is left alone", async () => {
    await member("d1", { lookingFor: "both" }); await member("d2", { lookingFor: "both" }); await member("d3");
    const [love] = await db.insert(matches).values({ user1Id: "d1", user2Id: "d2", status: "matched", kind: "love" }).returning();
    const id = await gather("d1", "d2", "d3");
    await arrive(id, "d1", "d2", "d3");
    expect((await fireView(id, "d1", undefined, at("20:50"))).friends).toEqual([]);
    await pickPerson(id, "d1", "d2", true, at("20:50"));
    await pickPerson(id, "d2", "d1", true, at("20:50"));
    expect(await db.select({ kind: matches.kind }).from(matches).where(eq(matches.id, love.id))).toEqual([{ kind: "love" }]);
  });
});

describe("a circle afterwards", () => {
  it("is offered when everyone picked everyone, and made once", async () => {
    await members("e1", "e2", "e3");
    const id = await gather("e1", "e2", "e3");
    await arrive(id, "e1", "e2", "e3");
    const pick = async (a: string, b: string) => { await pickPerson(id, a, b, true, at("20:50")); await pickPerson(id, b, a, true, at("20:50")); };
    const can = async (u: string) => (await fireView(id, u, undefined, at("20:51"))).canCircle;
    await pick("e1", "e2");
    expect(await can("e1")).toBe(false);
    expect(await createCircle("e1", { fromFiresideId: id })).toMatchObject({ error: 409 });
    await pick("e1", "e3");
    expect([await can("e1"), await can("e2")]).toEqual([true, false]);
    expect(await createCircle("k1", { fromFiresideId: id })).toMatchObject({ error: 403 });
    expect(await createCircle("e1", { fromFiresideId: id })).toMatchObject({ name: "Fireside friends", source: "fireside" });
    await pick("e2", "e3");
    expect(await can("e2")).toBe(false);
    expect(await createCircle("e2", { fromFiresideId: id })).toMatchObject({ error: 409 });
  });
});

describe("the clock", () => {
  it("makes the groups, reminds once, asks afterwards, and clears the words", async () => {
    await members("t1", "t2", "t3");
    await seats("t1", "t2", "t3");
    await runFireside(at("19:49"));
    expect((await firesideView("t1", at("19:49"))).forming).toBe(true);
    await runFireside(at("19:50"));
    await runFireside(at("19:55"));
    await runFireside(at("19:56"));
    await new Promise((r) => setTimeout(r, 200));
    const pushed = (await db.select().from(pushLog).where(eq(pushLog.userId, "t1"))).filter((p) => p.dedupeKey === `fireside-${night}`);
    expect(pushed).toMatchObject([{ status: "sent", title: "Fireside starts in five minutes" }]);
    const id = (await firesideView("t1", at("19:56"))).fire!.id;
    await arrive(id, "t1", "t2");
    await say(id, "t1", "hello there", at("20:02"));
    await runFireside(at("20:46"));
    await runFireside(at("20:47"));
    const asked = async (u: string) => (await db.select().from(twinNotifications).where(eq(twinNotifications.userId, u))).filter((n) => n.title.startsWith("Who would you")).length;
    expect([await asked("t1"), await asked("t3")]).toEqual([1, 0]);
    const words = async () => (await db.select().from(firesideLines).where(eq(firesideLines.fireId, id))).length;
    await runFireside(at("12:00", 7));
    expect(await words()).toBeGreaterThan(0);
    await runFireside(at("12:00", 8));
    expect(await words()).toBe(0);
  });
});

describe("reports", () => {
  it("shows only the reported person's words, and keeps them past the week", async () => {
    await members("r1", "r2", "r3", "rx");
    const id = await gather("r1", "r2", "r3");
    await arrive(id, "r1", "r2", "r3");
    await say(id, "r1", "mine", at("20:02"));
    await say(id, "r2", "nasty", at("20:03"));
    const r = { reporterId: "r1", subjectId: "r2" };
    expect(await firesideWords("fireside", id, r)).toBe("nasty");
    expect(await firesideWords("fireside", id, { ...r, reporterId: "rx" })).toBeNull();
    const [line] = await db.select().from(firesideLines).where(eq(firesideLines.userId, "r1"));
    expect(await firesideWords("fireside_line", line.id, r)).toBeNull();
    await keepForReport("fireside", id, r);
    await runFireside(at("12:00", 9));
    expect(await firesideWords("fireside", id, r)).toBe("nasty");
    expect(await removeFiresideWords("fireside", id, r)).toBe(true);
    expect(await firesideWords("fireside", id, r)).toBeNull();
  });
  it("leaves nothing behind when an account is deleted", async () => {
    await members("z1", "z2", "z3");
    const id = await gather("z1", "z2", "z3");
    await arrive(id, "z1", "z2", "z3");
    await say(id, "z1", "bye", at("20:02"));
    const [line] = await db.select().from(firesideLines).where(eq(firesideLines.fireId, id));
    await vote(id, "z1", line.id, 0, at("20:02"));
    await storage.deleteAllUserData("z1");
    const left = await db.select().from(firesideLines).where(eq(firesideLines.fireId, id));
    expect(left.some((l) => l.userId === "z1" || "z1" in l.votes)).toBe(false);
    expect(await db.select().from(firesideSeats).where(eq(firesideSeats.userId, "z1"))).toEqual([]);
  });
});
