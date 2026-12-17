// Getting people talking (server/room-welcome.ts): join lines, and Destira's
// question for open rooms that have gone quiet.
import { describe, expect, it } from "vitest";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import { announceJoin, roomsDueAStarter, runRoomStarterSweep } from "../../server/room-welcome";
import { loungeRoomRows } from "../../server/lounge-extras";
import { postingState } from "../../server/lounge-moderation";
import { groupMessages, groups } from "@shared/schema";
import { and, eq, sql } from "drizzle-orm";
import { addMember } from "./fixtures";

const HOUR = 3600e3;
async function room(owner: string, name: string, members: string[], privacyMode = "open") {
  await addMember(owner);
  const g = await storage.createGroupFull({ name, description: "", type: "interest", ownerId: owner, privacyMode });
  await storage.joinGroup(g.id, owner, owner);
  for (const m of members) {
    await addMember(m);
    await storage.joinGroup(g.id, m, m);
  }
  return g;
}
/** Moves a room's whole history back in time. */
async function age(groupId: number, hours: number) {
  await db.update(groupMessages).set({ createdAt: sql`${groupMessages.createdAt} - make_interval(hours => ${hours})` }).where(eq(groupMessages.groupId, groupId));
  await db.update(groups).set({ createdAt: new Date(Date.now() - hours * HOUR - HOUR) }).where(eq(groups.id, groupId));
}
// 12:00 in Harare today (the sweep compares against messages written now).
const at = (utcHour: number) => { const d = new Date(); d.setUTCHours(utcHour, 0, 0, 0); return d; };
const NOON = at(10);

describe("someone joining", () => {
  it("leaves a line in the chat that isn't a preview, unread, or their first message", async () => {
    const g = await room("wj-owner", "Join line room", []);
    await storage.sendGroupMessage(g.id, "wj-owner", "Owner", "Hello room");
    await addMember("wj-new");
    await storage.joinGroup(g.id, "wj-new", "Tendai");
    await announceJoin(g.id, "wj-new", "Tendai");
    const msgs = await storage.getVisibleGroupMessages(g.id, "wj-owner", 50);
    expect(msgs.at(-1)).toMatchObject({ contentType: "system", content: "Tendai joined", userId: "wj-new" });

    const [row] = await loungeRoomRows("wj-owner", [g] as any);
    expect(row.lastMessage).toBe("Hello room");
    const [mine] = await loungeRoomRows("wj-new", [g] as any);
    expect(mine.unreadCount).toBe(0);

    const member = (await storage.getGroupMembers(g.id)).find((m) => m.userId === "wj-new")!;
    expect((await postingState(g, member)).hasPosted).toBe(false);
    await storage.sendGroupMessage(g.id, "wj-new", "Tendai", "Hi all");
    expect((await postingState(g, member)).hasPosted).toBe(true);
  });
});

describe("a question for a quiet room", () => {
  it("goes to open rooms of 3+ that have been quiet a day, not too often, in the daytime", async () => {
    const quiet = await room("ws-a", "Quiet room", ["ws-b", "ws-c"]);
    const busy = await room("ws-d", "Busy room", ["ws-e", "ws-f"]);
    const small = await room("ws-g", "Small room", ["ws-h"]);
    const hidden = await room("ws-i", "Invite room", ["ws-j", "ws-k"], "invite-only");
    for (const g of [quiet, busy, small, hidden]) await storage.sendGroupMessage(g.id, g.ownerId!, "x", "hello");
    for (const g of [quiet, small, hidden]) await age(g.id, 30);

    const due = (await roomsDueAStarter(NOON)).map((d) => d.groupId);
    expect(due).toContain(quiet.id);
    expect(due).not.toContain(busy.id);
    expect(due).not.toContain(small.id);
    expect(due).not.toContain(hidden.id);

    // At night, nothing is sent.
    expect(await runRoomStarterSweep(at(20))).toBe(0);
    expect(await runRoomStarterSweep(NOON)).toBeGreaterThan(0);
    const [prompt] = await db.select().from(groupMessages).where(and(eq(groupMessages.groupId, quiet.id), eq(groupMessages.contentType, "prompt")));
    expect(prompt).toMatchObject({ userId: "destira-system", nickname: "Destira" });
    expect(prompt.content.length).toBeGreaterThan(10);
    // Just asked: not again for a while, even though nobody answered.
    expect((await roomsDueAStarter(new Date(NOON.getTime() + 24 * HOUR))).map((d) => d.groupId)).not.toContain(quiet.id);
  });
});
