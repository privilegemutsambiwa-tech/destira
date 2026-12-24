import { describe, expect, it } from "vitest";
import { stepsToPath, stepsToPrevious } from "../../client/src/lib/back";

describe("Back", () => {
  it("steps to the page before this one", () => {
    expect(stepsToPrevious(["/friends", "/friends/u/me", "/settings"], 2)).toBe(1);
  });
  it("passes over repeats of the page on screen", () => {
    expect(stepsToPrevious(["/friends", "/settings", "/settings"], 2)).toBe(2);
  });
  it("has nowhere to go from the first page", () => {
    expect(stepsToPrevious(["/friends"], 0)).toBe(0);
    expect(stepsToPrevious(["/friends", "/friends"], 1)).toBe(0);
  });
  it("finds the last visit to a named page, whatever its query", () => {
    expect(stepsToPath(["/events?day=sat", "/events/4", "/events/4/door"], 2, "/events")).toBe(2);
    expect(stepsToPath(["/friends", "/events/4"], 1, "/events")).toBe(0);
  });
});
