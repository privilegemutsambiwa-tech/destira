// The dots on Chats, People and the Love | Friends switch (server/activity.ts).
import { describe, expect, it } from "vitest";
import { db } from "../../server/db";
import { directMessages, matches } from "@shared/schema";
import { waitingFor } from "../../server/activity";
import { wave } from "../../server/friends/index";
import { addMember } from "./fixtures";

const member = (id: string, lookingFor = "both") => addMember(id, { lookingFor, isPublic: true, onboardingCompleted: true, moderationStatus: "active", location: "Harare" });

describe("who's waiting on you", () => {
  it("keeps Love's messages and Friends' apart, and only counts the other person's", async () => {
    await Promise.all([member("w1"), member("w2"), member("w3")]);
    const [love] = await db.insert(matches).values({ user1Id: "w1", user2Id: "w2", status: "matched" }).returning();
    const [friends] = await db.insert(matches).values({ user1Id: "w3", user2Id: "w1", status: "matched", kind: "friends" }).returning();
    expect(await waitingFor("w1")).toEqual({ loveChats: false, friendChats: false, waves: false });
    await db.insert(directMessages).values({ matchId: friends.id, senderId: "w3", content: "hey" } as any);
    expect(await waitingFor("w1")).toEqual({ loveChats: false, friendChats: true, waves: false });
    expect((await waitingFor("w3")).friendChats).toBe(false);
    await db.insert(directMessages).values({ matchId: love.id, senderId: "w2", content: "hi" } as any);
    expect(await waitingFor("w1")).toEqual({ loveChats: true, friendChats: true, waves: false });
  });

  it("shows a wave until it's answered", async () => {
    await Promise.all([member("v1"), member("v2")]);
    await wave("v2", "v1");
    expect((await waitingFor("v1")).waves).toBe(true);
    expect((await waitingFor("v2")).waves).toBe(false);
    await wave("v1", "v2");
    expect((await waitingFor("v1")).waves).toBe(false);
  });
});
