// Love and Friends are separate sides (shared/sides.ts).
import { describe, expect, it } from "vitest";
import { sideFor, sideOfPath } from "@shared/sides";

describe("which side a screen is on", () => {
  it("knows its own screens, and leaves shared ones alone", () => {
    for (const p of ["/friends", "/friends/people", "/friends/u/me", "/circles", "/tables", "/plans-board", "/vouches"]) expect(sideOfPath(p), p).toBe("friends");
    for (const p of ["/discover", "/matches", "/chats", "/u/abc", "/wingman"]) expect(sideOfPath(p), p).toBe("love");
    for (const p of ["/lounge", "/lounge/group/3", "/events", "/settings", "/notifications", "/chat/12", "/friendship", "/upgrade"]) expect(sideOfPath(p), p).toBeNull();
  });
  it("keeps you where you were on shared screens", () => {
    expect(sideFor("/lounge", "friends", "both")).toBe("friends");
    expect(sideFor("/lounge", "love", "both")).toBe("love");
    expect(sideFor("/discover", "friends", "both")).toBe("love");
    expect(sideFor("/friends", "love", "both")).toBe("friends");
  });
  it("never strands a member on a side they aren't on", () => {
    expect(sideFor("/lounge", "friends", "love")).toBe("love");
    expect(sideFor("/lounge", "friends", null)).toBe("love");
    expect(sideFor("/lounge", "love", "friends")).toBe("friends");
    // Looking in is fine.
    expect(sideFor("/friends", "love", "love")).toBe("friends");
  });
  it("trusts what it remembers while the profile loads", () => {
    expect(sideFor("/lounge", "friends", undefined)).toBe("friends");
  });
});
