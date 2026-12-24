// The room games' rules (server/room-games/engine.ts), played on a fake clock.
import { describe, expect, it } from "vitest";
import {
  GRACE_MS, HERE_MS, IDLE_CLOSE_MS, answer, changeGame, groupWords, guessIsRight, mostAlike, newTable, pause, react, resume, revive, sit, start, tick, view, write, type Table,
} from "../../server/room-games/engine";
import { EMOJI, LIKELY, QUIZ, RATHER, SAME } from "../../server/room-games/content";
import { questionsFor } from "../../server/room-games/daily";
import { COUNT_MS, ROOM_GAMES, TABLE_SEATS, type RoomGameKind } from "@shared/room-games";

/** A table whose people stay (their phones keep asking) unless told to leave. */
function play(kind: RoomGameKind, ids: string[]) {
  let now = 1_000_000;
  const t = newTable({ id: 1, groupId: 1, messageId: 1, kind, startedBy: ids[0], startedByName: ids[0], now });
  const here = new Set(ids);
  for (const id of ids) sit(t, { id, name: id }, now);
  const stay = () => here.forEach((id) => sit(t, { id, name: id }, now));
  return {
    t, here,
    get now() { return now; },
    /** Time passes in quarter seconds, as on the server. */
    pass(ms: number) { for (let left = ms; left > 0; left -= 250) { now += 250; stay(); tick(t, now); } },
    until(phase: Table["phase"], max = 200_000) { for (let i = 0; t.phase !== phase && i * 250 < max; i++) this.pass(250); expect(t.phase).toBe(phase); },
    say(id: string, v: unknown) { return answer(t, id, t.round, v, now); },
    start() { start(t, now); },
  };
}
const right = (t: Table) => (t.rounds[t.round] as any).correct as number;

describe("the table", () => {
  it("waits for the others when whoever started it answers first", () => {
    const g = play("quiz", ["a", "b", "c"]);
    g.start();
    g.until("ask");
    g.say("a", right(g.t));
    g.pass(1_000);
    expect(g.t.phase).toBe("ask");
    g.say("b", right(g.t));
    g.say("c", (right(g.t) + 1) % 4);
    g.pass(250);
    expect(g.t.phase).toBe("show");
    expect(g.t.result).toMatchObject({ type: "choice", correct: right(g.t) });
    expect(g.t.seats.c.score).toBe(0);
    expect(g.t.seats.a.score).toBeGreaterThan(g.t.seats.b.score);
  });

  it("never waits for someone who left, and takes them back with their score", () => {
    const g = play("quiz", ["a", "b"]);
    g.start();
    g.until("ask");
    g.say("a", right(g.t)); g.say("b", right(g.t));
    g.until("show");
    const kept = g.t.seats.b.score;
    g.here.delete("b");
    g.until("ask");
    g.pass(HERE_MS);
    if (g.t.phase === "ask") { g.say("a", right(g.t)); g.pass(250); }
    expect(g.t.phase).not.toBe("ask");
    g.here.add("b");
    g.until("ask");
    g.say("b", right(g.t));
    expect(g.t.seats.b.score).toBe(kept);
    g.say("a", 0);
    g.pass(250);
    expect(g.t.seats.b.score).toBeGreaterThan(kept);
  });

  it("lets someone arrive in the middle and play", () => {
    const g = play("quiz", ["a"]);
    g.start();
    g.until("ask");
    g.say("a", 0);
    g.until("show");
    g.here.add("late");
    g.until("ask");
    g.say("late", right(g.t));
    g.say("a", right(g.t));
    g.pass(250);
    expect(g.t.seats.late.score).toBeGreaterThan(0);
  });

  it("moves on by itself when nobody answers, all the way to the end", () => {
    for (const kind of Object.keys(ROOM_GAMES) as RoomGameKind[]) {
      const g = play(kind, ["a", "b", "c"]);
      g.start();
      if (kind === "two_truths") {
        g.until("lobby");
        expect(g.t.notice).toMatch(/in time/);
        continue;
      }
      g.until("end", 400_000);
      expect(g.t.last).toContain(ROOM_GAMES[kind].name);
    }
  });

  it("asks for enough people, and says how many", () => {
    const g = play("most_likely_to", ["a", "b"]);
    expect(() => g.start()).toThrow(/needs 3 people/);
  });

  it("ignores a second press of Start, and a change of game while playing", () => {
    const g = play("quiz", ["a", "b"]);
    g.start(); g.start();
    expect(g.t.match).toBe(1);
    expect(() => changeGame(g.t, "same_mind", g.now)).toThrow(/Finish this game/);
  });

  it("closes only after ten empty minutes", () => {
    const g = play("quiz", ["a"]);
    g.pass(IDLE_CLOSE_MS + 10_000);
    expect(g.t.phase).toBe("lobby");
    g.here.clear();
    g.pass(IDLE_CLOSE_MS - 5_000);
    expect(g.t.phase).toBe("lobby");
    g.pass(5_000 + HERE_MS + 500);
    expect(g.t.phase).toBe("closed");
  });

  it("seats forty; the next one watches until someone goes", () => {
    const g = play("quiz", Array.from({ length: TABLE_SEATS }, (_, i) => `p${i}`));
    expect(sit(g.t, { id: "x", name: "x" }, g.now).seated).toBe(false);
    g.here.delete("p3");
    g.pass(HERE_MS + 500);
    expect(sit(g.t, { id: "x", name: "x" }, g.now).seated).toBe(true);
  });

  it("gives an open question its time back after a restart", () => {
    const g = play("quiz", ["a", "b"]);
    g.start();
    g.until("ask");
    g.say("a", right(g.t));
    const back: Table = JSON.parse(JSON.stringify(g.t));
    const later = g.now + 60_000;
    revive(back, later);
    sit(back, { id: "a", name: "a" }, later); sit(back, { id: "b", name: "b" }, later);
    expect(tick(back, later)).toBeNull();
    expect(back.phase).toBe("ask");
    answer(back, "b", back.round, 0, later + 1_000);
    expect(tick(back, later + 1_000)).toBe("moved");
    // Left for good, then found hours later: nobody sits through the rest.
    const old: Table = JSON.parse(JSON.stringify(g.t));
    revive(old, g.now + 3_600_000);
    expect(old).toMatchObject({ phase: "lobby", endsAt: null, rounds: [] });
  });
});

describe("pausing", () => {
  it("stops the clock for everyone and picks up where it was", () => {
    const g = play("quiz", ["a", "b"]);
    g.start(); g.until("ask");
    g.pass(4_000);
    const left = g.t.endsAt! - g.now;
    expect(() => pause(g.t, "b", g.now)).toThrow(/Only whoever started/);
    pause(g.t, "a", g.now);
    g.pass(60_000);
    expect(g.t).toMatchObject({ phase: "ask", round: 0 });
    expect(view(g.t, "b", g.now, "x")).toMatchObject({ paused: { by: "a" }, endsAt: null, me: { canRun: false, canResume: false } });
    expect(() => g.say("b", 0)).toThrow(/paused/);
    expect(() => resume(g.t, "b", g.now)).toThrow(/Only whoever started/);
    resume(g.t, "a", g.now);
    expect(g.t.endsAt! - g.now).toBe(left);
    // Time spent paused doesn't cost the speed points.
    g.say("a", right(g.t)); g.say("b", 0); g.pass(250);
    expect(g.t.seats.a.score).toBeGreaterThan(100);
  });

  it("lets anyone carry on once nobody who runs it is left, and closes if forgotten", () => {
    const g = play("quiz", ["a", "b"]);
    g.start(); g.until("ask");
    pause(g.t, "a", g.now);
    g.here.delete("a");
    g.pass(HERE_MS + 500);
    resume(g.t, "b", g.now);
    expect(g.t.endsAt).not.toBeNull();
    g.here.add("a"); g.pass(250);
    pause(g.t, "a", g.now);
    g.here.clear();
    g.pass(IDLE_CLOSE_MS + HERE_MS + 1_000);
    expect(g.t.phase).toBe("closed");
  });

  it("works for a room admin, and only during a game", () => {
    const g = play("quiz", ["a", "b"]);
    expect(() => pause(g.t, "a", g.now)).toThrow(/no game/);
    g.t.seats.b.mod = true;
    g.start(); g.until("show");
    pause(g.t, "b", g.now);
    g.pass(30_000);
    expect(g.t.phase).toBe("show");
  });
});

describe("answers", () => {
  it("keeps the first one, takes late ones only within the grace, and refuses nonsense", () => {
    const g = play("quiz", ["a", "b"]);
    g.start();
    g.until("ask");
    expect(() => g.say("a", 9)).toThrow(/isn't one/);
    expect(() => answer(g.t, "a", g.t.round + 1, 0, g.now)).toThrow(/Time's up/);
    expect(() => answer(g.t, "stranger", 0, 0, g.now)).toThrow(/seat/);
    g.say("a", 1); g.say("a", 2);
    expect(g.t.answers.a.v).toBe(1);
    expect(() => answer(g.t, "b", 0, 0, g.t.endsAt! + GRACE_MS + 1)).toThrow(/Time's up/);
    expect(() => answer(g.t, "b", 0, 0, g.t.endsAt! + GRACE_MS - 1)).not.toThrow();
  });

  it("never sends the answer, or what anyone picked, before it's time", () => {
    const g = play("quiz", ["a", "b"]);
    g.start();
    g.until("ask");
    g.say("a", right(g.t));
    const seen = view(g.t, "b", g.now, "x");
    expect(seen.result).toBeNull();
    expect(JSON.stringify(seen)).not.toMatch(/correct":\d|"picks"/);
    expect(seen.me.answer).toBeNull();
    expect(seen.players.find((p) => p.id === "a")!.done).toBe(true);

    const e = play("emoji_guess", ["a"]);
    e.start();
    e.until("ask");
    expect(JSON.stringify(view(e.t, "a", e.now, "x"))).not.toContain((e.t.rounds[0] as any).answer);

    const l = play("two_truths", ["a", "b"]);
    l.start();
    write(l.t, "a", ["one", "two", "three"], 1, l.now);
    expect(JSON.stringify(view(l.t, "b", l.now, "x"))).not.toContain("three");
  });

  it("doubles the last quiz question", () => {
    const g = play("quiz", ["a"]);
    g.start();
    const gains: number[] = [];
    while (g.t.phase !== "end") {
      g.until("ask");
      const before = g.t.seats.a.score;
      g.say("a", right(g.t));
      g.pass(250);
      gains.push(g.t.seats.a.score - before);
      g.pass(ROOM_GAMES.quiz.showMs + 250);
    }
    expect(gains).toEqual([150, 150, 150, 150, 150, 150, 300]);
    expect(g.t.last).toBe("a scored 1200 on Quiz");
  });

  it("forgives small typos in Emoji Guess, not wrong answers", () => {
    expect(guessIsRight("lion king", ["The Lion King"])).toBe(true);
    expect(guessIsRight("The Loin King", ["The Lion King"])).toBe(true);
    expect(guessIsRight("Spiderman", ["Spider-Man"])).toBe(true);
    expect(guessIsRight("lion", ["The Lion King"])).toBe(false);
    expect(guessIsRight("karibu", ["Karoi"])).toBe(false);
    expect(guessIsRight("  ", ["Kariba"])).toBe(false);
  });

  it("puts the same word together in Same Mind, across languages", () => {
    const g = groupWords([{ id: "a", v: "Meat" }, { id: "b", v: "nyama" }, { id: "c", v: "the meats" }, { id: "d", v: "salad" }, { id: "e", v: "Saladd" }, { id: "f", v: "beer" }]);
    expect(g.map((x) => x.ids)).toEqual([["a", "b", "c"], ["d", "e"], ["f"]]);
  });

  it("pays Same Mind for each match, and Two Truths for spotting and fooling", () => {
    const g = play("same_mind", ["a", "b", "c"]);
    g.start(); g.until("ask");
    g.say("a", "Meat"); g.say("b", "meat"); g.say("c", "salt");
    g.pass(250);
    expect([g.t.seats.a.score, g.t.seats.b.score, g.t.seats.c.score]).toEqual([50, 50, 0]);

    const l = play("two_truths", ["a", "b", "c"]);
    l.start();
    write(l.t, "a", ["I swim", "I fly", "I cook"], 1, l.now);
    for (const x of ["b", "c"]) write(l.t, x, [`${x}1`, `${x}2`, `${x}3`], 0, l.now);
    l.pass(250);
    expect(l.t.phase).toBe("count");
    l.until("ask");
    const r = l.t.rounds[0] as any;
    const [p, q] = ["a", "b", "c"].filter((x) => x !== r.author);
    expect(() => l.say(r.author, 0)).toThrow(/yours/);
    l.say(p, r.lie); l.say(q, (r.lie + 1) % 3);
    l.pass(250);
    expect(l.t.phase).toBe("show");
    expect([l.t.seats[p].score, l.t.seats[q].score, l.t.seats[r.author].score]).toEqual([100, 0, 50]);
  });

  it("won't take a vote for yourself", () => {
    const g = play("most_likely_to", ["a", "b", "c"]);
    g.start(); g.until("ask");
    expect(() => g.say("a", "a")).toThrow(/yourself/);
    g.say("a", "b"); g.say("b", "c"); g.say("c", "b");
    g.pass(250);
    expect(g.t.titles).toEqual([{ text: (g.t.rounds[0] as any).text, names: ["b"] }]);
  });
});

describe("who's most like you", () => {
  it("counts shared questions, wants three of them, and leaves out blocked people", () => {
    const g = play("would_you_rather", ["a", "b", "c", "d"]);
    g.t.sides = [{ a: "a", b: "a", c: "b", d: "a" }, { a: "b", b: "b", c: "b" }, { a: "a", b: "b", c: "b" }, { a: "a", b: "a", c: "b" }];
    expect(mostAlike(g.t, "a")).toEqual({ id: "b", name: "b", same: 3, of: 4 });
    g.t.seats.a.hide = ["b"];
    expect(mostAlike(g.t, "a")).toEqual({ id: "c", name: "c", same: 1, of: 4 });
    expect(mostAlike(g.t, "d")).toBeNull();
  });
});

describe("questions", () => {
  it("doesn't repeat one in a room until it has asked them all", () => {
    const g = play("same_mind", ["a", "b"]);
    const seen: string[] = [];
    for (let i = 0; i < Math.floor(SAME.length / 6); i++) {
      g.start();
      seen.push(...g.t.rounds.map((r) => (r as any).text));
      g.t.phase = "end";
    }
    expect(new Set(seen).size).toBe(seen.length);
    g.start();
    expect(new Set(g.t.rounds.map((r) => (r as any).text)).size).toBe(6);
  });

  it("has the banks the plan promised, with nothing doubled or broken", () => {
    expect(QUIZ.length).toBeGreaterThanOrEqual(180);
    expect(RATHER.length).toBeGreaterThanOrEqual(60);
    expect(LIKELY.length).toBeGreaterThanOrEqual(40);
    expect(SAME.length).toBeGreaterThanOrEqual(50);
    expect(EMOJI.length).toBeGreaterThanOrEqual(50);
    for (const q of QUIZ) expect(new Set(q.slice(1)).size, q[0]).toBe(4);
    for (const keys of [QUIZ.map((q) => q[0]), RATHER.map((r) => r[0]), [...LIKELY], [...SAME], EMOJI.map((e) => e.a)]) {
      expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    }
    // Every emoji answer is reachable by typing it.
    for (const e of EMOJI) expect(guessIsRight(e.a, [e.a, ...(e.also ?? [])]), e.a).toBe(true);
  });

  it("gives everyone the same five a day, new ones tomorrow", () => {
    expect(questionsFor(20_000)).toEqual(questionsFor(20_000));
    const month = Array.from({ length: 30 }, (_, d) => questionsFor(20_000 + d)).flat();
    expect(new Set(month.map((q) => q.text)).size).toBe(150);
    for (const q of month) expect(QUIZ.find((x) => x[0] === q.text)![1]).toBe(q.options[q.correct]);
    expect(new Set(month.map((q) => q.correct)).size).toBe(4);
  });
});

it("counts down before the first question, and holds reactions back from a flood", () => {
  const g = play("quiz", ["a"]);
  g.start();
  g.pass(COUNT_MS - 250);
  expect(g.t.phase).toBe("count");
  g.pass(500);
  expect(g.t.phase).toBe("ask");
  expect(react(g.t, "a", "🔥", g.now)).toBe(true);
  expect(react(g.t, "a", "🔥", g.now + 100)).toBe(false);
});
