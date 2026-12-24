// Friends, Chats and Lounge: the inbox, mute and archive, "say hi again",
// starters, five questions for two, and which rooms are alive
// (server/friends/{chats,chat-game,lounge}.ts).
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../../server/db";
import {
  blockedUsers, chatPrefs, directMessages, friendHi, friendPages, friendWaves, gameNights, groupMembers, groupMessages, groups, matches, roomHangouts, profiles } from "@shared/schema";
import { newSince, waitingFor } from "../../server/activity";
import { presentDirectMessages } from "../../server/dm-extras";
import { ensureFeedSchema } from "../../server/friends/feed";
import { ensurePlansSchema, postPlan, askToJoin } from "../../server/friends/board";
import { chatMuted, chatsPage, ensureChatsSchema, hiLater, setChat, starters } from "../../server/friends/chats";
import { answerGame, startGame } from "../../server/friends/chat-game";
import { friendsLounge } from "../../server/friends/lounge";
import { heartbeat } from "../../server/room-live";
import { DAY, addMember } from "./fixtures";

const HOUR = 3600_000;
const member = (id: string, fields = {}) => addMember(id, {
  displayName: id, lookingFor: "friends", isPublic: true, onboardingCompleted: true, moderationStatus: "active", location: "Avondale, Harare", coverPhotoUrl: `/x/${id}.jpg`, ...fields,
});
const members = (...ids: string[]) => Promise.all(ids.map((id) => member(id)));
const befriend = async (a: string, b: string, daysAgo = 0, kind = "friends") =>
  (await db.insert(matches).values({ user1Id: a, user2Id: b, status: "matched", kind, createdAt: new Date(Date.now() - daysAgo * DAY) }).returning())[0].id;
const say = (matchId: number, senderId: string, content: string, daysAgo = 0) =>
  db.insert(directMessages).values({ matchId, senderId, content, createdAt: new Date(Date.now() - daysAgo * DAY) });
const room = async (name: string, who: string[], fields: Partial<typeof groups.$inferInsert> = {}) => {
  const [g] = await db.insert(groups).values({ name, type: "lounge", ownerId: who[0], ...fields }).returning();
  if (who.length) await db.insert(groupMembers).values(who.map((userId) => ({ groupId: g.id, userId, nickname: userId, joinedAt: new Date(Date.now() - DAY) })));
  return g.id;
};
const post = (groupId: number, userId: string, content = "hello", contentType = "text") =>
  db.insert(groupMessages).values({ groupId, userId, nickname: userId, content, contentType });
const block = (a: string, b: string) => db.insert(blockedUsers).values({ blockerId: a, blockedId: b });

beforeAll(async () => {
  await ensureFeedSchema();
  await ensurePlansSchema();
  await ensureChatsSchema();
});

describe("the inbox", () => {
  it("holds friends, circles and plans in one list, and nothing from Love or the Lounge", async () => {
    await member("a1", { lookingFor: "both" });
    await members("a2", "a3", "a4");
    const dm = await befriend("a1", "a2");
    const love = await befriend("a1", "a3", 0, "love");
    await say(dm, "a2", "you coming?");
    await say(love, "a3", "hey you");
    const circle = await room("Sunday crew", ["a1", "a2", "a4"], { type: "circle", isEventChat: true });
    await post(circle, "a4", "", "image");
    await room("Football", ["a1", "a2"]);
    const { chats } = await chatsPage("a1");
    expect(chats.map((c) => c.key).sort()).toEqual([`dm-${dm}`, `room-${circle}`].sort());
    expect(chats.find((c) => c.kind === "friend")).toMatchObject({ name: "a2", unread: 1, last: { text: "you coming?", who: null } });
    expect(chats.find((c) => c.kind === "circle")).toMatchObject({ unread: 1, last: { text: "Photo", who: "a4" } });
    expect(chats.find((c) => c.kind === "circle")!.faces.map((f) => f.userId).sort()).toEqual(["a2", "a4"]);
    // The dot on Chats knows about both; the Lounge's no longer lights for a circle.
    expect(await waitingFor("a1")).toMatchObject({ friendChats: true, loveChats: true });
  });

  it("keeps old Love chats for someone who's only here for friends now", async () => {
    await members("b1", "b2");
    const love = await befriend("b1", "b2", 0, "love");
    expect((await chatsPage("b1")).chats.map((c) => c.key)).toEqual([`dm-${love}`]);
  });

  it("drops anyone across a block", async () => {
    await members("c1", "c2");
    await befriend("c1", "c2");
    await block("c2", "c1");
    expect((await chatsPage("c1")).chats).toEqual([]);
  });

  it("counts waves waiting for an answer", async () => {
    await members("d1", "d2", "d3");
    await db.insert(friendWaves).values([{ fromId: "d2", toId: "d1" }, { fromId: "d3", toId: "d1", answeredAt: new Date() }]);
    expect((await chatsPage("d1")).waves).toMatchObject({ count: 1, people: [{ userId: "d2" }] });
  });

  it("mutes, archives, and brings a chat back when something new arrives", async () => {
    await members("e1", "e2", "e3");
    const dm = await befriend("e1", "e2");
    await say(dm, "e2", "old", 1);
    const key = `dm-${dm}`;
    const mine = async () => (await chatsPage("e1")).chats.find((c) => c.key === key)!;
    await setChat("e1", key, { archived: true });
    expect(await mine()).toMatchObject({ archived: true, muted: false });
    await db.update(chatPrefs).set({ archivedAt: new Date(Date.now() - HOUR) }).where(eq(chatPrefs.chatKey, key));
    await say(dm, "e2", "new");
    expect(await mine()).toMatchObject({ archived: false, unread: 2 });
    // Muted chats stay put away.
    await setChat("e1", key, { muted: true });
    expect(await mine()).toMatchObject({ archived: true, muted: true });
    expect(await chatMuted("e1", dm)).toBe(true);
    expect(await chatMuted("e2", dm)).toBe(false);
    expect((await waitingFor("e1")).friendChats).toBe(false);
    await expect(setChat("e3", key, { muted: true })).rejects.toMatchObject({ status: 404 });
  });

  it("mutes a circle where the room keeps it, and never touches Lounge rooms", async () => {
    await members("f1", "f2");
    const circle = await room("Crew", ["f1", "f2"], { type: "circle", isEventChat: true });
    const lounge = await room("Music", ["f1", "f2"]);
    await setChat("f1", `room-${circle}`, { muted: true });
    const [m] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, circle), eq(groupMembers.userId, "f1")));
    expect(m.isMuted).toBe(true);
    await expect(setChat("f1", `room-${lounge}`, { muted: true })).rejects.toMatchObject({ status: 404 });
    await expect(setChat("f1", "room-x", { muted: true })).rejects.toMatchObject({ status: 404 });
  });
});

describe("say hi again", () => {
  it("suggests one quiet friend with a true reason, once a week, and 'not now' lasts a month", async () => {
    await members("g1", "g2", "g3", "g4");
    const quiet = await befriend("g1", "g2", 60);
    await say(quiet, "g2", "bye", 20);
    await befriend("g1", "g3", 40);
    const busy = await befriend("g1", "g4", 40);
    await say(busy, "g4", "hi", 1);
    await db.insert(friendPages).values([{ userId: "g1", upFor: ["braai"] }, { userId: "g3", upFor: ["braai", "coffee"] }]);
    // g3 comes first: there's something to say.
    expect((await chatsPage("g1")).hi).toMatchObject({ person: { userId: "g3" }, reason: "Both up for a braai" });
    expect((await chatsPage("g1")).hi?.person.userId).toBe("g3");
    await hiLater("g1", "g3");
    expect((await chatsPage("g1")).hi).toBeNull();
    const nextWeek = new Date(Date.now() + 8 * DAY);
    expect((await chatsPage("g1", nextWeek)).hi).toMatchObject({ person: { userId: "g2" }, reason: expect.stringMatching(/^You last talked on /) });
  });

  it("stops once they've talked, and doesn't move on to someone else that week", async () => {
    await members("h1", "h2", "h3");
    const one = await befriend("h1", "h2", 30);
    await befriend("h1", "h3", 40);
    expect((await chatsPage("h1")).hi?.person.userId).toBe("h2");
    await say(one, "h1", "hello again");
    expect((await chatsPage("h1")).hi).toBeNull();
    expect(await db.select().from(friendHi).where(eq(friendHi.userId, "h1"))).toHaveLength(1);
  });
});

describe("starters", () => {
  it("come from what both put on Friends, and always number three", async () => {
    await members("i1", "i2", "i3");
    const dm = await befriend("i1", "i2");
    expect(await starters("i1", dm)).toMatchObject({ shares: [], questions: { length: 3 } });
    await db.insert(friendPages).values([{ userId: "i1", upFor: ["football"] }, { userId: "i2", upFor: ["football"], prompts: [{ key: "ask", text: "my goats" }] }]);
    const s = await starters("i1", dm);
    expect(s.shares).toEqual(["Both up for watching football"]);
    expect(s.questions).toHaveLength(3);
    expect(s.questions[0]).toContain("my goats");
    await expect(starters("i3", dm)).rejects.toMatchObject({ status: 404 });
  });
});

describe("five questions for two", () => {
  const card = async (matchId: number, who: string) => {
    const rows = await db.select().from(directMessages).where(and(eq(directMessages.matchId, matchId), eq(directMessages.contentType, "game")));
    return (await presentDirectMessages(rows, who)).map((m) => m.game);
  };
  it("keeps answers hidden until both are in", async () => {
    await members("j1", "j2", "j3");
    const dm = await befriend("j1", "j2");
    const { gameId } = await startGame(dm, "j1");
    expect(await startGame(dm, "j2")).toEqual({ gameId, fresh: false });
    await expect(answerGame(gameId, "j1", [0, 0])).rejects.toMatchObject({ status: 400 });
    await expect(answerGame(gameId, "j1", [0, 0, 0, 0, 9])).rejects.toMatchObject({ status: 400 });
    await expect(answerGame(gameId, "j3", [0, 0, 0, 0, 0])).rejects.toMatchObject({ status: 404 });
    await answerGame(gameId, "j1", [0, 0, 0, 0, 0]);
    expect((await card(dm, "j2"))[0]).toMatchObject({ mine: null, theirsIn: true, theirs: null });
    expect(await answerGame(gameId, "j2", [0, 1, 0, 1, 0])).toMatchObject({ mine: [0, 1, 0, 1, 0], theirs: [0, 0, 0, 0, 0] });
    // Answers are final.
    expect(await answerGame(gameId, "j2", [1, 1, 1, 1, 1])).toMatchObject({ mine: [0, 1, 0, 1, 0] });
    expect((await card(dm, "j1"))[0]).toMatchObject({ theirs: [0, 1, 0, 1, 0] });
  });

  it("asks new questions next time, and is only for friends", async () => {
    await members("k1", "k2", "k3");
    const dm = await befriend("k1", "k2");
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { gameId, fresh } = await startGame(dm, "k1");
      expect(fresh).toBe(true);
      await answerGame(gameId, "k1", [0, 0, 0, 0, 0]);
      seen.push(...(await answerGame(gameId, "k2", [0, 0, 0, 0, 0])).questions.map((q) => q.text));
    }
    expect(new Set(seen).size).toBe(15);
    await expect(startGame(await befriend("k1", "k3", 0, "love"), "k1")).rejects.toMatchObject({ status: 404 });
  });
});

describe("a plan made in a chat", () => {
  it("shows in the chat, and says where each of them stands", async () => {
    await members("l1", "l2", "l3");
    const dm = await befriend("l1", "l2");
    const other = await befriend("l1", "l3");
    const plan = { title: "Coffee", startsAt: new Date(Date.now() + DAY).toISOString(), seats: 1, audience: "invited", invite: ["l2"], placeText: "Avondale" };
    const p = await postPlan("l1", { ...plan, matchId: dm });
    if ("error" in p) throw new Error(p.message);
    const card = async (who: string) => (await presentDirectMessages(await db.select().from(directMessages).where(eq(directMessages.matchId, dm)), who))[0];
    expect((await card("l2")).invite).toMatchObject({ id: p.id, state: "invited", join: "in" });
    await askToJoin(p.id, "l2");
    expect((await card("l2")).invite).toMatchObject({ state: "going", join: null });
    expect((await card("l1")).invite).toMatchObject({ state: "mine" });
    // Only in the chat of someone who was asked.
    await postPlan("l1", { ...plan, title: "Lunch", matchId: other });
    expect(await db.select().from(directMessages).where(eq(directMessages.matchId, other))).toHaveLength(0);
  });
});

describe("the Lounge on Friends", () => {
  it("calls a room live only when two or more are there, with a true count", async () => {
    await members("m1", "m2", "m3", "m4");
    const talking = await room("Talking", ["m2", "m3"]);
    const alone = await room("Alone", ["m2"]);
    const hidden = await room("Hidden", ["m2", "m3"], { privacyMode: "invite-only" });
    const here = await room("Here", ["m2", "m3", "m4"]);
    const old = await room("Old", ["m2", "m3"]);
    for (const r of [talking, hidden]) { await post(r, "m2"); await post(r, "m3"); await post(r, "m3"); }
    await post(alone, "m2"); await post(alone, "m2");
    await post(old, "m2"); await post(old, "m3");
    await db.update(groupMessages).set({ createdAt: new Date(Date.now() - 2 * HOUR) }).where(eq(groupMessages.groupId, old));
    for (const u of ["m2", "m3", "m4"]) heartbeat(here, u, u, undefined);
    const got = (await friendsLounge("m1")).live.filter((r) => [talking, alone, hidden, here, old].includes(r.groupId));
    expect(got.map((r) => [r.groupId, r.here, r.talking])).toEqual([[here, 3, 0], [talking, 0, 2]]);
    await block("m1", "m3");
    expect((await friendsLounge("m1")).live.filter((r) => [talking, here].includes(r.groupId)).map((r) => [r.groupId, r.here])).toEqual([[here, 2]]);
  });

  it("shows an outsider only their own friends' faces, and people in the room everyone's", async () => {
    await members("q1", "q2", "q3");
    await db.update(profiles).set({ coverPhotoUrl: "/m/q.jpg", isPublic: true }).where(inArray(profiles.userId, ["q2", "q3"]));
    await befriend("q1", "q2");
    const r = await room("Porch", ["q2", "q3"]);
    await post(r, "q2"); await post(r, "q3");
    const seen = async () => { const l = (await friendsLounge("q1")).live.find((x) => x.groupId === r)!; return [l.talking, l.faces.map((f) => f.userId).sort()]; };
    expect(await seen()).toEqual([2, ["q2"]]);
    await db.insert(groupMembers).values({ groupId: r, userId: "q1", nickname: "q1" });
    expect(await seen()).toEqual([2, ["q2", "q3"]]);
  });

  it("names friends, never matches, and never says a circle", async () => {
    await member("n1", { lookingFor: "both" });
    await members("n2", "n3");
    await befriend("n1", "n2");
    await befriend("n1", "n3", 0, "love");
    const r = await room("Books", ["n2", "n3"]);
    await room("Crew", ["n1", "n2"], { type: "circle", isEventChat: true });
    expect((await friendsLounge("n1")).friends).toMatchObject([{ groupId: r, friends: ["n2"] }]);
  });

  it("shows where people are meeting only to people in the room", async () => {
    await members("o1", "o2");
    const mine = await room("Mine", ["o1", "o2"]);
    const theirs = await room("Theirs", ["o2"]);
    const at = new Date(Date.now() + 2 * HOUR);
    await db.insert(roomHangouts).values([mine, theirs].map((groupId) => ({ groupId, hostId: "o2", place: "Avondale Shops", startsAt: at })));
    await db.insert(gameNights).values([{ groupId: theirs, hostId: "o2", kind: "quiz", startsAt: at }, { groupId: mine, hostId: "o2", kind: "quiz", startsAt: new Date(Date.now() + 30 * HOUR) }]);
    const soon = (await friendsLounge("o1")).later;
    expect(soon.map((l) => [l.kind, l.groupId]).sort()).toEqual([["game", theirs], ["hangout", mine]].sort());
  });
});

it("a circle's messages light Chats, not the Lounge", async () => {
  await members("p1", "p2");
  const { markSeen } = await import("../../server/activity");
  await markSeen("p1", "lounge");
  const circle = await room("Crew", ["p1", "p2"], { type: "circle", isEventChat: true });
  await db.insert(groupMessages).values({ groupId: circle, userId: "p2", nickname: "p2", content: "hey", createdAt: new Date(Date.now() + 5000) });
  expect((await newSince("p1")).lounge).toBe(false);
  expect((await waitingFor("p1")).friendChats).toBe(true);
});
