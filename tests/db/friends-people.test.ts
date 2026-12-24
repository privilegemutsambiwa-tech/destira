// Waves with words, the People page and Friends pages: who sees whom, and why
// (server/friends/waves.ts, people.ts, pages.ts).
import { beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import { directMessages, friendPasses, friendWaves, matches } from "@shared/schema";
import { WAVES_PER_DAY, waveTopics } from "@shared/friends-feed";
import { harareDay } from "@shared/friend-questions";
import { createPost, ensureFeedSchema, feed, removeReported, reportedContent } from "../../server/friends/feed";
import { answerToday } from "../../server/friends/question";
import { friendPage, saveCover, savePage } from "../../server/friends/pages";
import { peoplePage } from "../../server/friends/people";
import { wave } from "../../server/friends/waves";
import { waitingFor } from "../../server/activity";
import { addMember } from "./fixtures";

const member = (id: string, fields = {}) => addMember(id, {
  displayName: id, lookingFor: "friends", isPublic: true, onboardingCompleted: true, moderationStatus: "active", location: `${id}ville`, dateOfBirth: "1995-01-01", ...fields,
});
const members = (...ids: string[]) => Promise.all(ids.map((id) => member(id)));
const befriend = (a: string, b: string) => db.insert(matches).values({ user1Id: a, user2Id: b, status: "matched", kind: "friends" });
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => e.status);
const waveRow = async (from: string, to: string) => (await db.select().from(friendWaves).where(and(eq(friendWaves.fromId, from), eq(friendWaves.toId, to))))[0];
const age = (from: string, to: string, days: number) => db.update(friendWaves).set({ createdAt: new Date(Date.now() - days * 86_400_000) })
  .where(and(eq(friendWaves.fromId, from), eq(friendWaves.toId, to)));
const rowOf = async (me: string, them: string, filter = {}) => {
  const hits = (await peoplePage(me, filter)).rows.flatMap((r) => r.people.filter((p) => p.userId === them).map((p) => ({ key: r.key, ...p })));
  expect(hits.length).toBeLessThanOrEqual(1);
  return hits[0];
};

beforeAll(async () => { await ensureFeedSchema(); });

describe("waves with words", () => {
  it("opens the chat with what each said, unread only for the one who waved first", async () => {
    await members("wa", "wb");
    await savePage("wb", { line: "Always down for a road trip" });
    await wave("wa", "wb", { body: "Count me in", about: { kind: "line", id: null } });
    const seen = await rowOf("wb", "wa");
    expect(seen).toMatchObject({ key: "waved", relation: "waved_at_you", wave: { body: "Count me in", about: "About your line: Always down for a road trip" } });
    const out = await wave("wb", "wa", { body: "Saturday?" });
    expect(out.status).toBe("friends");
    const said = await db.select().from(directMessages).where(eq(directMessages.matchId, (out as any).matchId)).orderBy(asc(directMessages.createdAt));
    expect(said.map((m) => [m.senderId, m.content])).toEqual([["wa", "Count me in"], ["wb", "Saturday?"]]);
    expect((await waitingFor("wa")).friendChats).toBe(true);
    expect((await waitingFor("wb")).friendChats).toBe(false);
  });

  it("makes one friendship when both wave at the same moment", async () => {
    await members("ra", "rb");
    const outs = await Promise.all([wave("ra", "rb"), wave("rb", "ra")]);
    expect(outs.map((o) => o.status).sort()).toEqual(["friends", "waved"]);
    expect(await db.select().from(matches).where(sql`${matches.user1Id} IN ('ra','rb')`)).toHaveLength(1);
  });

  it("keeps numbers and money asks out, and never quotes what they didn't say", async () => {
    await members("na", "nb", "nc");
    expect(await status(wave("na", "nb", { body: "call me on 0771234567" }))).toBe(400);
    expect(await status(wave("na", "nb", { body: "x".repeat(141) }))).toBe(400);
    expect(await waveRow("na", "nb")).toBeUndefined();
    const secret = await createPost("nb", { body: "only friends see this", audience: "friends" });
    const other = await createPost("nc", { body: "someone else's words" });
    await wave("na", "nb", { body: "hi", about: { kind: "post", id: secret.id, text: "made up" } });
    expect((await waveRow("na", "nb")).about).toBeNull();
    await wave("nc", "nb", { about: { kind: "post", id: other.id } });
    expect((await waveRow("nc", "nb")).about).toBeNull();
  });

  it("can't be sent again for 30 days, and a spent wave can't make a new friendship", async () => {
    await members("ta", "tb");
    await wave("ta", "tb", { body: "first" });
    await wave("ta", "tb", { body: "second" });
    expect((await waveRow("ta", "tb")).body).toBe("first");
    expect((await friendPage("ta", "tb")).relation).toBe("waved");
    expect(await rowOf("ta", "tb")).toBeUndefined();
    await age("ta", "tb", 31);
    expect((await friendPage("ta", "tb")).relation).toBe("none");
    expect(await rowOf("ta", "tb")).toBeDefined();
    await wave("ta", "tb", { body: "second" });
    expect((await waveRow("ta", "tb")).body).toBe("second");

    const { matchId } = (await wave("tb", "ta")) as { matchId: number };
    await storage.unmatch(matchId);
    await age("ta", "tb", 40); await age("tb", "ta", 40);
    expect((await wave("ta", "tb")).status).toBe("waved"); // tb's old wave doesn't say yes for them
    expect((await waitingFor("tb")).waves).toBe(true);
    expect((await rowOf("tb", "ta"))?.key).toBe("waved");
  });

  it("stops at a day's worth, but you can always wave back", async () => {
    const them = Array.from({ length: WAVES_PER_DAY + 1 }, (_, i) => `lim${i}`);
    await members("limme", "limback", ...them);
    for (const id of them.slice(0, WAVES_PER_DAY)) await wave("limme", id);
    expect(await status(wave("limme", them[WAVES_PER_DAY]))).toBe(429);
    await wave("limback", "limme");
    expect((await wave("limme", "limback")).status).toBe("friends");
  });

  it("never crosses a block, or reaches someone who isn't on Friends", async () => {
    await members("xa", "xb");
    await member("xlove", { lookingFor: "love" });
    await wave("xa", "xb");
    await storage.blockUser("xb", "xa");
    expect(await rowOf("xb", "xa")).toBeUndefined();
    expect(await rowOf("xa", "xb")).toBeUndefined();
    expect(await status(wave("xb", "xa"))).toBe(403);
    expect(await status(wave("xa", "xlove"))).toBe(403);
    expect(await status(peoplePage("xlove"))).toBe(403);
  });
});

describe("the People page", () => {
  it("puts each person in one row, with a true reason and nothing from dating", async () => {
    await members("p1", "p2", "p3", "p4", "p5", "phide");
    await db.execute(sql`UPDATE profiles SET location = 'Avondale, Harare' WHERE user_id IN ('p1', 'p5')`);
    await db.execute(sql`UPDATE profiles SET is_public = false WHERE user_id = 'phide'`);
    await answerToday("p1", { day: harareDay(), choice: 1 });
    await answerToday("p2", { day: harareDay(), choice: 1 });
    await befriend("p1", "p3"); await befriend("p3", "p4");
    expect(await rowOf("p1", "p2")).toMatchObject({ key: "same", reason: expect.stringMatching(/^You both said /) });
    expect(await rowOf("p1", "p4")).toMatchObject({ key: "mutual", reason: "Friends with p3" });
    expect((await rowOf("p1", "p5"))!.key).toBe("near");
    for (const gone of ["p1", "p3", "phide"]) expect(await rowOf("p1", gone), gone).toBeUndefined();
    expect(Object.keys((await rowOf("p1", "p5"))!).sort()).toEqual(["area", "isVerified", "key", "name", "photoUrl", "reason", "relation", "userId", "wave"]);
    await storage.blockUser("p4", "p1");
    expect(await rowOf("p1", "p4")).toBeUndefined();
  });

  it("doesn't name a friend who has left Friends", async () => {
    await members("f1", "f2", "f3");
    await befriend("f1", "f2"); await befriend("f2", "f3");
    await db.execute(sql`UPDATE profiles SET looking_for = 'love' WHERE user_id = 'f2'`);
    expect((await rowOf("f1", "f3"))!.reason).toBeNull();
  });

  it("filters by area and by what they're up for", async () => {
    await members("g1", "g2", "g3");
    await savePage("g2", { upFor: ["braai", "nonsense"] });
    expect((await friendPage("g1", "g2")).upFor).toEqual(["braai"]);
    expect(await rowOf("g1", "g2", { upFor: "braai" })).toMatchObject({ key: "results", reason: "Up for a braai" });
    expect(await rowOf("g1", "g3", { upFor: "braai" })).toBeUndefined();
    expect(await rowOf("g1", "g3", { area: "G3VILLE" })).toBeDefined();
    expect(await rowOf("g1", "g2", { area: "g3ville" })).toBeUndefined();
  });

  it("keeps a wave you said not now to off the page", async () => {
    await members("q1", "q2");
    await wave("q2", "q1");
    await db.insert(friendPasses).values({ userId: "q1", targetId: "q2" });
    expect(await rowOf("q1", "q2")).toBeUndefined();
    expect((await waitingFor("q1")).waves).toBe(false);
  });
});

describe("a Friends page", () => {
  it("changes only the part you save, and keeps the rules", async () => {
    await members("e1", "e2");
    await savePage("e1", { line: "Hello", taken: true });
    await savePage("e1", { prompts: [{ key: "ask", text: " The  Nyanga trip " }, { key: "made-up", text: "no" }] });
    const page = await friendPage("e2", "e1");
    expect(page).toMatchObject({ line: "Hello", taken: true, prompts: [{ key: "ask", text: "The Nyanga trip" }] });
    expect(waveTopics(page).map((t) => t.kind)).toEqual(["prompt", "line"]);
    expect(await status(savePage("e1", { prompts: [{ key: "ask", text: "app me on 0771234567" }] }))).toBe(400);
    expect(await status(savePage("e1", { prompts: ["ask", "saturday", "always", "area"].map((key) => ({ key, text: "x" })) }))).toBe(400);
    expect((await friendPage("e1", "e1")).prompts).toHaveLength(1);
  });

  it("shows only photos and words this viewer may see", async () => {
    await members("h1", "h2", "h3");
    await befriend("h1", "h2");
    const photo = (n: string) => ({ url: `/uploads/${n}.webp`, thumb: `/uploads/${n}-s.webp`, width: 10, height: 10 });
    await createPost("h1", { body: "for all", photos: [photo("open")] });
    await createPost("h1", { body: "for friends", audience: "friends", photos: [photo("private")] });
    expect((await friendPage("h2", "h1")).photos).toHaveLength(2);
    const stranger = await friendPage("h3", "h1");
    expect(stranger.photos.map((p) => p.url)).toEqual(["/uploads/open.webp"]);
    expect(stranger.latestPost?.text).toBe("for all");
  });

  it("lets the team see and clear only what was reported", async () => {
    await members("m1", "m2", "m3");
    await wave("m1", "m2", { body: "rude words" });
    const w = await waveRow("m1", "m2");
    expect(await reportedContent("friend_wave", String(w.id), { subjectId: "m1", reporterId: "m2" })).toBe("rude words");
    expect(await reportedContent("friend_wave", String(w.id), { subjectId: "m1", reporterId: "m3" })).toBeNull();
    expect(await removeReported("friend_wave", String(w.id), { subjectId: "m1", reporterId: "m3" })).toBe(false);
    expect(await removeReported("friend_wave", String(w.id), { subjectId: "m1", reporterId: "m2" })).toBe(true);
    expect((await waveRow("m1", "m2")).body).toBeNull();
    await savePage("m1", { line: "bad line" });
    await saveCover("m1", { url: "/uploads/c.webp", thumb: "/uploads/c-s.webp", width: 1, height: 1 });
    expect(await reportedContent("friend_page", "m1", { subjectId: "m1", reporterId: "m2" })).toContain("bad line");
    await removeReported("friend_page", "m1", { subjectId: "m1", reporterId: "m2" });
    expect(await friendPage("m2", "m1")).toMatchObject({ line: null, cover: null });
  });
});

it("start-up upgrades the tables from the last version", async () => {
  await members("u1", "u2", "u3");
  await db.execute(sql`ALTER TABLE friend_waves DROP COLUMN body, DROP COLUMN about, DROP COLUMN answered_at`);
  await db.execute(sql`ALTER TABLE friend_pages DROP COLUMN prompts, DROP COLUMN up_for, DROP COLUMN cover`);
  await db.execute(sql`INSERT INTO friend_waves (from_id, to_id) VALUES ('u1', 'u2'), ('u2', 'u1'), ('u3', 'u1')`);
  await ensureFeedSchema();
  await ensureFeedSchema();
  expect((await waveRow("u1", "u2")).answeredAt).not.toBeNull();
  expect((await waveRow("u3", "u1")).answeredAt).toBeNull();
  expect((await feed("u1")).posts).toBeDefined();
});
