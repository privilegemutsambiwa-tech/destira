// The Friends feed: who sees what, and the rules that keep it safe
// (server/friends/feed.ts, question.ts, pages.ts).
import { beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import { getObjectBuffer } from "../../server/storage/objectStorage";
import { eq } from "drizzle-orm";
import { boardPlans, friendPosts, groupMembers, groupMessages, groups, matches, places, reports, twinNotifications } from "@shared/schema";
import { POSTS_PER_DAY, publicTextProblem, splitLabel } from "@shared/friends-feed";
import { DAILY_QUESTIONS, dayBefore, harareDay, photoThemeFor, questionFor } from "@shared/friend-questions";
import {
  comment, createPost, deleteComment, deletePost, editPost, ensureFeedSchema, feed, hideIfReported, onePost, react, reactors, reportedVoice,
  storeVoice, unhideReported, vote,
} from "../../server/friends/feed";
import { memberFiles } from "../../server/account-data";
import { answerToday, todaysQuestion } from "../../server/friends/question";
import { friendPage, savePage } from "../../server/friends/pages";
import { today } from "../../server/friends/today";
import { wave } from "../../server/friends/waves";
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

describe("replies under a post", () => {
  it("shows the latest from a friend, or else the first, and never someone blocked", async () => {
    await Promise.all(["t1", "t2", "t3", "t4"].map((i) => member(i)));
    await befriend("t1", "t3");
    const p = await createPost("t2", { body: "best sadza in town?" });
    const top = async (id: string) => (await onePost(p.id, id)).post.topReply?.body ?? null;
    expect(await top("t1")).toBeNull();
    await comment(p.id, "t4", "first");
    await comment(p.id, "t3", "from a friend");
    await comment(p.id, "t3", "from a friend, again");
    await comment(p.id, "t4", "last");
    expect(await top("t1")).toBe("from a friend, again");
    expect(await top("t2")).toBe("first");
    await storage.blockUser("t2", "t4");
    expect(await top("t2")).toBe("from a friend");
  });

  it("answers a person, and tells them so", async () => {
    await Promise.all(["n1", "n2", "n3"].map((i) => member(i)));
    const p = await createPost("n1", { body: "who's up?" });
    await comment(p.id, "n2", "me");
    expect((await comment(p.id, "n3", "same", "n2")).to).toMatchObject({ userId: "n2" });
    const told = await db.select().from(twinNotifications).where(eq(twinNotifications.userId, "n2"));
    expect(told.map((t) => t.title)).toEqual([expect.stringMatching(/replied to you$/)]);
    // Not in this conversation, so there's nobody to answer.
    await member("n4");
    expect((await comment(p.id, "n3", "hello?", "n4")).to).toBeNull();
    await storage.blockUser("n1", "n2");
    expect((await onePost(p.id, "n1")).comments.map((c) => c.to)).toEqual([null, null]);
  });

  it("says who reacted, but not across a block", async () => {
    await Promise.all(["w1", "w2", "w3"].map((i) => member(i)));
    const p = await createPost("w1", { body: "hello" });
    await react(p.id, "w2", "haha");
    await react(p.id, "w3", "same");
    expect((await reactors(p.id, "w1")).map((r) => r.person.userId).sort()).toEqual(["w2", "w3"]);
    await storage.blockUser("w2", "w3");
    expect((await reactors(p.id, "w2")).map((r) => r.person.userId)).toEqual(["w2"]);
  });
});

describe("changing a post", () => {
  it("works for a while, for its writer only, and says so", async () => {
    await Promise.all([member("e1"), member("e2")]);
    const p = await createPost("e1", { body: "tpyo" });
    expect(p).toMatchObject({ isFirst: true, edited: false });
    expect(p.editableUntil).not.toBeNull();
    expect((await onePost(p.id, "e2")).post.editableUntil).toBeNull();
    expect(await status(editPost(p.id, "e2", "mine now"))).toBe(404);
    expect(await status(editPost(p.id, "e1", "call me on 0771234567"))).toBe(400);
    expect(await status(editPost(p.id, "e1", " "))).toBe(400);
    expect(await editPost(p.id, "e1", "typo")).toMatchObject({ body: "typo", edited: true });
    await db.update(friendPosts).set({ createdAt: new Date(Date.now() - 16 * 60_000) }).where(eq(friendPosts.id, p.id));
    expect(await status(editPost(p.id, "e1", "too late"))).toBe(403);
    expect((await createPost("e1", { body: "second" })).isFirst).toBe(false);
  });
  it("leaves a poll alone once someone has voted", async () => {
    await Promise.all([member("e3"), member("e4")]);
    const p = await createPost("e3", { body: "Tea or coffee?", poll: ["Tea", "Coffee"] });
    await vote(p.id, "e4", 0);
    expect(await status(editPost(p.id, "e3", "Who should win?"))).toBe(409);
  });
});

describe("voice posts", () => {
  const audio = { buffer: Buffer.from("not really audio"), mimetype: "audio/webm;codecs=opus" };
  it("keeps 30 seconds of audio out of the public folder, and tidies the waveform", async () => {
    const v = await storeVoice(audio, { durationMs: "4200", peaks: [5, 900, -3, "x"] });
    expect(v).toMatchObject({ durationMs: 4200 });
    expect(v.key).toMatch(/^dm-/);
    expect(v.peaks).toHaveLength(40);
    expect(v.peaks.slice(0, 4)).toEqual([5, 100, 0, 0]);
    expect(await status(storeVoice(audio, { durationMs: 45_000 }))).toBe(400);
    expect(await status(storeVoice(audio, { durationMs: 100 }))).toBe(400);
    expect(await status(storeVoice({ ...audio, mimetype: "text/html" }, { durationMs: 4200 }))).toBe(415);
    await member("vo1");
    const p = await createPost("vo1", { voice: v });
    expect(p.voice).toMatchObject({ durationMs: 4200, url: `/api/friends/posts/${p.id}/voice` });
    expect(JSON.stringify(p)).not.toContain(v.key);
    expect(await memberFiles("vo1")).toContain(v.key);
    expect(await status(createPost("vo1", { voice: v, body: "x", poll: ["a", "b"] }))).toBe(400);
    expect((await reportedVoice(p.id, "vo1"))?.id).toBe(p.id);
    expect(await reportedVoice(p.id, "someone-else")).toBeNull();
    expect(await deletePost(p.id, "vo1")).toBe(true);
    await vi.waitFor(async () => expect(await getObjectBuffer(v.key)).toBeNull());
  });
});

describe("today", () => {
  it("has a photo theme on Fridays and Sundays only", () => {
    expect(photoThemeFor("2026-12-25")?.key).toBe("friday:2026-12-25");
    expect(photoThemeFor("2026-12-27")?.title).toBe("Roll Call");
    expect(photoThemeFor("2026-12-24")).toBeNull();
  });
  it("collects the photos posted for today's theme, for those who may see them", async () => {
    await Promise.all(["th1", "th2", "th3"].map((i) => member(i)));
    const photo = { url: "/uploads/a-1080.webp", thumb: "/uploads/a-480.webp", width: 4, height: 3 };
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T10:00:00Z") });
    try {
      const theme = "friday:2027-01-01";
      expect(await status(createPost("th1", { body: "no photo", theme }))).toBe(400);
      expect(await status(createPost("th1", { photos: [photo], theme: "friday:2026-12-25" }))).toBe(409);
      expect((await createPost("th1", { photos: [photo], theme })).theme).toBe("Friday photo");
      await createPost("th2", { photos: [photo], theme, audience: "friends" });
      expect((await today("th1")).theme).toMatchObject({ posted: true, photos: [{ thumb: photo.thumb }] });
      expect((await today("th3")).theme).toMatchObject({ posted: false, photos: [{ thumb: photo.thumb }] });
      expect((await today("th3", new Date("2027-01-02T10:00:00Z"))).theme).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it("shows only what's true: my next plan, and my rooms with people talking", async () => {
    await Promise.all(["d1", "d2", "d3", "d4"].map((i) => member(i)));
    expect((await today("d1")).tiles).toEqual([]);
    const [place] = await db.insert(places).values({ name: "Avondale Shops", addressLine: "King George Rd", suburb: "Avondale", city: "Harare" } as any).returning();
    await db.insert(boardPlans).values([
      { hostId: "d1", title: "Coffee", startsAt: new Date(Date.now() + DAY), placeId: place.id, seats: 2 },
      { hostId: "d2", title: "Not mine", startsAt: new Date(Date.now() + 3600_000), placeId: place.id, seats: 2 },
    ]);
    const [room] = await db.insert(groups).values({ name: "Hikers", type: "community", ownerId: "d2" } as any).returning();
    await db.insert(groupMembers).values(["d1", "d2", "d3"].map((userId) => ({ groupId: room.id, userId })));
    const say = (userId: string) => db.insert(groupMessages).values({ groupId: room.id, userId, content: "hi" });
    await say("d2");
    expect((await today("d1")).tiles.map((t) => t.title)).toEqual(["Coffee"]);
    await say("d3");
    expect((await today("d1")).tiles.map((t) => [t.title, t.people])).toEqual([["Coffee", null], ["Hikers", 2]]);
    expect((await today("d4")).tiles).toEqual([]);
    await storage.blockUser("d1", "d3");
    expect((await today("d1")).tiles.map((t) => t.title)).toEqual(["Coffee"]);
  });
});
