// Who sits with whom at Fireside. Pure, so it can be tested on its own.
import { FIRESIDE_AGE_SPREAD, FIRESIDE_MIN, FIRESIDE_SIZE } from "@shared/fireside";

export interface Sitter { userId: string; age: number | null; area: string | null; city: string | null; interests: string[] }

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const norm = (s: string | null) => (s ?? "").trim().toLowerCase();

/**
 * Sizes for n people: fours first, threes rather than leave anyone out. Five
 * people can only be one five, which beats sending two of them home.
 */
export function groupSizes(n: number): number[] {
  if (n < FIRESIDE_MIN) return [];
  if (n === 5) return [5];
  const threes = (FIRESIDE_SIZE - (n % FIRESIDE_SIZE)) % FIRESIDE_SIZE;
  return [...Array((n - threes * 3) / FIRESIDE_SIZE).fill(FIRESIDE_SIZE), ...Array(threes).fill(3)];
}

function score(a: Sitter, b: Sitter, known: Set<string>): number {
  let s = 0;
  if (a.city && norm(a.city) === norm(b.city)) s += 5;
  if (a.age != null && b.age != null) s += Math.max(0, 5 - Math.abs(a.age - b.age));
  const mine = new Set(a.interests.map(norm));
  s += Math.min(3, b.interests.filter((i) => mine.has(norm(i))).length);
  // It's for meeting people: friends sit apart while there's a choice.
  if (known.has(pairKey(a.userId, b.userId))) s -= 6;
  return s;
}

/**
 * Groups from one pool. `apart` pairs never sit together (a block, or they sat
 * together lately), and nobody sits with someone far from their age. Tries a
 * number of orders and keeps the one that leaves fewest people out, then the
 * one whose groups fit best.
 */
export function seatFireside(pool: Sitter[], apart: Set<string>, known: Set<string> = new Set(), rand: () => number = Math.random): { groups: Sitter[][]; left: Sitter[] } {
  const may = (g: Sitter[], c: Sitter) => {
    if (g.some((m) => apart.has(pairKey(m.userId, c.userId)))) return false;
    const ages = [...g, c].flatMap((m) => (m.age == null ? [] : [m.age]));
    return !ages.length || Math.max(...ages) - Math.min(...ages) <= FIRESIDE_AGE_SPREAD;
  };
  const fit = (g: Sitter[], c: Sitter) => g.reduce((s, m) => s + score(m, c, known), 0);
  let best = { groups: [] as Sitter[][], left: pool, total: -Infinity };
  // Fewer tries for a big evening, where any order does well.
  const tries = Math.max(4, Math.min(120, Math.floor(20_000 / Math.max(1, pool.length ** 2))));
  for (let t = 0; t < tries; t++) {
    const order = pool.map((p) => ({ p, r: rand() })).sort((a, b) => a.r - b.r).map((x) => x.p);
    const sizes = groupSizes(order.length);
    const groups: Sitter[][] = [];
    const left: Sitter[] = [];
    let total = 0;
    while (order.length) {
      const g = [order.shift()!];
      const want = sizes[groups.length] ?? FIRESIDE_SIZE;
      while (g.length < want) {
        let at = -1, top = -Infinity;
        order.forEach((c, i) => { if (may(g, c)) { const f = fit(g, c); if (f > top) { top = f; at = i; } } });
        if (at < 0) break;
        total += top;
        g.push(order.splice(at, 1)[0]);
      }
      if (g.length >= FIRESIDE_MIN) groups.push(g);
      else { left.push(g[0]); order.push(...g.slice(1)); }
    }
    // One more at a group beats going home.
    for (const c of [...left]) {
      const g = groups.filter((x) => x.length <= FIRESIDE_SIZE && may(x, c)).sort((a, b) => a.length - b.length || fit(b, c) - fit(a, c))[0];
      if (g) { total += fit(g, c); g.push(c); left.splice(left.indexOf(c), 1); }
    }
    // Even groups over better ones: a five only when there's no other way.
    total -= 1000 * groups.filter((g) => g.length > FIRESIDE_SIZE).length;
    if (left.length < best.left.length || (left.length === best.left.length && total > best.total)) best = { groups, left, total };
  }
  return { groups: best.groups, left: best.left };
}
