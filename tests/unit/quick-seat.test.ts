// A quick seat from a shared event link (shared/signup-test.ts).
import { describe, expect, it } from "vitest";
import { mayOpenBeforeEssentials } from "@shared/signup-test";

describe("opening an event before the rest of Essentials", () => {
  const ready = { displayName: "Tendai", dateOfBirth: "1998-04-02", gender: "woman" };
  it("lets someone with a name, a date of birth and gender open an event page", () => {
    expect(mayOpenBeforeEssentials(ready, "/events/12")).toBe(true);
  });
  it("keeps everything else behind Essentials", () => {
    for (const path of ["/discover", "/lounge", "/events", "/events/12/door", "/profile"]) {
      expect(mayOpenBeforeEssentials(ready, path)).toBe(false);
    }
  });
  it("still needs the name, age and gender", () => {
    expect(mayOpenBeforeEssentials({ ...ready, gender: null }, "/events/12")).toBe(false);
    expect(mayOpenBeforeEssentials({ ...ready, dateOfBirth: null }, "/events/12")).toBe(false);
    expect(mayOpenBeforeEssentials({ ...ready, displayName: " " }, "/events/12")).toBe(false);
    expect(mayOpenBeforeEssentials(null, "/events/12")).toBe(false);
  });
});
