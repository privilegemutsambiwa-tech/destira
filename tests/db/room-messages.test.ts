// A room's chat (storage.getVisibleGroupMessages, the Lounge list's
// loungeRoomRows): the newest messages first, older pages on request, what
// came before you joined in open rooms only, and previews and unread counts
// that start when you joined.
import { describe, expect, it } from "vitest";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import { loungeRoomRows } from "../../server/lounge-extras";
import { groupMembers } from "@shared/schema";
import { and, eq } from "drizzle-orm";
import { addMember } from "./fixtures";

async function room(owner: string, name: string, privacyMode = "open") {
  await addMember(owner);
  const group = await storage.createGroupFull({ name, description: "", type: "interest", ownerId: owner, privacyMode });
  await storage.joinGroup(group.id, owner, owner);
  return group;
}
async function say(groupId: number, userId: string, n: number, from = 1) {
  for (let i = from; i < from + n; i++) await storage.sendGroupMessage(groupId, userId, userId, `message ${i}`);
}
const texts = (ms: { content: string }[]) => ms.map((m) => m.content);

describe("a room's messages", () => {
  it("are the newest ones, oldest first, even past the limit", async () => {
    const g = await room("rm-a", "Busy room");
    await say(g.id, "rm-a", 8);
    expect(texts(await storage.getVisibleGroupMessages(g.id, "rm-a", 5))).toEqual(["message 4", "message 5", "message 6", "message 7", "message 8"]);
  });

  it("page back from a message, a page at a time", async () => {
    const g = await room("rm-b", "Paging room");
    await say(g.id, "rm-b", 8);
    const newest = await storage.getVisibleGroupMessages(g.id, "rm-b", 3);
    const page = await storage.getVisibleGroupMessages(g.id, "rm-b", 3, newest[0].id);
    expect(texts(page)).toEqual(["message 3", "message 4", "message 5"]);
    const rest = await storage.getVisibleGroupMessages(g.id, "rm-b", 3, page[0].id);
    expect(texts(rest)).toEqual(["message 1", "message 2"]);
  });

  it("include what was said before you joined, in an open room only", async () => {
    const open = await room("rm-c", "Open room");
    const closed = await room("rm-d", "Invite room", "invite-only");
    await say(open.id, "rm-c", 3);
    await say(closed.id, "rm-d", 3);
    await addMember("rm-new");
    await storage.joinGroup(open.id, "rm-new", "New");
    await storage.joinGroup(closed.id, "rm-new", "New");
    await say(open.id, "rm-c", 1, 4);
    await say(closed.id, "rm-d", 1, 4);
    expect(texts(await storage.getVisibleGroupMessages(open.id, "rm-new", 50))).toEqual(["message 1", "message 2", "message 3", "message 4"]);
    expect(texts(await storage.getVisibleGroupMessages(closed.id, "rm-new", 50))).toEqual(["message 4"]);
    // Not a member: nothing.
    await addMember("rm-out");
    expect(await storage.getVisibleGroupMessages(open.id, "rm-out", 50)).toEqual([]);
  });
});

describe("the Lounge list", () => {
  it("counts members, and previews and unread counts start when you joined", async () => {
    const g = await room("rl-a", "List room");
    const other = await room("rl-b", "Not mine");
    await say(g.id, "rl-a", 2);
    await addMember("rl-me");
    await storage.joinGroup(g.id, "rl-me", "Me");
    await say(g.id, "rl-a", 3, 3);
    const msgs = await storage.getVisibleGroupMessages(g.id, "rl-me", 50);
    // Read up to message 3.
    await db.update(groupMembers).set({ lastSeenMessageId: msgs[2].id })
      .where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, "rl-me")));
    await db.update(groupMembers).set({ nickname: "Owner renamed" })
      .where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, "rl-a")));

    const rows = await loungeRoomRows("rl-me", [g, other] as any);
    const mine = rows.find((r) => r.id === g.id)!;
    expect(mine).toMatchObject({ isMember: true, memberCount: 2, lastMessage: "message 5", lastMessageNickname: "Owner renamed", unreadCount: 2 });
    const theirs = rows.find((r) => r.id === other.id)!;
    expect(theirs).toMatchObject({ isMember: false, memberCount: 1, lastMessage: null, unreadCount: 0 });
  });
});
