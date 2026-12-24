// The Friends feed: who sees what, and the rules that keep it safe
// (server/friends/feed.ts, question.ts, pages.ts).
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import { matches, reports } from "@shared/schema";
import { POSTS_PER_DAY, publicTextProblem, splitLabel } from "@shared/friends-feed";
import { DAILY_QUESTIONS, dayBefore, harareDay, questionFor } from "@shared/friend-questions";
import {
  comment, createPost, deleteComment, deletePost, ensureFeedSchema, feed, hideIfReported, onePost, react, unhideReported, vote,
} from "../../server/friends/feed";
import { answerToday, todaysQuestion } from "../../server/friends/question";
import { friendPage, savePage } from "../../server/friends/pages";
import { wave } from "../../server/friends/index";
import { DAY, addMember } from "./fixtures";

const member = (id: string, lookingFor = "both") => addMember(id, { lookingFor, isPublic: true, onboardingCompleted: true, moderationStatus: "active", location: "Harare" });
const befriend = (a: string, b: string) => db.insert(matches).values({ user1Id: a, user2Id: b, status: "matched", kind: "friends" });
const bodies = async (id: string, q = {}) => (await feed(id, q)).posts.map((p) => p.body);
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => e.status);

beforeAll(async () => { await ensureFeedSchema(); });

describe("words", () => {
  it("keeps numbers and money asks out, and leaves jokes alone", () => {
    for (const bad of ["call me on 0771234567", "+263 77 123 4567 anytime", "inbox me on whatsapp", "please send me $20 ecocash", "ndikweretesewo mari"]) {
      expect(publicTextProblem(bad), bad).not.toBeNull();
    }
    for (const fine of ["I'm so broke this January", "WhatsApp statuses are out of control", "Sadza costs $2 now?", "Who is up at 0430", "send me your best braai recipe"]) {
      expect(publicTextProblem(fine), fine).toBeNull();
    }
  });
  it("shows counts until there are enough for a percentage", () => {
    expect(splitLabel(1, 3)).toBe("1");
    expect(splitLabel(5, 20)).toBe("25%");
  });
});

describe("who sees a post", () => {
  it("is for Friends members only, and friends-only posts for friends only", async () => {
    await Promise.all([member("a1"), member("a2", "friends"), member("a3"), member("a-love", "love")]);
    await befriend("a1", "a2");
    await createPost("a1", { body: "hello everyone" });
    const secret = await createPost("a1", { body: "just my friends", audience: "friends" });
    expect(await bodies("a2", { author: "a1" })).toEqual(["just my friends", "hello everyone"]);
    expect(await bodies("a3", { author: "a1" })).toEqual(["hello everyone"]);
    expect(await status(onePost(secret.id, "a3"))).toBe(404);
    expect(await status(react(secret.id, "a3", "haha"))).toBe(404);
    expect(await status(comment(secret.id, "a3", "hi"))).toBe(404);
    expect(await status(feed("a-love"))).toBe(403);
    expect(await bodies("a2", { scope: "friends" })).toContain("hello everyone");
    expect(await bodies("a3", { scope: "friends" })).not.toContain("hello everyone");
  });

  it("never crosses a block, either way", async () => {
    await Promise.all([member("b1"), member("b2"), member("b3")]);
    const one = await createPost("b1", { body: "from b1" });
    const two = await createPost("b2", { body: "from b2" });
    const shared = await createPost("b3", { body: "from b3" });
    await comment(shared.id, "b2", "b2 was here");
    await storage.blockUser("b1", "b2");
    expect(await bodies("b1")).not.toContain("from b2");
    expect(await bodies("b2")).not.toContain("from b1");
    expect(await status(onePost(two.id, "b1"))).toBe(404);
    expect(await status(onePost(one.id, "b2"))).toBe(404);
    expect(await status(friendPage("b2", "b1"))).toBe(404);
    expect((await onePost(shared.id, "b1")).comments).toHaveLength(0);
    expect((await onePost(shared.id, "b3")).comments).toHaveLength(1);
  });

  it("pages without gaps or repeats", async () => {
    await Promise.all([member("p1"), member("p2")]);
    for (let i = 0; i < POSTS_PER_DAY; i++) await createPost(i % 2 ? "p1" : "p2", { body: `page ${i}` });
    for (let i = 0; i < 5; i++) { await createPost("p1", { body: `more ${i}` }); await createPost("p2", { body: `more2 ${i}` }); }
    const first = await feed("p1");
    const second = await feed("p1", { before: first.next! });
    const ids = [...first.posts, ...second.posts].map((p) => p.id);
    expect(first.next).not.toBeNull();
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort((x, y) => y - x)).toEqual(ids);
    expect(await status(createPost("p1", { body: "one too many" }))).toBe(429);
  });
});

describe("joining in", () => {
  it("keeps one reaction and one vote per person", async () => {
    await Promise.all([member("r1"), member("r2")]);
    const p = await createPost("r1", { body: "Sadza or rice?", poll: ["Sadza", "Rice"] });
    expect(p.poll?.counts).toEqual([0, 0]);
    expect((await onePost(p.id, "r2")).post.poll?.counts).toBeNull();
    expect((await vote(p.id, "r2", 1)).poll).toMatchObject({ mine: 1, counts: [0, 1] });
    expect((await vote(p.id, "r2", 0)).poll).toMatchObject({ mine: 0, counts: [1, 0] });
    expect(await status(vote(p.id, "r2", 5))).toBe(400);
    await react(p.id, "r2", "haha");
    expect((await react(p.id, "r2", "bigup")).reactions).toEqual({ haha: 0, same: 0, bigup: 1 });
    expect((await react(p.id, "r2", null)).myReaction).toBeNull();
    expect(await status(react(p.id, "r2", "love"))).toBe(400);
  });

  it("refuses bad polls and empty posts", async () => {
    await member("v1");
    expect(await status(createPost("v1", { body: "" }))).toBe(400);
    expect(await status(createPost("v1", { body: "one?", poll: ["only"] }))).toBe(400);
    expect(await status(createPost("v1", { body: "same?", poll: ["Yes", "yes"] }))).toBe(400);
    expect(await status(createPost("v1", { body: "my number is 0771234567" }))).toBe(400);
  });

  it("lets the writer and the post's owner remove a reply, nobody else", async () => {
    await Promise.all([member("c1"), member("c2"), member("c3")]);
    const p = await createPost("c1", { body: "say something" });
    const x = await comment(p.id, "c2", "first");
    const y = await comment(p.id, "c2", "second");
    expect(await status(deleteComment(x.id, "c3"))).toBe(403);
    await deleteComment(x.id, "c2");
    await deleteComment(y.id, "c1");
    expect((await onePost(p.id, "c3")).comments).toHaveLength(0);
    expect(await deletePost(p.id, "c2")).toBe(false);
    expect(await deletePost(p.id, "c1")).toBe(true);
    expect(await status(onePost(p.id, "c1"))).toBe(404);
  });
});

describe("reports", () => {
  it("hides a post after three different people, and dismissing puts it back", async () => {
    await Promise.all(["h1", "h2", "h3", "h4", "h5"].map((i) => member(i)));
    const p = await createPost("h1", { body: "something nasty" });
    const report = async (by: string) => {
      await db.insert(reports).values({ reporterId: by, subjectId: "h1", category: "harassment", reason: "x", evidence: [{ type: "friend_post", id: String(p.id) }] } as any);
      return hideIfReported("friend_post", p.id, "h1");
    };
    expect(await report("h2")).toBe(false);
    expect(await report("h2")).toBe(false);
    expect(await report("h3")).toBe(false);
    expect(await report("h4")).toBe(true);
    expect(await status(onePost(p.id, "h5"))).toBe(404);
    expect((await onePost(p.id, "h1")).post.hidden).toBe(true);
    await unhideReported("friend_post", p.id);
    expect((await onePost(p.id, "h5")).post.hidden).toBe(false);
  });
});

describe("the question of the day", () => {
  it("has clean questions and turns over at midnight in Harare", () => {
    for (const q of DAILY_QUESTIONS) {
      expect(q.choices.length).toBeGreaterThanOrEqual(2);
      expect(new Set(q.choices).size).toBe(q.choices.length);
    }
    expect(harareDay(new Date("2026-12-24T21:59:00Z"))).toBe("2026-12-24");
    expect(harareDay(new Date("2026-12-24T22:01:00Z"))).toBe("2026-12-25");
    expect(dayBefore("2027-01-01")).toBe("2026-12-31");
    expect(questionFor("2026-12-24").text).not.toBe(questionFor("2026-12-25").text);
  });

  it("hides the split until you answer, then shows who agreed", async () => {
    await Promise.all([member("q1"), member("q2"), member("q3")]);
    const now = new Date("2026-06-10T10:00:00Z");
    const day = harareDay(now);
    await answerToday("q1", { day, choice: 0 }, now);
    await answerToday("q2", { day, choice: 1 }, now);
    const before = await todaysQuestion("q3", now);
    expect(before).toMatchObject({ mine: null, counts: null, same: [] });
    const after = await answerToday("q3", { day, choice: 0 }, now);
    expect(after.counts!.slice(0, 2)).toEqual([2, 1]);
    expect(after.same.map((p) => p.userId)).toEqual(["q1"]);
    const changed = await answerToday("q3", { day, choice: 1 }, now);
    expect(changed.counts!.slice(0, 2)).toEqual([1, 2]);
    expect(changed.same.map((p) => p.userId)).toEqual(["q2"]);
    expect(await status(answerToday("q3", { day, choice: 0 }, new Date(now.getTime() + DAY)))).toBe(409);
    expect(await status(answerToday("q3", { day, choice: 99 }, now))).toBe(400);
    expect((await friendPage("q3", "q2")).sameAnswers).toHaveLength(1);
  });
});

describe("Friends pages", () => {
  it("shows a line, friends in common and where you stand, and no dating details", async () => {
    await Promise.all([member("g1"), member("g2"), member("g3")]);
    await befriend("g1", "g3");
    await befriend("g3", "g2");
    await savePage("g1", { line: "Always down for a road trip", taken: true });
    const page = await friendPage("g2", "g1");
    expect(page).toMatchObject({ line: "Always down for a road trip", taken: true, relation: "none", mutuals: { total: 1 } });
    expect(Object.keys(page.person).sort()).toEqual(["area", "isVerified", "name", "photoUrl", "userId"]);
    expect(await status(savePage("g1", { line: "call me on 0771234567" }))).toBe(400);
    await wave("g2", "g1");
    expect((await friendPage("g1", "g2")).relation).toBe("waved_at_you");
    await wave("g1", "g2");
    const after = await friendPage("g1", "g2");
    expect(after.relation).toBe("friends");
    expect(after.matchId).toBeGreaterThan(0);
  });
});
