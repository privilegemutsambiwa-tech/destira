// A room's chat loads its newest messages (storage.getGroupMessages /
// getVisibleGroupMessages). It used to take the OLDEST ones up to the limit,
// so a busy room stopped showing anything new.
import { describe, expect, it } from "vitest";
import { storage } from "../../server/storage";
import { addMember } from "./fixtures";

describe("a room's messages", () => {
  it("are the newest ones, oldest first, even past the limit", async () => {
    await addMember("rm-owner");
    const group = await storage.createGroupFull({ name: "Busy room", description: "", type: "interest", ownerId: "rm-owner" });
    await storage.joinGroup(group.id, "rm-owner", "Owner");
    for (let i = 1; i <= 8; i++) {
      await storage.sendGroupMessage(group.id, "rm-owner", "Owner", `message ${i}`);
    }
    const page = await storage.getVisibleGroupMessages(group.id, "rm-owner", 5);
    expect(page.map((m) => m.content)).toEqual(["message 4", "message 5", "message 6", "message 7", "message 8"]);
  });
});
