// Rooms that feel alive (server/room-live.ts): who's here and typing,
// pinned messages, and the pure parts of editing.
import { describe, expect, it } from "vitest";
import { storage } from "../../server/storage";
import { ensureRoomLiveSchema, heartbeat, leave, pinMessage, roomPinList } from "../../server/room-live";
import { PRESENCE_HERE_MS, PRESENCE_TYPING_MS, ROOM_PIN_MAX, typingLine } from "@shared/lounge";
import { addMember } from "./fixtures";

describe("who's here", () => {
  it("counts people with the room open and names the others typing", () => {
    const t = 1_000_000;
    heartbeat(901, "a", "Farai", undefined, t);
    heartbeat(901, "b", "Tino", true, t + 1000);
    const seenByA = heartbeat(901, "a", "Farai", undefined, t + 2000);
    expect(seenByA).toEqual({ here: 2, typing: ["Tino"] });
    // You never see yourself typing.
    expect(heartbeat(901, "b", "Tino", undefined, t + 2500).typing).toEqual([]);
    // Typing runs out; sending ends it at once.
    expect(heartbeat(901, "a", "Farai", undefined, t + 1000 + PRESENCE_TYPING_MS + 1).typing).toEqual([]);
    heartbeat(901, "b", "Tino", true, t + 9000);
    heartbeat(901, "b", "Tino", false, t + 9500);
    expect(heartbeat(901, "a", "Farai", undefined, t + 9600).typing).toEqual([]);
    // Gone quiet for too long, or left: no longer here.
    expect(heartbeat(901, "a", "Farai", undefined, t + 9500 + PRESENCE_HERE_MS + 1).here).toBe(1);
    heartbeat(902, "x", "X", undefined, t);
    heartbeat(902, "y", "Y", undefined, t);
    leave(902, "y");
    expect(heartbeat(902, "x", "X", undefined, t + 10).here).toBe(1);
  });

  it("says who is typing in plain words", () => {
    expect(typingLine([])).toBeNull();
    expect(typingLine(["Farai"])).toBe("Farai is typing…");
    expect(typingLine(["Farai", "Tino"])).toBe("Farai and Tino are typing…");
    expect(typingLine(["A", "B", "C"])).toBe("Several people are typing…");
  });
});

describe("pinned messages", () => {
  it("keep the newest few, newest first, and leave out removed messages", async () => {
    await ensureRoomLiveSchema();
    await addMember("pin-owner");
    const g = await storage.createGroupFull({ name: "Pins", description: "", type: "interest", ownerId: "pin-owner" });
    await storage.joinGroup(g.id, "pin-owner", "Owner");
    const msgs = [];
    for (let i = 1; i <= ROOM_PIN_MAX + 1; i++) msgs.push(await storage.sendGroupMessage(g.id, "pin-owner", "Owner", `rule ${i}`));
    for (const m of msgs) await pinMessage(g.id, m.id, "pin-owner");
    const pins = await roomPinList(g.id);
    expect(pins.map((p) => p.content)).toEqual(["rule 4", "rule 3", "rule 2"]);
    // Pinning the same message again changes nothing.
    expect((await pinMessage(g.id, msgs[3].id, "pin-owner")).length).toBe(ROOM_PIN_MAX);
    await storage.deleteMessageForEveryone(msgs[3].id);
    expect((await roomPinList(g.id)).map((p) => p.content)).toEqual(["rule 3", "rule 2"]);
  });
});
