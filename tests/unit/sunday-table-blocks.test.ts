import { expect, it } from "vitest";
import { seat, seatReserved, type Seatable } from "../../server/friends/tables";

const person = (userId: string, avoid: string[] = []): Seatable => ({
  userId, gender: "woman", age: 28, area: "Avondale", city: "Harare", interests: [], faith: null, languages: [], avoid: new Set(avoid),
});
const together = (tables: Seatable[][], a: string, b: string) =>
  tables.some((t) => t.some((m) => m.userId === a) && t.some((m) => m.userId === b));

it("never seats two people together when one has blocked the other", () => {
  const pool = [person("a", ["b"]), ..."bcdefghijkl".split("").map((id) => person(id))];
  const { tables } = seat(pool, false);
  expect(tables.flat().length).toBeGreaterThan(8);
  expect(together(tables, "a", "b")).toBe(false);
});

it("not even for a Crown member's kept seat", () => {
  const table = "bcde".split("").map((id) => person(id));
  const out = seatReserved({ tables: [table], unseated: [person("a", ["b"])] }, new Set(["a"]));
  expect(out.unseated.map((m) => m.userId)).toEqual(["a"]);
});
