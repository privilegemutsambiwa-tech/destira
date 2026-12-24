// The room's games table and today's five (server/room-games/).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import { answer, sit, start } from "../../server/room-games/engine";
import { askIdea, callTheRoom, cardForMessage, ensureRoomGamesSchema, forgetTables, openTable, stopTable, sweepTables, tableInMemory, weekBoard } from "../../server/room-games";
import { answerDaily, dailyQuizFor, nextDaily, questionsFor } from "../../server/room-games/daily";
import { groupMembers, groupMessages, roomGames, roomGameScores, twinNotifications } from "@shared/schema";
import { addMember, DAY } from "./fixtures";

async function room(ids: string[]) {
  for (const id of ids) await addMember(id);
  const g = await storage.createGroupFull({ name: `Room ${ids[0]}`, description: "", type: "interest", ownerId: ids[0], privacyMode: "open" });
  for (const id of ids) await storage.joinGroup(g.id, id, id);
  return g.id;
}
const until = async (ok: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 80; i++) {
    if (await ok()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("never happened");
};
/** 10:00 in Harare on day n. */
const at = (n: number, ms = 0) => n * DAY + 8 * 3600e3 + ms;

beforeAll(() => ensureRoomGamesSchema());
afterAll(() => forgetTables());

describe("one table per room", () => {
  it("opens once, with one chat card, however many people tap at once", async () => {
    const g = await room(["rg-a", "rg-b", "rg-c"]);
    const got = await Promise.all(["rg-a", "rg-b", "rg-c"].map((u) => openTable(g, u, "quiz")));
    expect(new Set(got.map((x) => x.id)).size).toBe(1);
    expect(got.filter((x) => x.fresh)).toHaveLength(1);
    expect(await db.select().from(groupMessages).where(and(eq(groupMessages.groupId, g), eq(groupMessages.contentType, "game")))).toHaveLength(1);
    // Asking for another game while someone is there doesn't pull it from under them.
    const t = (await tableInMemory(got[0].id))!;
    sit(t, { id: "rg-a", name: "rg-a" }, Date.now());
    expect(await openTable(g, "rg-b", "same_mind")).toEqual({ id: t.id, fresh: false });
    expect(t.kind).toBe("quiz");
  });

  it("is for members only", async () => {
    const g = await room(["rm-a"]);
    await addMember("rm-x");
    await expect(openTable(g, "rm-x", "quiz")).rejects.toThrow(/Join the room/);
  });

  it("carries on after a restart, answers and scores kept", async () => {
    const g = await room(["rr-a", "rr-b"]);
    const { id } = await openTable(g, "rr-a", "quiz");
    const t = (await tableInMemory(id))!;
    sit(t, { id: "rr-b", name: "rr-b" }, Date.now());
    start(t, Date.now());
    // The seats stay warm as phones would keep them.
    const warm = setInterval(() => ["rr-a", "rr-b"].forEach((u) => sit(t, { id: u, name: u }, Date.now())), 500);
    await until(() => t.phase === "ask");
    clearInterval(warm);
    answer(t, "rr-a", 0, (t.rounds[0] as any).correct, Date.now());
    await until(async () => ((await db.select().from(roomGames).where(eq(roomGames.id, id)))[0].state as any).phase === "ask");
    await db.update(roomGames).set({ state: t }).where(eq(roomGames.id, id));
    forgetTables();
    const back = (await tableInMemory(id))!;
    expect(back).not.toBe(t);
    expect(back).toMatchObject({ phase: "ask", round: 0, answers: { "rr-a": { v: (t.rounds[0] as any).correct } } });
  });

  it("closes what nobody came back to, and the card says how it went", async () => {
    const g = await room(["rc-a"]);
    const { id } = await openTable(g, "rc-a", "quiz");
    const [row] = await db.select().from(roomGames).where(eq(roomGames.id, id));
    expect(await cardForMessage(row.messageId!, "rc-a")).toMatchObject({ id, open: true, playing: 1, status: "Waiting to start" });
    forgetTables();
    await db.update(roomGames).set({ state: { ...(row.state as object), last: "rc-a won Quiz with 300" }, updatedAt: new Date(Date.now() - 3600e3) }).where(eq(roomGames.id, id));
    await sweepTables();
    expect(await cardForMessage(row.messageId!, "rc-a")).toMatchObject({ open: false, last: "rc-a won Quiz with 300" });
    // The next game is a new table with a new card.
    expect(await openTable(g, "rc-a", "quiz")).toMatchObject({ fresh: true });
    // A game from before tables existed.
    expect(await cardForMessage(987654, "rc-a")).toMatchObject({ id: null, open: false });
  });

  it("can be ended by whoever started it or a room admin, seated or not, and nobody else", async () => {
    const g = await room(["rs-a", "rs-b", "rs-c"]);
    await db.update(groupMembers).set({ role: "admin" }).where(and(eq(groupMembers.groupId, g), eq(groupMembers.userId, "rs-c")));
    const { id } = await openTable(g, "rs-b", "quiz");
    const [row] = await db.select().from(roomGames).where(eq(roomGames.id, id));
    expect((await cardForMessage(row.messageId!, "rs-b")).canEnd).toBe(true);
    expect((await cardForMessage(row.messageId!, "rs-a")).canEnd).toBe(false);
    await expect(stopTable(id, "rs-a")).rejects.toThrow(/Only whoever started/);
    await stopTable(id, "rs-b");
    expect(await tableInMemory(id)).toBeNull();
    expect(await cardForMessage(row.messageId!, "rs-b")).toMatchObject({ open: false, canEnd: false, last: "rs-b ended the game" });
    await stopTable(id, "rs-b"); // pressed twice
    const again = await openTable(g, "rs-a", "quiz");
    expect(again.fresh).toBe(true);
    await stopTable(again.id, "rs-c");
    expect(await tableInMemory(again.id)).toBeNull();
  });

  it("tells the room once, in the daytime, and never the muted", async () => {
    const g = await room(["rn-a", "rn-b", "rn-c"]);
    await db.update(groupMembers).set({ isMuted: true }).where(and(eq(groupMembers.groupId, g), eq(groupMembers.userId, "rn-c")));
    const { id } = await openTable(g, "rn-a", "quiz");
    const noon = new Date(Date.now()); noon.setUTCHours(10, 0, 0, 0);
    const night = new Date(noon); night.setUTCHours(20);
    expect(await callTheRoom(id, night)).toBe(0);
    expect(await callTheRoom(id, noon)).toBe(1);
    const told = await db.select({ u: twinNotifications.userId }).from(twinNotifications).where(eq(twinNotifications.type, "room_game"));
    expect(told.map((r) => r.u)).toEqual(["rn-b"]);
    // Another table within three hours stays quiet.
    forgetTables();
    await db.update(roomGames).set({ status: "closed", createdAt: noon }).where(eq(roomGames.id, id));
    expect(await callTheRoom((await openTable(g, "rn-b", "quiz")).id, noon)).toBe(0);
  });
});

it("adds up the week for people still in the room", async () => {
  const g = await room(["rw-a", "rw-b", "rw-c"]);
  const row = (userId: string, match: number, points: number, daysAgo = 0) => ({ gameId: 5000 + g, match, groupId: g, userId, kind: "quiz", points, createdAt: new Date(Date.now() - daysAgo * DAY) });
  await db.insert(roomGameScores).values([row("rw-a", 1, 200), row("rw-a", 2, 100), row("rw-b", 1, 300), row("rw-c", 1, 900), row("rw-b", 3, 999, 8)]);
  await db.delete(groupMembers).where(and(eq(groupMembers.groupId, g), eq(groupMembers.userId, "rw-c")));
  const board = await weekBoard(g);
  expect(board.map((r) => [r.points, r.place])).toEqual([[300, 1], [300, 1]]);
});

it("offers a question the room hasn't had", async () => {
  const g = await room(["ri-a"]);
  const first = await askIdea(g);
  await storage.createPoll(g, "ri-a", "Would you rather", [first.a, first.b], false);
  for (let i = 0; i < 12; i++) expect((await askIdea(g)).a).not.toBe(first.a);
});

describe("today's five", () => {
  const N = 21_000;
  const finish = async (u: string, n: number, right: number) => {
    for (let i = 0; i < 5; i++) {
      const q: any = await nextDaily(u, at(n, i * 5_000));
      expect(q.index).toBe(i);
      expect(JSON.stringify(q)).not.toContain("correct");
      const c = questionsFor(n)[i].correct;
      await answerDaily(u, i, i < right ? c : (c + 1) % 4, at(n, i * 5_000 + 1_000));
    }
  };

  it("is one try, ranked in the room, with a streak that survives until tomorrow ends", async () => {
    const g = await room(["dq-a", "dq-b"]);
    await finish("dq-a", N, 5);
    await finish("dq-b", N, 3);
    expect(await nextDaily("dq-a", at(N, 60_000))).toMatchObject({ error: 409 });
    expect(await answerDaily("dq-a", 5, 0, at(N, 60_000))).toMatchObject({ error: 409 });
    const v = await dailyQuizFor("dq-a", g, at(N, 60_000));
    expect(v).toMatchObject({ done: true, marks: [true, true, true, true, true], streak: 1 });
    expect(v.board.map((r) => [r.id, r.place])).toEqual([["dq-a", 1], ["dq-b", 2]]);
    await finish("dq-a", N + 1, 1);
    expect(await dailyQuizFor("dq-a", g, at(N + 2))).toMatchObject({ done: false, answered: 0, streak: 2, board: [] });
    expect((await dailyQuizFor("dq-a", g, at(N + 3))).streak).toBe(0);
  });

  it("turns over at midnight in Harare, and a question left open is a miss", async () => {
    await addMember("dq-m");
    const midnight = N * DAY - 2 * 3600e3;
    expect((await dailyQuizFor("dq-m", null, midnight - 1)).day).not.toBe((await dailyQuizFor("dq-m", null, midnight)).day);
    await nextDaily("dq-m", at(N));
    // Opened again in time: same question, same clock.
    expect(await nextDaily("dq-m", at(N, 5_000))).toMatchObject({ index: 0, startsAt: at(N) });
    expect(await nextDaily("dq-m", at(N, 60_000))).toMatchObject({ index: 1 });
    // A right answer long after the clock is still a miss.
    expect(await answerDaily("dq-m", 1, questionsFor(N)[1].correct, at(N, 160_000))).toMatchObject({ points: 0 });
  });
});
