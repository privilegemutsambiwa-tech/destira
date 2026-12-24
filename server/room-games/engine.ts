// The rules of the room games, and nothing else: no database, no timers, no
// network. Every function takes the table and the time and changes the table;
// server/room-games/index.ts decides when to call them and who hears about it.
// That split is what lets tests play a whole game in a millisecond.
import { randomBytes } from "crypto";
import {
  COUNT_MS, GUESS_MAX, QUIZ_POINTS, REMATCH_COUNT_MS, ROOM_GAMES, SPEED_POINTS, STATEMENT_MAX, TABLE_SEATS, WORD_MAX, WRITE_MS,
  type RoomGameKind, type TableEnd, type TablePhase, type TableQuestion, type TableResult, type TableView,
} from "@shared/room-games";
import { EMOJI, LIKELY, QUIZ, RATHER, SAME } from "./content";

/** A refusal the player should read. */
export class TableError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

export type Round =
  | { t: "choice"; text: string; options: string[]; correct: number }
  | { t: "sides"; a: string; b: string }
  | { t: "people"; text: string; ids: string[] }
  | { t: "word"; text: string }
  | { t: "emoji"; emoji: string; answer: string; accept: string[]; category: string }
  | { t: "statements"; author: string; authorName: string; statements: string[]; lie: number };

export interface Seat {
  id: string;
  name: string;
  score: number;
  /** Last heard from (ms). */
  seen: number;
  /** People they've blocked, or who blocked them: never suggested to them. */
  hide: string[];
  /** Runs the room (owner or admin): may pause or end a game they didn't start. */
  mod?: boolean;
}
/** `ok` is set where the server judged the answer; `gain` is what it earned. */
export interface Answer { v: any; ms: number; ok?: boolean; gain?: number }

export interface Table {
  id: number;
  groupId: number;
  messageId: number | null;
  kind: RoomGameKind;
  phase: TablePhase;
  startsAt: number;
  endsAt: number | null;
  /** How many games this table has started. */
  match: number;
  round: number;
  rounds: Round[];
  answers: Record<string, Answer>;
  result: TableResult | null;
  /** Would You Rather: every round's picks. Most Likely To: every title. */
  sides: Record<string, "a" | "b">[];
  titles: { text: string; names: string[] }[];
  written: Record<string, { statements: string[]; lie: number }>;
  seats: Record<string, Seat>;
  /** What this room has already been asked, per game, oldest first. */
  used: Partial<Record<RoomGameKind, string[]>>;
  end: { ranking: TableEnd["ranking"] } | null;
  last: string | null;
  notice: string | null;
  /** Stopped for now. `left`: what was on the clock. Absent on tables saved before pausing existed. */
  paused?: { by: string; at: number; left: number } | null;
  startedBy: string;
  startedByName: string;
  activeAt: number;
  rev: number;
  reactions: { key: string; id: string; name: string; r: string; at: number }[];
}

/** Heard from this recently = still at the table. A held request keeps a seat fresh. */
export const HERE_MS = 8_000;
/** Answers still on the air when the clock hits zero are let in. */
export const GRACE_MS = 700;
/** What a slow connection is forgiven when speed counts. */
const LAG_MS = 400;
export const IDLE_CLOSE_MS = 10 * 60_000;
const REACTION_MS = 4_000;
const RESUME_MS = 3_000;
/** A game left this long ago isn't picked up again after a restart. */
const STALE_MS = 3 * 60_000;

type Rng = () => number;
const int = (n: number, rng: Rng) => Math.floor(rng() * n);
function shuffle<T>(list: readonly T[], rng: Rng): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = int(i + 1, rng);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function newTable(p: { id: number; groupId: number; messageId: number | null; kind: RoomGameKind; startedBy: string; startedByName: string; used?: Table["used"]; now: number }): Table {
  return {
    id: p.id, groupId: p.groupId, messageId: p.messageId, kind: p.kind, phase: "lobby", startsAt: p.now, endsAt: null,
    match: 0, round: 0, rounds: [], answers: {}, result: null, sides: [], titles: [], written: {}, seats: {},
    used: p.used ?? {}, end: null, last: null, notice: null, startedBy: p.startedBy, startedByName: p.startedByName,
    activeAt: p.now, rev: 1, reactions: [],
  };
}

export const isHere = (s: Seat, now: number) => now - s.seen < HERE_MS;
export const hereList = (t: Table, now: number) => Object.values(t.seats).filter((s) => isHere(s, now));
const playing = (t: Table) => t.phase === "write" || t.phase === "count" || t.phase === "ask" || t.phase === "show";

/** Takes a seat, or keeps one warm. Returns false when the table is full. */
export function sit(t: Table, who: { id: string; name: string; hide?: string[]; mod?: boolean }, now: number): { seated: boolean; changed: boolean } {
  const s = t.seats[who.id];
  t.activeAt = now;
  if (s) {
    const back = !isHere(s, now) || s.name !== who.name;
    s.seen = now;
    s.name = who.name;
    if (who.hide) s.hide = who.hide;
    if (who.mod !== undefined) s.mod = who.mod;
    return { seated: true, changed: back };
  }
  // Someone who left before the game got going doesn't hold a seat.
  if (Object.keys(t.seats).length >= TABLE_SEATS) {
    const gone = Object.values(t.seats).filter((x) => !isHere(x, now) && x.score === 0).sort((a, b) => a.seen - b.seen)[0];
    if (!gone) return { seated: false, changed: false };
    delete t.seats[gone.id];
  }
  t.seats[who.id] = { id: who.id, name: who.name, score: 0, seen: now, hide: who.hide ?? [], mod: who.mod };
  return { seated: true, changed: true };
}

function setPhase(t: Table, phase: TablePhase, now: number, ms: number | null) {
  t.phase = phase;
  t.startsAt = now;
  t.endsAt = ms == null ? null : now + ms;
}

/** Items this room hasn't been asked; starts over only once it's seen them all. */
function pickFresh<T>(t: Table, kind: RoomGameKind, bank: readonly T[], key: (x: T) => string, n: number, rng: Rng): T[] {
  let seen = t.used[kind] ?? [];
  const known = new Set(bank.map(key));
  seen = seen.filter((k) => known.has(k));
  let fresh = bank.filter((x) => !seen.includes(key(x)));
  let picked = shuffle(fresh, rng).slice(0, n);
  if (picked.length < n) {
    const have = new Set(picked.map(key));
    // The ones asked longest ago come round first.
    const again = seen.filter((k) => !have.has(k)).slice(0, n - picked.length);
    picked = [...picked, ...bank.filter((x) => again.includes(key(x)))];
    seen = seen.filter((k) => !again.includes(k));
  }
  t.used[kind] = [...seen, ...picked.map(key)];
  return picked;
}

function buildRounds(t: Table, now: number, rng: Rng): Round[] {
  const n = ROOM_GAMES[t.kind].rounds;
  switch (t.kind) {
    case "quiz":
      return pickFresh(t, "quiz", QUIZ, (q) => q[0], n, rng).map((q) => {
        const options = shuffle(q.slice(1), rng);
        return { t: "choice", text: q[0], options, correct: options.indexOf(q[1]) };
      });
    case "would_you_rather":
      return pickFresh(t, "would_you_rather", RATHER, (r) => r[0], n, rng).map(([a, b]) => (rng() < 0.5 ? { t: "sides", a, b } : { t: "sides", a: b, b: a }));
    case "most_likely_to": {
      // Up to six names a round, taking turns, so a big table isn't a wall of
      // names and everyone comes up about as often as everyone else.
      const ids = shuffle(hereList(t, now).map((s) => s.id), rng);
      const per = Math.min(6, ids.length);
      return pickFresh(t, "most_likely_to", LIKELY, (x) => x, n, rng).map((text, i) => ({
        t: "people", text, ids: Array.from({ length: per }, (_, k) => ids[(i * per + k) % ids.length]),
      }));
    }
    case "same_mind":
      return pickFresh(t, "same_mind", SAME, (x) => x, n, rng).map((text) => ({ t: "word", text }));
    case "emoji_guess":
      return pickFresh(t, "emoji_guess", EMOJI, (x) => x.a, n, rng).map((x) => ({ t: "emoji", emoji: x.e, answer: x.a, accept: [x.a, ...(x.also ?? [])], category: x.c }));
    case "two_truths":
      return shuffle(Object.keys(t.written).filter((id) => t.seats[id]), rng).slice(0, n).map((id) => {
        const w = t.written[id];
        const order = shuffle([0, 1, 2], rng);
        return { t: "statements", author: id, authorName: t.seats[id].name, statements: order.map((i) => w.statements[i]), lie: order.indexOf(w.lie) };
      });
  }
}

export function changeGame(t: Table, kind: RoomGameKind, now: number) {
  if (playing(t)) throw new TableError("Finish this game first, then pick another.");
  t.kind = kind;
  t.notice = null;
  t.end = null;
  t.result = null;
  t.rounds = [];
  setPhase(t, "lobby", now, null);
  t.activeAt = now;
}

export function start(t: Table, now: number, rng: Rng = Math.random) {
  if (playing(t)) return; // two people pressed it: the first one counts
  if (t.phase === "closed") throw new TableError("This table has closed. Start a new game from the room.");
  const info = ROOM_GAMES[t.kind];
  const here = hereList(t, now);
  if (here.length < info.minPlayers) throw new TableError(`${info.name} needs ${info.minPlayers} people at the table.`);
  // Whoever left isn't in the next game; they can sit down again any time.
  t.seats = Object.fromEntries(here.map((s) => [s.id, { ...s, score: 0 }]));
  const again = t.phase === "end";
  Object.assign(t, { match: t.match + 1, round: 0, answers: {}, result: null, sides: [], titles: [], written: {}, end: null, notice: null, activeAt: now });
  if (t.kind === "two_truths") {
    t.rounds = [];
    setPhase(t, "write", now, WRITE_MS);
    return;
  }
  t.rounds = buildRounds(t, now, rng);
  setPhase(t, "count", now, again ? REMATCH_COUNT_MS : COUNT_MS);
}

/** Whoever opened the table, and the room's owner and admins. */
export const mayRun = (t: Table, userId: string, mod?: boolean) => t.startedBy === userId || !!(mod ?? t.seats[userId]?.mod);
/** If whoever could carry on has gone, anyone still here may, so nobody is left stuck. */
export const mayResume = (t: Table, userId: string, now: number) =>
  !!t.paused && !!t.seats[userId] && (mayRun(t, userId) || !hereList(t, now).some((s) => mayRun(t, s.id)));

export function pause(t: Table, userId: string, now: number) {
  if (!mayRun(t, userId)) throw new TableError("Only whoever started the game can pause it.", 403);
  if (t.paused) return;
  if (!playing(t) || t.endsAt == null) throw new TableError("There's no game to pause.");
  t.paused = { by: t.seats[userId]?.name ?? t.startedByName, at: now, left: Math.max(0, t.endsAt - now) };
  t.endsAt = null;
  t.activeAt = now;
}

/** The clock picks up where it was, with a moment to find your place again. */
export function resume(t: Table, userId: string, now: number) {
  if (!t.paused) return;
  if (!mayResume(t, userId, now)) throw new TableError("Only whoever started the game can carry on.", 403);
  const { at, left } = t.paused;
  t.startsAt = now - (at - t.startsAt);
  t.endsAt = now + Math.max(RESUME_MS, left);
  t.paused = null;
  t.activeAt = now;
}

/** Ends it for everyone and closes the table. */
export function stop(t: Table, by: string) {
  t.phase = "closed";
  t.endsAt = null;
  t.paused = null;
  t.notice = `${by} ended the game.`;
  t.last ??= `${by} ended the game`;
}

export function write(t: Table, userId: string, statements: unknown, lie: unknown, now: number) {
  if (t.paused) throw new TableError("The game is paused.");
  if (t.phase !== "write") throw new TableError("Time's up for writing.");
  if (!t.seats[userId]) throw new TableError("Take a seat first.");
  const list = Array.isArray(statements) ? statements.map((s) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, STATEMENT_MAX) : "")) : [];
  if (list.length !== 3 || list.some((s) => !s)) throw new TableError("Write all three.", 400);
  if (new Set(list.map((s) => s.toLowerCase())).size < 3) throw new TableError("Make the three different.", 400);
  if (lie !== 0 && lie !== 1 && lie !== 2) throw new TableError("Mark which one is the lie.", 400);
  t.written[userId] = { statements: list, lie };
  t.seats[userId].seen = t.activeAt = now;
}

// ── answers ────────────────────────────────────────────────────────────

const plain = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      // Two letters swapped is one slip of the thumb, not two.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], before[j - 2] + 1);
    }
    before = row;
    row = next;
  }
  return row[b.length];
}
const slack = (len: number) => (len >= 9 ? 2 : len >= 5 ? 1 : 0);
const alike = (a: string, b: string) => a === b || (a[0] === b[0] && distance(a, b) <= slack(Math.min(a.length, b.length)));

/** Emoji Guess: small typos and a missing "the" still count. */
export function guessIsRight(guess: string, accept: string[]): boolean {
  const g = plain(guess).replace(/^(the|a|an) /, "").replace(/ /g, "");
  return !!g && accept.some((a) => alike(g, plain(a).replace(/^(the|a|an) /, "").replace(/ /g, "")));
}

// The same thing in Shona, Ndebele and English counts as the same answer.
const SAME_WORD: Record<string, string> = {
  nyama: "meat", inyama: "meat", huku: "chicken", inkukhu: "chicken", doro: "beer", hwahwa: "beer", mvura: "water", amanzi: "water",
  mbudzi: "goat", mombe: "beef", hove: "fish", imali: "money", mari: "money", cash: "money", mutambo: "dance", kudya: "food", cell: "phone",
  cellphone: "phone", telephone: "phone", mum: "mother", mom: "mother", amai: "mother", vic: "victoria", tv: "television", bike: "bicycle",
  pants: "trousers", soda: "drink", cooldrink: "drink", fanta: "drink", rovha: "traffic", isitshwala: "sadza", pap: "sadza",
};
const word = (s: string) => {
  const one = s.length > 4 && s.endsWith("ies") ? `${s.slice(0, -3)}y` : s.length > 3 && s.endsWith("s") && !s.endsWith("ss") ? s.slice(0, -1) : s;
  return SAME_WORD[s] ?? SAME_WORD[one] ?? one;
};
export const wordKey = (s: string) => plain(s).split(" ").filter((w) => !["a", "an", "the", "my", "your", "some", "to"].includes(w)).map(word).join("");

/** Puts answers that mean the same word together, biggest group first. */
export function groupWords(entries: { id: string; v: string }[]): { word: string; ids: string[] }[] {
  const groups: { key: string; words: string[]; ids: string[] }[] = [];
  for (const e of entries) {
    const key = wordKey(e.v);
    if (!key) continue;
    const g = groups.find((x) => alike(x.key, key));
    if (g) { g.ids.push(e.id); g.words.push(e.v); } else groups.push({ key, words: [e.v], ids: [e.id] });
  }
  return groups
    .sort((a, b) => b.ids.length - a.ids.length)
    .map((g) => ({ word: g.words[0].charAt(0).toUpperCase() + g.words[0].slice(1), ids: g.ids }));
}

const speed = (ms: number, total: number) => Math.round(SPEED_POINTS * (1 - Math.min(1, Math.max(0, ms - LAG_MS) / total)));

/** Records an answer. Emoji Guess: says whether it was right; wrong tries are free. */
export function answer(t: Table, userId: string, round: unknown, v: unknown, now: number): { correct: boolean | null } {
  if (t.paused) throw new TableError("The game is paused.");
  const r = t.rounds[t.round];
  if (t.phase !== "ask" || !r || round !== t.round || (t.endsAt != null && now > t.endsAt + GRACE_MS)) throw new TableError("Time's up on that one.");
  const seat = t.seats[userId];
  if (!seat) throw new TableError("Take a seat first.");
  seat.seen = t.activeAt = now;
  if (t.answers[userId]) return { correct: t.answers[userId].ok ?? null }; // the first answer stands
  const ms = now - t.startsAt;
  const bad = () => new TableError("That isn't one of the answers.", 400);
  switch (r.t) {
    case "choice":
      if (!Number.isInteger(v) || (v as number) < 0 || (v as number) >= r.options.length) throw bad();
      break;
    case "sides":
      if (v !== "a" && v !== "b") throw bad();
      break;
    case "people":
      if (typeof v !== "string" || !r.ids.includes(v)) throw bad();
      if (v === userId) throw new TableError("You can't vote for yourself.", 400);
      break;
    case "word": {
      const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, WORD_MAX) : "";
      if (!wordKey(s)) throw new TableError("Type a word first.", 400);
      v = s;
      break;
    }
    case "emoji": {
      const s = typeof v === "string" ? v.slice(0, GUESS_MAX) : "";
      if (!guessIsRight(s, r.accept)) return { correct: false };
      t.answers[userId] = { v: s, ms, ok: true };
      return { correct: true };
    }
    case "statements":
      if (r.author === userId) throw new TableError("These are yours.", 400);
      if (v !== 0 && v !== 1 && v !== 2) throw bad();
      break;
  }
  t.answers[userId] = { v, ms };
  return { correct: null };
}

function settle(t: Table, now: number) {
  const r = t.rounds[t.round];
  const info = ROOM_GAMES[t.kind];
  const entries = Object.entries(t.answers);
  const gained: Record<string, number> = {};
  const give = (id: string, n: number) => {
    if (n <= 0 || !t.seats[id]) return;
    gained[id] = (gained[id] ?? 0) + n;
    t.seats[id].score += n;
  };
  const who = (v: unknown) => entries.filter(([, a]) => a.v === v).map(([id]) => id);
  switch (r.t) {
    case "choice": {
      const times = t.round === t.rounds.length - 1 && t.rounds.length > 1 ? 2 : 1;
      for (const [id, a] of entries) if (a.v === r.correct) give(id, times * (QUIZ_POINTS + speed(a.ms, info.askMs)));
      t.result = { type: "choice", correct: r.correct, picks: r.options.map((_, i) => who(i)), gained };
      break;
    }
    case "sides":
      t.sides.push(Object.fromEntries(entries.map(([id, a]) => [id, a.v])));
      t.result = { type: "sides", a: who("a"), b: who("b") };
      break;
    case "people": {
      const votes = r.ids.map((id) => ({ id, name: t.seats[id]?.name ?? "Someone", n: who(id).length })).sort((a, b) => b.n - a.n);
      const top = votes[0]?.n ?? 0;
      if (top > 0) t.titles.push({ text: r.text, names: votes.filter((v) => v.n === top).map((v) => v.name) });
      t.result = { type: "people", votes };
      break;
    }
    case "word": {
      const groups = groupWords(entries.map(([id, a]) => ({ id, v: a.v })));
      for (const g of groups) for (const id of g.ids) give(id, Math.min(200, 50 * (g.ids.length - 1)));
      t.result = { type: "word", groups, gained };
      break;
    }
    case "emoji":
      for (const [id, a] of entries) give(id, QUIZ_POINTS + speed(a.ms, info.askMs));
      t.result = { type: "emoji", answer: r.answer, got: entries.sort((a, b) => a[1].ms - b[1].ms).map(([id]) => id), gained };
      break;
    case "statements":
      for (const [id, a] of entries) {
        if (a.v === r.lie) give(id, QUIZ_POINTS);
        else give(r.author, 50);
      }
      t.result = { type: "statements", lie: r.lie, picks: [0, 1, 2].map(who), gained };
      break;
  }
  setPhase(t, "show", now, info.showMs);
}

function ranking(t: Table): TableEnd["ranking"] {
  const rows = Object.values(t.seats).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return rows.map((s) => ({ id: s.id, name: s.name, score: s.score, place: rows.filter((x) => x.score > s.score).length + 1 }));
}

const names = (list: string[]) => (list.length < 3 ? list.join(" and ") : `${list.slice(0, 2).join(", ")} and ${list.length - 2} more`);

function finish(t: Table, now: number) {
  const info = ROOM_GAMES[t.kind];
  const n = Object.keys(t.seats).length;
  const rank = info.scored ? ranking(t) : [];
  t.end = { ranking: rank };
  const top = rank.filter((r) => r.place === 1 && r.score > 0);
  t.last = top.length
    ? n === 1 ? `${top[0].name} scored ${top[0].score} on ${info.name}` : `${names(top.map((r) => r.name))} won ${info.name} with ${top[0].score}`
    : `${n === 1 ? "1 person" : `${n} people`} played ${info.name}`;
  t.answers = {};
  setPhase(t, "end", now, null);
}

/**
 * Moves the table on if it's time. Returns what happened, or null. A question
 * closes when everyone still here has answered: never on someone who left.
 */
export function tick(t: Table, now: number, rng: Rng = Math.random): "moved" | "finished" | "closed" | null {
  if (t.phase === "closed") return null;
  const here = hereList(t, now);
  if (here.length) t.activeAt = now;
  if (t.paused) {
    // Paused and forgotten: it closes like any other empty table.
    if (now - t.activeAt <= IDLE_CLOSE_MS) return null;
    t.phase = "closed";
    t.paused = null;
    return "closed";
  }
  const due = t.endsAt != null && now >= t.endsAt;
  switch (t.phase) {
    case "lobby":
    case "end":
      if (now - t.activeAt > IDLE_CLOSE_MS) {
        t.phase = "closed";
        t.endsAt = null;
        return "closed";
      }
      return null;
    case "write": {
      const all = here.length > 0 && here.every((s) => t.written[s.id]);
      if (!all && !(t.endsAt != null && now >= t.endsAt + GRACE_MS)) return null;
      t.rounds = buildRounds(t, now, rng);
      if (!t.rounds.length) {
        setPhase(t, "lobby", now, null);
        t.notice = "Nobody finished writing in time. Start again when you're ready.";
        return "moved";
      }
      setPhase(t, "count", now, COUNT_MS);
      return "moved";
    }
    case "count":
      if (!due) return null;
      setPhase(t, "ask", now, ROOM_GAMES[t.kind].askMs);
      t.answers = {};
      t.result = null;
      return "moved";
    case "ask": {
      const r = t.rounds[t.round];
      const asked = here.filter((s) => !(r.t === "statements" && r.author === s.id));
      const all = asked.length > 0 && asked.every((s) => t.answers[s.id]);
      if (!all && !(t.endsAt != null && now >= t.endsAt + GRACE_MS)) return null;
      settle(t, now);
      return "moved";
    }
    case "show":
      if (!due) return null;
      if (t.round + 1 >= t.rounds.length) {
        finish(t, now);
        return "finished";
      }
      t.round += 1;
      t.answers = {};
      t.result = null;
      setPhase(t, "ask", now, ROOM_GAMES[t.kind].askMs);
      return "moved";
  }
  return null;
}

/** Loaded from the database after a restart: an open question gets its time back. */
export function revive(t: Table, now: number) {
  // Everyone had gone long before: a fresh start, not the rest of an old game.
  if (playing(t) && now - t.activeAt > STALE_MS) {
    Object.assign(t, { rounds: [], answers: {}, result: null, paused: null });
    setPhase(t, "lobby", now, null);
    return;
  }
  if (t.endsAt == null || t.endsAt > now + 2_000) return;
  const info = ROOM_GAMES[t.kind];
  const full = t.phase === "ask" ? info.askMs : t.phase === "show" ? info.showMs : t.phase === "write" ? WRITE_MS : COUNT_MS;
  t.startsAt = now;
  t.endsAt = now + full;
}

export function react(t: Table, userId: string, r: string, now: number): boolean {
  const seat = t.seats[userId];
  if (!seat) return false;
  const mine = t.reactions.filter((x) => x.id === userId);
  if (mine.length && now - mine[mine.length - 1].at < 500) return false;
  t.reactions = [...t.reactions.filter((x) => now - x.at < REACTION_MS), { key: randomBytes(4).toString("hex"), id: userId, name: seat.name, r, at: now }].slice(-8);
  return true;
}

// ── what one player may see ────────────────────────────────────────────

/** "T__ L___ K___": the shape of the answer, never its letters beyond the first. */
const hintFor = (a: string) => a.split(" ").map((w) => w.replace(/[A-Za-z0-9]/g, "_").replace(/^_/, w[0])).join("  ");

function questionFor(t: Table): TableQuestion | null {
  const r = t.rounds[t.round];
  if (!r) return null;
  switch (r.t) {
    case "choice": return { type: "choice", text: r.text, options: r.options, double: t.rounds.length > 1 && t.round === t.rounds.length - 1 };
    case "sides": return { type: "sides", a: r.a, b: r.b };
    case "people": return { type: "people", text: r.text, candidates: r.ids.map((id) => ({ id, name: t.seats[id]?.name ?? "Someone" })) };
    case "word": return { type: "word", text: r.text };
    case "emoji": return { type: "emoji", emoji: r.emoji, category: r.category, hint: hintFor(r.answer) };
    case "statements": return { type: "statements", authorId: r.author, authorName: r.authorName, statements: r.statements };
  }
}

/** Would You Rather: who picked most like you, over at least three shared questions. */
export function mostAlike(t: Table, me: string): TableEnd["alike"] {
  const hide = new Set(t.seats[me]?.hide ?? []);
  let best: TableEnd["alike"] = null;
  for (const s of Object.values(t.seats)) {
    if (s.id === me || hide.has(s.id)) continue;
    const both = t.sides.filter((r) => r[me] && r[s.id]);
    const same = both.filter((r) => r[me] === r[s.id]).length;
    if (both.length < 3 || same === 0) continue;
    if (!best || same / both.length > best.same / best.of || (same / both.length === best.same / best.of && both.length > best.of)) {
      best = { id: s.id, name: s.name, same, of: both.length };
    }
  }
  return best;
}

export function view(t: Table, me: string, now: number, token: string, full = false): TableView {
  const seat = t.seats[me];
  const asking = t.phase === "ask" || t.phase === "show";
  const mine = asking ? t.answers[me] : undefined;
  return {
    id: t.id, groupId: t.groupId, kind: t.kind, phase: t.phase, token, now, startsAt: t.startsAt, endsAt: t.endsAt,
    round: t.round, rounds: t.rounds.length || ROOM_GAMES[t.kind].rounds,
    players: Object.values(t.seats).map((s) => ({
      id: s.id, name: s.name, score: s.score, here: isHere(s, now),
      done: t.phase === "write" ? !!t.written[s.id] : t.phase === "ask" ? !!t.answers[s.id] : false,
    })),
    startedBy: t.startedByName,
    paused: t.paused ? { by: t.paused.by } : null,
    me: {
      id: me, seated: !!seat, full, answer: mine?.v ?? null, correct: mine?.ok ?? null, score: seat?.score ?? 0,
      wrote: !!t.written[me], canRun: mayRun(t, me), canResume: mayResume(t, me, now),
    },
    question: asking ? questionFor(t) : null,
    result: t.phase === "show" ? t.result : null,
    end: t.phase === "end" && t.end
      ? { ranking: t.end.ranking, alike: t.kind === "would_you_rather" ? mostAlike(t, me) : null, titles: t.titles }
      : null,
    notice: t.notice,
    reactions: t.reactions.filter((r) => now - r.at < REACTION_MS).map(({ key, name, r }) => ({ key, name, r })),
  };
}
