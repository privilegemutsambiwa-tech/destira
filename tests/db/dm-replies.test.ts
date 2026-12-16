// Replies in direct chats (server/dm-extras.ts) and opening a chat or room
// clearing what the Activity list said about it (storage.markNotificationsReadForPath).
import { describe, expect, it } from "vitest";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import { ensureDmReplyColumn, presentDirectMessages } from "../../server/dm-extras";
import { twinNotifications } from "@shared/schema";
import { replyPreview } from "@shared/dm";
import { addMember } from "./fixtures";

describe("replies in a direct chat", () => {
  it("a reply carries a short quote of the message it answers", async () => {
    await ensureDmReplyColumn(); // safe to run again on a column that exists
    await addMember("r-a");
    await addMember("r-b");
    await addMember("r-c");
    const match = await storage.createMatch("r-a", "r-b");
    const other = await storage.createMatch("r-a", "r-c");
    const first = await storage.sendDirectMessage(match.id, "r-a", "What's your ideal slow Sunday?");
    const reply = await storage.sendDirectMessage(match.id, "r-b", "Tea and a long book", { replyToMessageId: first.id });
    const plain = await storage.sendDirectMessage(match.id, "r-b", "You?");
    const elsewhere = await storage.sendDirectMessage(other.id, "r-c", "hi");
    // A quote can't reach into another chat.
    const stray = await storage.sendDirectMessage(match.id, "r-b", "?", { replyToMessageId: elsewhere.id });

    // Shown on its own, the quoted message is looked up.
    const [alone] = await presentDirectMessages([reply], "r-a");
    expect(alone.replyTo).toMatchObject({ id: first.id, senderId: "r-a", preview: "What's your ideal slow Sunday?", unsent: false });

    const views = await presentDirectMessages([first, reply, plain, stray], "r-a");
    expect(views[1].replyTo?.id).toBe(first.id);
    expect(views[2].replyTo).toBeNull();
    expect(views[3].replyTo).toBeNull();
  });

  it("an unsent message is quoted as unsent, never its text", () => {
    expect(replyPreview({ content: "secret", contentType: "text", unsent: true })).toBe("Message unsent");
    expect(replyPreview({ content: "Photo", contentType: "photo" })).toBe("Photo");
    expect(replyPreview({ content: "x".repeat(300) }).length).toBe(140);
  });
});

describe("opening a chat or room clears its Activity rows", () => {
  it("only that chat's or room's, and never one with a longer id", async () => {
    await addMember("n-a");
    await db.insert(twinNotifications).values([
      { userId: "n-a", type: "lounge_reply", title: "t", body: "b", url: "/lounge/group/1?msg=5" },
      { userId: "n-a", type: "lounge_mention", title: "t", body: "b", url: "/lounge/group/1" },
      { userId: "n-a", type: "lounge_reply", title: "t", body: "b", url: "/lounge/group/12?msg=9" },
      { userId: "n-a", type: "chat", title: "t", body: "b", url: "/chat/1" },
    ]);
    expect(await storage.getUnreadNotificationCount("n-a")).toBe(4);
    await storage.markNotificationsReadForPath("n-a", "/lounge/group/1");
    expect(await storage.getUnreadNotificationCount("n-a")).toBe(2);
    await storage.markNotificationsReadForPath("n-a", "/chat/1");
    const left = (await storage.getNotifications("n-a")).filter((n) => !n.read).map((n) => n.url);
    expect(left).toEqual(["/lounge/group/12?msg=9"]);
  });
});
