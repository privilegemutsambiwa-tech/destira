// Plans, "I'm free" and the week's timeline: who sees what, and who gets in
// (server/friends/board.ts, free.ts, plans.ts).
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "../../server/db";
import { deleteAccountData } from "../../server/account-data";
import { storage } from "../../server/storage";
import { boardPlanRequests, boardPlans, friendFree, groupMembers, matches, places } from "@shared/schema";
import { cleanSlots, planDays, slotOpen } from "@shared/plans";
import { createPost, ensureFeedSchema, feed, removeReported, reportedContent } from "../../server/friends/feed";
import { askToJoin, boardMe, cancelPlan, decide, ensurePlansSchema, onMyWay, onePlan, postPlan, runPlanReminders, withdraw } from "../../server/friends/board";
import { saveFree } from "../../server/friends/free";
import { friendsList, plansPage } from "../../server/friends/plans";
import { today } from "../../server/friends/today";
import { addMember } from "./fixtures";

const HOUR = 3600_000;
const member = (id: string, fields = {}) => addMember(id, {
  displayName: id, lookingFor: "friends", isPublic: true, onboardingCompleted: true, moderationStatus: "active", location: "Avondale, Harare", dateOfBirth: "1995-01-01", ...fields,
});
const members = (...ids: string[]) => Promise.all(ids.map((id) => member(id)));
const befriend = (a: string, b: string) => db.insert(matches).values({ user1Id: a, user2Id: b, status: "matched", kind: "friends" });
const soon = (hours = 24) => new Date(Date.now() + hours * HOUR).toISOString();
let shops: number;
const make = async (host: string, fields: Record<string, unknown> = {}) => {
  const out = await postPlan(host, { title: "Coffee", startsAt: soon(), placeId: shops, seats: 2, ...fields });
  if ("error" in out) throw new Error(out.message);
  return out;
};
const refused = async (p: Promise<object>) => ((await p) as { error?: number }).error;
const see = async (id: number, who: string) => { const p = await onePlan(id, who); return "error" in p ? null : p; };
const onPage = async (who: string) => (await plansPage(who)).items.filter((i) => i.kind === "plan").map((i) => i.id);

beforeAll(async () => {
  await ensureFeedSchema();
  await ensurePlansSchema();
  [{ id: shops }] = await db.insert(places).values({ name: "Avondale Shops", addressLine: "King George Rd", suburb: "Avondale", city: "Harare", placeType: "mall" }).returning();
});

describe("who can see a plan", () => {
  it("keeps invited plans to the invited and friends' plans to friends", async () => {
    await members("a1", "a2", "a3", "a4");
    await Promise.all([befriend("a1", "a2"), befriend("a1", "a3")]);
    const invited = await make("a1", { audience: "invited", invite: ["a2"], placeId: undefined, placeText: "My place" });
    const friends = await make("a1", { audience: "friends", placeId: undefined, placeText: "Behind the shops" });
    const open = await make("a1");
    expect((await onPage("a2")).sort()).toEqual([invited.id, friends.id, open.id].sort());
    expect((await onPage("a3")).sort()).toEqual([friends.id, open.id].sort());
    expect(await onPage("a4")).toEqual([open.id]);
    expect((await plansPage("a4")).items.find((i) => i.id === open.id)).toMatchObject({ join: "ask" });
    expect(await friendsList("a1")).toMatchObject([{ userId: "a2" }, { userId: "a3" }]);
    expect(await see(invited.id, "a3")).toBeNull();
    expect(await see(friends.id, "a4")).toBeNull();
    expect(await refused(askToJoin(invited.id, "a3"))).toBe(404);
    expect(await refused(askToJoin(friends.id, "a4"))).toBe(404);
  });

  it("never lets strangers see a place that isn't public", async () => {
    await members("b1", "b2");
    expect(await refused(postPlan("b1", { title: "Braai", startsAt: soon(), placeText: "12 My Street", seats: 2, audience: "everyone" }))).toBe(400);
    expect(await refused(postPlan("b1", { title: "Braai", startsAt: soon(), placeText: "12 My Street", seats: 2 }))).toBe(400);
    expect(await refused(postPlan("b1", { title: "call me on 0771234567", startsAt: soon(), placeId: shops, seats: 2 }))).toBe(400);
  });

  it("only asks friends along, never strangers", async () => {
    await members("c1", "c2", "c3");
    await befriend("c1", "c2");
    expect(await refused(postPlan("c1", { title: "Movies", startsAt: soon(), seats: 2, audience: "invited", invite: ["c3"] }))).toBe(400);
    const p = await make("c1", { invite: ["c2", "c3"] });
    expect((await db.select().from(boardPlanRequests).where(eq(boardPlanRequests.planId, p.id))).map((r) => [r.userId, r.status])).toEqual([["c2", "invited"]]);
  });

  it("hides plans across a block, even from someone already asked", async () => {
    await members("d1", "d2", "d3");
    await Promise.all([befriend("d1", "d2"), befriend("d1", "d3"), befriend("d2", "d3")]);
    const p = await make("d1", { invite: ["d2", "d3"] });
    await askToJoin(p.id, "d2");
    await storage.blockUser("d1", "d3");
    expect(await see(p.id, "d3")).toBeNull();
    expect(await onPage("d3")).not.toContain(p.id);
    expect((await see(p.id, "d1"))!.invited).toEqual([]);
  });

  it("shows a stranger the count, and names only friends", async () => {
    await members("e1", "e2", "e3", "e4");
    await befriend("e4", "e2");
    const p = await make("e1", { seats: 3 });
    for (const id of ["e2", "e3"]) { await askToJoin(p.id, id); await decide(p.id, "e1", id, true); }
    expect(await see(p.id, "e4")).toMatchObject({ taken: 2, going: [{ userId: "e2" }], chatGroupId: null, invited: [], requests: [] });
    expect((await see(p.id, "e3"))!.going).toHaveLength(2);
    expect(JSON.stringify(await boardMe("e4"))).not.toMatch(/"age"/);
  });
});

describe("getting in", () => {
  it("lets friends straight in, and makes strangers ask", async () => {
    await members("f1", "f2", "f3");
    await befriend("f1", "f2");
    const open = await make("f1", { invite: ["f2"] });
    expect(await askToJoin(open.id, "f2")).toEqual({ status: "approved" });
    expect(await askToJoin(open.id, "f3")).toEqual({ status: "pending" });
    const [row] = await db.select().from(boardPlans).where(eq(boardPlans.id, open.id));
    const chat = (await db.select({ id: groupMembers.userId }).from(groupMembers).where(eq(groupMembers.groupId, row.chatGroupId!))).map((m) => m.id);
    expect(chat.sort()).toEqual(["f1", "f2"]);
  });

  it("gives the last seat away once", async () => {
    await members("g1", "g2", "g3");
    await Promise.all([befriend("g1", "g2"), befriend("g1", "g3")]);
    const p = await make("g1", { audience: "friends", seats: 1 });
    const outs = await Promise.all([askToJoin(p.id, "g2"), askToJoin(p.id, "g3")]);
    expect(outs.filter((o) => "status" in o)).toHaveLength(1);
    expect(outs.filter((o) => "error" in o)).toMatchObject([{ error: 409 }]);
  });

  it("frees the seat and leaves the chat when someone can't make it, and lets them change their mind", async () => {
    await members("h1", "h2");
    await befriend("h1", "h2");
    const p = await make("h1", { audience: "invited", invite: ["h2"], seats: 1 });
    await askToJoin(p.id, "h2");
    await withdraw(p.id, "h2");
    expect(await see(p.id, "h2")).toMatchObject({ taken: 0, myStatus: "passed", chatGroupId: null });
    const [row] = await db.select().from(boardPlans).where(eq(boardPlans.id, p.id));
    expect(await storage.isGroupMember(row.chatGroupId!, "h2")).toBe(false);
    expect(await askToJoin(p.id, "h2")).toEqual({ status: "approved" });
  });

  it("doesn't let a no be asked again", async () => {
    await members("i1", "i2");
    const p = await make("i1");
    await askToJoin(p.id, "i2");
    await decide(p.id, "i1", "i2", false);
    expect(await askToJoin(p.id, "i2")).toEqual({ status: "declined" });
    expect(await onPage("i2")).not.toContain(p.id);
  });
});

describe("a plan from a post", () => {
  it("shows on the post to people who may see it, one at a time", async () => {
    await members("j1", "j2", "j3");
    await befriend("j1", "j2");
    const post = await createPost("j1", { body: "Who's watching the match?" });
    expect(post).toMatchObject({ plan: null, canPlan: true });
    expect(await refused(postPlan("j3", { title: "Match", startsAt: soon(), placeId: shops, seats: 2, postId: post.id }))).toBe(404);
    const p = await make("j2", { title: "Match", audience: "friends", postId: post.id });
    const on = async (who: string) => (await feed(who)).posts.find((x) => x.id === post.id)!;
    expect(await on("j1")).toMatchObject({ plan: { id: p.id, left: 2, state: null, join: "in" }, canPlan: false });
    expect(await on("j3")).toMatchObject({ plan: null, canPlan: false });
    expect(await refused(postPlan("j1", { title: "Match", startsAt: soon(), placeId: shops, seats: 2, postId: post.id }))).toBe(409);
    await cancelPlan(p.id, "j2");
    expect(await on("j1")).toMatchObject({ plan: null, canPlan: true });
  });
});

describe("I'm free", () => {
  const [, tomorrow, later] = planDays();
  it("keeps only real slots that are still to come", () => {
    const now = Date.parse("2026-12-24T11:00:00Z"); // 13:00 in Harare
    expect(cleanSlots(["2026-12-24:am", "2026-12-24:pm", "2026-12-30:eve", "2026-12-31:am", "2026-12-25:noon", 7, "2026-12-24:pm"], now)).toEqual(["2026-12-24:pm", "2026-12-30:eve"]);
    expect(slotOpen("2026-12-24:eve", Date.parse("2026-12-24T21:59:00Z"))).toBe(true);
    expect(slotOpen("2026-12-24:eve", Date.parse("2026-12-24T22:01:00Z"))).toBe(false);
  });

  it("matches friends, and strangers only when they opened it to everyone in the same city", async () => {
    await members("k1", "k2", "k3", "k4");
    await member("k5", { location: "Suburbs, Bulawayo" });
    await befriend("k1", "k2");
    const slot = `${tomorrow}:pm`;
    await saveFree("k2", { slots: [slot, `${later}:am`] });
    await saveFree("k3", { slots: [slot], audience: "friends" });
    await saveFree("k4", { slots: [slot], audience: "everyone" });
    await saveFree("k5", { slots: [slot], audience: "everyone" });
    const mine = await saveFree("k1", { slots: [slot], upFor: ["coffee"] });
    expect(mine.matches.map((m) => [m.slot, m.people.map((p) => [p.userId, p.isFriend])])).toEqual([[slot, [["k2", true], ["k4", false]]]]);
    expect(mine.upFor).toEqual(["coffee"]);
    await storage.blockUser("k4", "k1");
    expect((await plansPage("k1")).free.matches[0].people.map((p) => p.userId)).toEqual(["k2"]);
  });

  it("tells Home when a friend is free today, and nobody else", async () => {
    await members("l1", "l2", "l3");
    await befriend("l1", "l2");
    const now = new Date("2027-01-06T08:00:00Z"); // a Wednesday
    await db.insert(friendFree).values([{ userId: "l2", slots: ["2027-01-06:eve"] }]);
    const tiles = async (who: string, at = now) => (await today(who, at)).tiles.filter((t) => t.kind === "free");
    expect(await tiles("l1")).toMatchObject([{ title: "l2", note: "Free this evening" }]);
    expect(await tiles("l3")).toEqual([]);
    expect(await tiles("l3", new Date("2027-01-04T08:00:00Z"))).toMatchObject([{ title: "When are you free this week?" }]);
  });
});

describe("around a plan", () => {
  it("reminds the day before and two hours before, once each, and only if someone is coming", async () => {
    await members("m1", "m2");
    await befriend("m1", "m2");
    const alone = await make("m1", { title: "Alone" });
    const p = await make("m1", { audience: "invited", invite: ["m2"] });
    await askToJoin(p.id, "m2");
    // Leave only these two to be reminded.
    await db.update(boardPlans).set({ dayBeforeAt: new Date(), soonAt: new Date() });
    const start = new Date(Date.now() + 100 * HOUR);
    for (const id of [alone.id, p.id]) await db.update(boardPlans).set({ startsAt: start, dayBeforeAt: null, soonAt: null }).where(eq(boardPlans.id, id));
    const before = (h: number) => new Date(start.getTime() - h * HOUR);
    expect(await runPlanReminders(before(30))).toBe(0);
    expect(await runPlanReminders(before(23))).toBe(1);
    expect(await runPlanReminders(before(22))).toBe(0);
    expect(await runPlanReminders(before(1.5))).toBe(1);
    expect(await runPlanReminders(before(1))).toBe(0);
  });

  it("only takes 'on my way' close to the time, from people coming, once each", async () => {
    await members("n1", "n2", "n3");
    await befriend("n1", "n2");
    const p = await make("n1", { audience: "invited", invite: ["n2"] });
    await askToJoin(p.id, "n2");
    expect(await refused(onMyWay(p.id, "n2"))).toBe(409);
    await db.update(boardPlans).set({ startsAt: new Date(Date.now() + HOUR) }).where(eq(boardPlans.id, p.id));
    expect(await refused(onMyWay(p.id, "n3"))).toBe(404);
    await onMyWay(p.id, "n2");
    expect(await onMyWay(p.id, "n2")).toMatchObject({ onWay: ["n2"] });
    await withdraw(p.id, "n2");
    expect((await see(p.id, "n1"))!.onWay).toEqual([]);
  });

  it("offers last week's plans again to the people who went, and nobody else", async () => {
    await members("o1", "o2", "o3");
    await Promise.all([befriend("o1", "o2"), befriend("o1", "o3")]);
    const p = await make("o1", { audience: "friends" });
    await askToJoin(p.id, "o2");
    await db.update(boardPlans).set({ startsAt: new Date(Date.now() - 20 * HOUR) }).where(eq(boardPlans.id, p.id));
    expect((await plansPage("o2")).past).toMatchObject([{ id: p.id, people: [{ userId: "o1" }] }]);
    expect((await plansPage("o3")).past).toEqual([]);
    expect(await see(p.id, "o3")).toBeNull();
    expect(await cancelPlan(p.id, "o1")).toBe(false);
  });

  it("can be read and taken down from a report, but only against its host", async () => {
    await members("p1", "p2");
    const p = await make("p1", { title: "Dodgy plan" });
    expect(await reportedContent("board_plan", String(p.id), { subjectId: "p1", reporterId: "p2" })).toBe("Dodgy plan");
    expect(await reportedContent("board_plan", String(p.id), { subjectId: "p2", reporterId: "p1" })).toBeNull();
    expect(await removeReported("board_plan", String(p.id), { subjectId: "p2", reporterId: "p1" })).toBe(false);
    expect(await removeReported("board_plan", String(p.id), { subjectId: "p1", reporterId: "p2" })).toBe(true);
    expect(await see(p.id, "p2")).toBeNull();
  });

  it("goes when its host deletes their account", async () => {
    await members("r1", "r2");
    await befriend("r1", "r2");
    const p = await make("r1", { audience: "friends", placeId: undefined, placeText: "My house" });
    await saveFree("r1", { slots: [`${planDays()[1]}:pm`] });
    await askToJoin(p.id, "r2");
    await deleteAccountData("r1");
    const [row] = await db.select().from(boardPlans).where(and(eq(boardPlans.id, p.id)));
    expect(row.cancelledAt).not.toBeNull();
    expect(row.placeText).toBeNull();
    expect(await db.select().from(friendFree).where(eq(friendFree.userId, "r1"))).toEqual([]);
  });
});
