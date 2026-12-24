// Who sits with whom at Fireside, and when an evening's moments fall.
import { describe, expect, it } from "vitest";
import { groupSizes, pairKey, seatFireside, type Sitter } from "../../server/friends/fireside-seating";
import { firesideAsk, firesideTimes, fireState, seatNight } from "@shared/fireside";

let seed = 7;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const sitter = (userId: string, f: Partial<Sitter> = {}): Sitter => ({ userId, age: 28, area: "Avondale", city: "Harare", interests: [], ...f });
const pool = (n: number) => Array.from({ length: n }, (_, i) => sitter(`p${i}`));
const sizes = (r: ReturnType<typeof seatFireside>) => r.groups.map((g) => g.length).sort();

describe("group sizes", () => {
  it("makes fours, and threes rather than leave anyone out", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => groupSizes(n))).toEqual([[], [], [3], [4], [5], [3, 3], [4, 3], [4, 4], [3, 3, 3], [4, 3, 3], [4, 4, 3]]);
  });
  it("seats everyone from three up", () => {
    for (let n = 3; n <= 40; n++) {
      const out = seatFireside(pool(n), new Set(), new Set(), rand);
      expect(out.left, `${n} people`).toEqual([]);
      expect(out.groups.flat().map((m) => m.userId).sort()).toEqual(pool(n).map((m) => m.userId).sort());
    }
  });
  it("copes with a big evening quickly", () => {
    const t = Date.now();
    expect(seatFireside(pool(600), new Set(), new Set(), rand).left).toEqual([]);
    expect(Date.now() - t).toBeLessThan(4000);
  });
});

describe("who sits together", () => {
  it("never seats an apart pair together, even if someone goes home", () => {
    const people = pool(8);
    const apart = new Set([pairKey("p0", "p1"), pairKey("p2", "p3"), pairKey("p0", "p5")]);
    const out = seatFireside(people, apart, new Set(), rand);
    expect(sizes(out)).toEqual([4, 4]);
    for (const g of out.groups) for (const a of g) for (const b of g) if (a !== b) expect(apart.has(pairKey(a.userId, b.userId))).toBe(false);
    expect(seatFireside(pool(3), new Set([pairKey("p0", "p1")]), new Set(), rand).groups).toEqual([]);
  });
  it("keeps ages close and doesn't mind a missing one", () => {
    const people = [20, 21, 22, 23, 45, 46, 47, 48].map((age, i) => sitter(`a${i}`, { age }));
    const out = seatFireside(people, new Set(), new Set(), rand);
    expect(out.groups.map((g) => g.map((m) => m.age! > 40)).every((g) => new Set(g).size === 1)).toBe(true);
    expect(seatFireside([sitter("x", { age: null }), sitter("y"), sitter("z")], new Set(), new Set(), rand).groups).toHaveLength(1);
  });
  it("puts a city together where it can, and friends apart", () => {
    const people = [...[0, 1, 2, 3].map((i) => sitter(`h${i}`)), ...[0, 1, 2, 3].map((i) => sitter(`b${i}`, { city: "Bulawayo" }))];
    const out = seatFireside(people, new Set(), new Set(), rand);
    expect(out.groups.every((g) => new Set(g.map((m) => m.city)).size === 1)).toBe(true);
    const apart = seatFireside(pool(8), new Set(), new Set([pairKey("p0", "p1")]), rand);
    expect(apart.groups.some((g) => ["p0", "p1"].every((id) => g.some((m) => m.userId === id)))).toBe(false);
  });
});

describe("the evening", () => {
  const at = (hm: string) => new Date(`2026-12-24T${hm}:00+02:00`);
  it("runs from 20:00 to 20:45 in Harare", () => {
    expect(firesideTimes("2026-12-24").startsAt).toEqual(at("20:00"));
    expect(["19:59", "20:00", "20:44", "20:45"].map((t) => fireState("2026-12-24", at(t)))).toEqual(["ready", "live", "live", "picks"]);
    expect(fireState("2026-12-23", at("20:46"))).toBe("gone");
  });
  it("closes seats at 19:45 and moves on to tomorrow", () => {
    expect([seatNight(at("19:44")), seatNight(at("19:45")), seatNight(new Date("2026-12-24T23:30:00Z"))]).toEqual(["2026-12-24", "2026-12-25", "2026-12-25"]);
  });
  it("opens with the question of the day and doesn't repeat itself", () => {
    const asked = Array.from({ length: 24 }, (_, n) => firesideAsk("2026-12-24", 3, n).body);
    expect(firesideAsk("2026-12-24", 3, 0).choices).not.toBeNull();
    expect(new Set(asked).size).toBe(24);
  });
});
