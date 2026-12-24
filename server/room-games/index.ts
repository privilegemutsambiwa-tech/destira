// Lounge rooms: games. One table per room (shared/room-games.ts); the rules
// are in engine.ts, this file keeps tables running and tells phones.
//   GET  /api/groups/:id/play            the games page: table, daily quiz, the week's board
//   POST /api/groups/:id/play            { kind } opens the room's table, or takes you to it
//   GET  /api/groups/:id/ask-idea        a Would You Rather to post as a poll
//   GET  /api/room-games/:id?since=      the table; waits for the next change when nothing's new
//   POST /api/room-games/:id/start | game { kind } | answer { round, v } | write { statements, lie } | react { r }
//        | pause | resume | stop, for whoever opened the table and the room's owner and admins
//   GET  /api/messages/:id/room-game     the chat card
//
// Live tables are held in memory (one server process), and written to
// room_games as they change, so a restart or a deploy carries on mid-game.
// Phones hold one request open and hear back when something happens, up to
// 20 seconds: no polling every second, which costs members data.
import type { Express, Request, Response } from "express";
import { and, desc, eq, gt, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import { db } from "../db";
import { blockedUsers, groupMembers, groupMessages, groups, polls, pollOptions, roomGames, roomGameScores } from "@shared/schema";
import {
  ROOM_GAMES, TABLE_REACTIONS, isRoomGameKind, type DailyBoardRow, type GamesHub, type RoomGameKind, type TableCard, type TableView,
} from "@shared/room-games";
import { postingState } from "../lounge-moderation";
import { notify } from "../push";
import { filterReason } from "../room-safety";
import { requireGroupMessageAccess } from "../routes/shared";
import { hereNow } from "../room-live";
import { dailyQuizFor, ensureDailyQuizSchema, registerDailyQuizRoutes } from "./daily";
import { RATHER } from "./content";
import {
  TableError, answer, changeGame, hereList, mayRun, newTable, pause, react, resume, revive, sit, start, stop, tick, view, write, type Table,
} from "./engine";

const HOLD_MS = 20_000;
const LOOP_MS = 250;
/** An empty table younger than this is reused, so nobody can fill a chat with cards. */
const REUSE_MS = 10 * 60_000;
/** A room hears "a game is on" at most this often. */
const CALL_GAP_MS = 3 * 3600e3;
const CALL_MAX = 200;

export async function ensureRoomGamesSchema(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS room_games (
    id serial PRIMARY KEY,
    group_id integer NOT NULL,
    message_id integer,
    kind text NOT NULL,
    status text NOT NULL DEFAULT 'open',
    started_by varchar NOT NULL,
    playing integer NOT NULL DEFAULT 0,
    rev integer NOT NULL DEFAULT 0,
    state jsonb NOT NULL,
    created_at timestamp DEFAULT now(),
    updated_at timestamp DEFAULT now()
  )`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS room_games_one_open_idx ON room_games (group_id) WHERE status = 'open'`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS room_games_message_idx ON room_games (message_id)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS room_game_scores (
    id serial PRIMARY KEY,
    game_id integer NOT NULL,
    match integer NOT NULL,
    group_id integer NOT NULL,
    user_id varchar NOT NULL,
    kind text NOT NULL,
    points integer NOT NULL,
    created_at timestamp NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS room_game_scores_once_idx ON room_game_scores (game_id, match, user_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS room_game_scores_week_idx ON room_game_scores (group_id, created_at)`);
  await ensureDailyQuizSchema();
}

// ── tables in memory ───────────────────────────────────────────────────

/** Changes with every start of the server, so a phone never waits on an old count. */
const BOOT = Date.now().toString(36);
const live = new Map<number, Table>();
const loading = new Map<number, Promise<Table | null>>();
type Waiter = { userId: string; wake: () => void };
const waiting = new Map<number, Set<Waiter>>();
const wakeTimers = new Map<number, NodeJS.Timeout>();
const saveTimers = new Map<number, NodeJS.Timeout>();
/** Who was here at the last look, to notice someone coming or going. */
const hereSeen = new Map<number, string>();

const tokenOf = (t: Table) => `${BOOT}.${t.rev}`;

function wakeAll(id: number) {
  clearTimeout(wakeTimers.get(id));
  wakeTimers.delete(id);
  for (const w of Array.from(waiting.get(id) ?? [])) w.wake();
}

async function save(t: Table): Promise<void> {
  clearTimeout(saveTimers.get(t.id));
  saveTimers.delete(t.id);
  const closed = t.phase === "closed";
  // A closed table keeps what the chat card and the next table need, no more.
  const state = closed ? { last: t.last, used: t.used, startedByName: t.startedByName } : t;
  try {
    await db.update(roomGames)
      .set({ state, rev: t.rev, kind: t.kind, status: closed ? "closed" : "open", playing: closed ? 0 : hereList(t, Date.now()).length, updatedAt: new Date() })
      .where(and(eq(roomGames.id, t.id), lte(roomGames.rev, t.rev)));
  } catch (e) {
    console.error(`[room-games] couldn't save table ${t.id}:`, e);
  }
}

/** Something changed: phones hear at once for a new phase, else within a blink. */
function changed(t: Table, big = false) {
  t.rev += 1;
  if (big) {
    wakeAll(t.id);
    void save(t);
    return;
  }
  if (!wakeTimers.has(t.id)) wakeTimers.set(t.id, setTimeout(() => wakeAll(t.id), 120));
  if (!saveTimers.has(t.id)) saveTimers.set(t.id, setTimeout(() => void save(t), 800));
}

async function saveScores(t: Table): Promise<void> {
  const rows = (t.end?.ranking ?? []).filter((r) => r.score > 0)
    .map((r) => ({ gameId: t.id, match: t.match, groupId: t.groupId, userId: r.id, kind: t.kind, points: r.score }));
  if (rows.length) await db.insert(roomGameScores).values(rows).onConflictDoNothing();
}

function forget(t: Table) {
  live.delete(t.id);
  hereSeen.delete(t.id);
}

let loop: NodeJS.Timeout | null = null;
function runLoop() {
  if (loop) return;
  loop = setInterval(() => {
    const now = Date.now();
    for (const t of Array.from(live.values())) {
      try {
        // A phone holding a request open is at the table.
        for (const w of Array.from(waiting.get(t.id) ?? [])) if (t.seats[w.userId]) t.seats[w.userId].seen = now;
        const what = tick(t, now);
        const here = hereList(t, now).map((s) => s.id).sort().join();
        const moved = here !== hereSeen.get(t.id);
        hereSeen.set(t.id, here);
        if (what === "finished") saveScores(t).catch((e) => console.error("[room-games] scores not saved:", e));
        if (what) changed(t, true);
        else if (moved) changed(t);
        if (what === "closed") forget(t);
      } catch (e) {
        // One broken table must not stop the others.
        console.error(`[room-games] table ${t.id} failed:`, e);
        t.phase = "closed";
        changed(t, true);
        forget(t);
      }
    }
    if (!live.size && loop) {
      clearInterval(loop);
      loop = null;
    }
  }, LOOP_MS);
}

function keep(t: Table) {
  live.set(t.id, t);
  runLoop();
}

/** The table, from memory or as it was last written. Null when it's closed or never was. */
async function tableById(id: number): Promise<Table | null> {
  const t = live.get(id);
  if (t) return t;
  const busy = loading.get(id);
  if (busy) return busy;
  const p = (async () => {
    const [row] = await db.select().from(roomGames).where(eq(roomGames.id, id));
    if (!row || row.status !== "open") return null;
    const back = row.state as Table;
    revive(back, Date.now());
    keep(back);
    return back;
  })().finally(() => loading.delete(id));
  loading.set(id, p);
  return p;
}

async function openTableOf(groupId: number): Promise<Table | null> {
  for (const t of Array.from(live.values())) if (t.groupId === groupId) return t;
  const [row] = await db.select({ id: roomGames.id }).from(roomGames).where(and(eq(roomGames.groupId, groupId), eq(roomGames.status, "open")));
  return row ? tableById(row.id) : null;
}

// ── members ────────────────────────────────────────────────────────────

type Member = { name: string; hide: string[]; mod: boolean; at: number };
const members = new Map<string, Member>();
const MEMBER_MS = 30_000;

/** Checked against the database at most every 30 seconds per person. */
async function memberOf(groupId: number, userId: string): Promise<Member | null> {
  const key = `${groupId}:${userId}`;
  const had = members.get(key);
  if (had && Date.now() - had.at < MEMBER_MS) return had;
  const [m] = await db.select({ nickname: groupMembers.nickname, role: groupMembers.role }).from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
  if (!m) {
    members.delete(key);
    return null;
  }
  const blocks = await db.select({ a: blockedUsers.blockerId, b: blockedUsers.blockedId }).from(blockedUsers)
    .where(or(eq(blockedUsers.blockerId, userId), eq(blockedUsers.blockedId, userId)));
  const out = { name: m.nickname || "Someone", hide: blocks.map((r) => (r.a === userId ? r.b : r.a)), mod: m.role === "owner" || m.role === "admin", at: Date.now() };
  if (members.size > 5_000) members.clear();
  members.set(key, out);
  return out;
}

// ── opening a table ────────────────────────────────────────────────────

/** Why this member can't open a table here, or null. The same rules as posting. */
async function cantPlay(groupId: number, userId: string): Promise<string | null> {
  const [room] = await db.select().from(groups).where(eq(groups.id, groupId));
  const [m] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
  if (!room || !m) return "Join the room first";
  const st = await postingState(room, m);
  if (st.mutedUntil) return "A moderator has paused your messages in this room";
  if (!st.rulesAccepted) return "Read the room rules in the chat first";
  return null;
}

export async function openTable(groupId: number, userId: string, kind: RoomGameKind, now = Date.now()): Promise<{ id: number; fresh: boolean }> {
  const me = await memberOf(groupId, userId);
  if (!me) throw new TableError("Join the room first", 403);
  const there = await openTableOf(groupId);
  if (there) {
    const [row] = await db.select({ createdAt: roomGames.createdAt }).from(roomGames).where(eq(roomGames.id, there.id));
    const age = now - new Date(row?.createdAt ?? now).getTime();
    if (hereList(there, now).length || age < REUSE_MS) {
      // Only a table nobody else is at changes game this way; otherwise you
      // sit down and change it there, where the others can see.
      const others = hereList(there, now).some((p) => p.id !== userId);
      if (!others && there.kind !== kind && (there.phase === "lobby" || there.phase === "end")) {
        changeGame(there, kind, now);
        changed(there, true);
      }
      return { id: there.id, fresh: false };
    }
    // Everyone left it a while ago, and its card is far up the chat.
    there.phase = "closed";
    changed(there, true);
    forget(there);
    await save(there);
  }
  const why = await cantPlay(groupId, userId);
  if (why) throw new TableError(why, 403);
  const [before] = await db.select({ state: roomGames.state }).from(roomGames).where(eq(roomGames.groupId, groupId)).orderBy(desc(roomGames.id)).limit(1);
  const [msg] = await db.insert(groupMessages)
    .values({ groupId, userId, nickname: me.name, content: ROOM_GAMES[kind].name, contentType: "game" }).returning({ id: groupMessages.id });
  const blank = newTable({ id: 0, groupId, messageId: msg.id, kind, startedBy: userId, startedByName: me.name, used: (before?.state as any)?.used, now });
  const [row] = await db.insert(roomGames).values({ groupId, messageId: msg.id, kind, startedBy: userId, state: blank })
    .onConflictDoNothing().returning({ id: roomGames.id });
  if (!row) {
    // Two people started a game in the same instant: one card, one table.
    await db.delete(groupMessages).where(eq(groupMessages.id, msg.id));
    const other = await openTableOf(groupId);
    if (!other) throw new TableError("Couldn't start that. Try again.");
    return { id: other.id, fresh: false };
  }
  const t = { ...blank, id: row.id };
  sit(t, { id: userId, name: me.name, hide: me.hide, mod: me.mod }, now);
  keep(t);
  await save(t);
  return { id: t.id, fresh: true };
}

/** Ends the game for everyone. Ending one that's already over is fine. */
export async function stopTable(id: number, userId: string): Promise<void> {
  const t = await tableById(id);
  if (!t) return;
  const me = await memberOf(t.groupId, userId);
  if (!me) throw new TableError("Join the room first", 403);
  if (!mayRun(t, userId, me.mod)) throw new TableError("Only whoever started the game can end it.", 403);
  stop(t, me.name);
  t.rev += 1;
  wakeAll(t.id);
  // Written before it's dropped, so nothing loads it back as open.
  await save(t);
  forget(t);
}

/** Tells the room a game is on: daytime, unmuted members only, once in three hours. */
export async function callTheRoom(gameId: number, now = new Date()): Promise<number> {
  const hour = (now.getUTCHours() + 2) % 24; // Harare
  if (hour < 8 || hour >= 21) return 0;
  const [g] = await db.select().from(roomGames).where(eq(roomGames.id, gameId));
  if (!g) return 0;
  const [recent] = await db.select({ id: roomGames.id }).from(roomGames)
    .where(and(eq(roomGames.groupId, g.groupId), lt(roomGames.id, g.id), gte(roomGames.createdAt, new Date(now.getTime() - CALL_GAP_MS)))).limit(1);
  if (recent) return 0;
  const [room] = await db.select({ name: groups.name }).from(groups).where(eq(groups.id, g.groupId));
  const starter = await memberOf(g.groupId, g.startedBy);
  const list = await db.select({ userId: groupMembers.userId }).from(groupMembers)
    .where(and(eq(groupMembers.groupId, g.groupId), sql`coalesce(${groupMembers.isMuted}, false) = false`)).limit(CALL_MAX);
  const hide = new Set([g.startedBy, ...(starter?.hide ?? [])]);
  const to = list.filter((m) => !hide.has(m.userId));
  const name = ROOM_GAMES[g.kind as RoomGameKind]?.name ?? "A game";
  for (const m of to) {
    await notify(m.userId, "lounge", {
      type: "room_game",
      title: `${name} in ${room?.name ?? "your room"}`,
      body: `${starter?.name ?? "Someone"} opened a table. About ${ROOM_GAMES[g.kind as RoomGameKind]?.length ?? "2 min"} a game.`,
      url: `/lounge/group/${g.groupId}/games/${g.id}`,
      tag: `room-game-${g.groupId}`,
    }, { dedupeKey: `room-game:${g.id}:${m.userId}` }).catch(() => {});
  }
  return to.length;
}

// ── what the chat and the lists show ───────────────────────────────────

function cardOf(t: Table, canEnd: boolean): TableCard {
  const n = hereList(t, Date.now()).length;
  const status =
    t.phase === "closed" ? "Finished"
      : t.paused ? "Paused"
      : t.phase === "lobby" ? "Waiting to start"
        : t.phase === "write" ? "Writing"
          : t.phase === "end" ? "Between games"
            : `Question ${t.round + 1} of ${t.rounds.length}`;
  return { id: t.id, kind: t.kind, open: t.phase !== "closed", playing: n, startedByName: t.startedByName, status, last: t.last, canEnd: canEnd && t.phase !== "closed" };
}

export async function cardForMessage(messageId: number, viewerId: string): Promise<TableCard> {
  const [row] = await db.select().from(roomGames).where(eq(roomGames.messageId, messageId));
  // Games from before December 2026 have no table.
  if (!row) return { id: null, kind: null, open: false, playing: 0, startedByName: null, status: "Finished", last: null, canEnd: false };
  const t = row.status === "open" ? await tableById(row.id) : null;
  if (t) return cardOf(t, mayRun(t, viewerId, (await memberOf(t.groupId, viewerId))?.mod ?? false));
  const s = row.state as { last?: string | null; startedByName?: string };
  return { id: row.id, kind: row.kind as RoomGameKind, open: false, playing: 0, startedByName: s.startedByName ?? null, status: "Finished", last: s.last ?? null, canEnd: false };
}

/** Points from the last seven days, for people still in the room. */
export async function weekBoard(groupId: number, now = Date.now()): Promise<DailyBoardRow[]> {
  const total = sql<number>`sum(${roomGameScores.points})::int`;
  const rows = await db.select({ id: roomGameScores.userId, name: groupMembers.nickname, points: total })
    .from(roomGameScores)
    .innerJoin(groupMembers, and(eq(groupMembers.groupId, roomGameScores.groupId), eq(groupMembers.userId, roomGameScores.userId)))
    .where(and(eq(roomGameScores.groupId, groupId), gt(roomGameScores.createdAt, new Date(now - 7 * 86400e3))))
    .groupBy(roomGameScores.userId, groupMembers.nickname)
    .orderBy(desc(total))
    .limit(5);
  return rows.map((r) => ({ id: r.id, name: r.name || "Someone", points: Number(r.points), place: rows.filter((x) => Number(x.points) > Number(r.points)).length + 1 }));
}

/** A question this room hasn't had as a poll lately. */
export async function askIdea(groupId: number): Promise<{ a: string; b: string }> {
  const recent = await db.select({ text: pollOptions.text }).from(polls).innerJoin(pollOptions, eq(pollOptions.pollId, polls.id))
    .where(eq(polls.groupId, groupId)).orderBy(desc(polls.id)).limit(80);
  const had = new Set(recent.map((r) => r.text));
  const fresh = RATHER.filter(([a]) => !had.has(a));
  const list = fresh.length ? fresh : RATHER;
  const [a, b] = list[Math.floor(Math.random() * list.length)];
  return { a, b };
}

/** Tables nobody came back to after a restart. */
export async function sweepTables(now = Date.now()): Promise<void> {
  const old = await db.select({ id: roomGames.id }).from(roomGames)
    .where(and(eq(roomGames.status, "open"), lt(roomGames.updatedAt, new Date(now - 30 * 60_000))));
  const ids = old.map((r) => r.id).filter((id) => !live.has(id));
  if (ids.length) await db.update(roomGames).set({ status: "closed", playing: 0 }).where(inArray(roomGames.id, ids));
}
let sweeper: NodeJS.Timeout | null = null;

// ── routes ─────────────────────────────────────────────────────────────

export function registerRoomGameRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  ensureRoomGamesSchema().then(() => sweepTables()).catch((e) => console.error("[room-games] schema check failed:", e));
  if (!sweeper) sweeper = setInterval(() => sweepTables().catch((e) => console.error("[room-games] sweep failed:", e)), 10 * 60_000);
  registerDailyQuizRoutes(app, getUserId);

  const num = (v: string) => Number.parseInt(v, 10);
  const fail = (res: Response, e: unknown, what: string) => {
    if (e instanceof TableError) return res.status(e.status).json({ message: e.message });
    console.error(`[room-games] ${what}:`, e);
    res.status(500).json({ message: "Something went wrong. Try again." });
  };

  app.get("/api/groups/:id/play", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = num(req.params.id);
    try {
      const me = await memberOf(groupId, userId);
      if (!me) return res.status(403).json({ message: "Join the room first" });
      const [t, daily, week, no] = await Promise.all([openTableOf(groupId), dailyQuizFor(userId, groupId), weekBoard(groupId), cantPlay(groupId, userId)]);
      const around = new Set([userId, ...hereNow(groupId), ...(t ? hereList(t, Date.now()).map((s) => s.id) : [])]);
      const hub: GamesHub = { table: t ? cardOf(t, mayRun(t, userId, me.mod)) : null, hereNow: around.size, daily, week, cantPlay: no };
      res.json(hub);
    } catch (e) {
      fail(res, e, "games page");
    }
  });

  app.post("/api/groups/:id/play", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    if (!isRoomGameKind(req.body?.kind)) return res.status(400).json({ message: "Pick a game" });
    try {
      const { id, fresh } = await openTable(num(req.params.id), userId, req.body.kind);
      res.status(fresh ? 201 : 200).json({ id });
      if (fresh) callTheRoom(id).catch((e) => console.error("[room-games] couldn't tell the room:", e));
    } catch (e) {
      fail(res, e, "open a table");
    }
  });

  app.get("/api/groups/:id/ask-idea", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = num(req.params.id);
    try {
      if (!(await memberOf(groupId, userId))) return res.status(403).json({ message: "Join the room first" });
      res.json(await askIdea(groupId));
    } catch (e) {
      fail(res, e, "question idea");
    }
  });

  app.get("/api/messages/:messageId/room-game", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      const access = await requireGroupMessageAccess(num(req.params.messageId), userId);
      if (!access.ok) return res.status(access.status).json(access.body);
      res.json(await cardForMessage(access.message.id, userId));
    } catch (e) {
      fail(res, e, "chat card");
    }
  });

  /** Finds the table, checks the member, and takes their seat. */
  async function atTable(req: Request<any>, userId: string): Promise<{ t: Table; me: Member; full: boolean }> {
    const t = await tableById(num(req.params.id));
    if (!t) throw new TableError("This table has closed.", 410);
    const me = await memberOf(t.groupId, userId);
    if (!me) throw new TableError("Join the room first", 403);
    const s = sit(t, { id: userId, name: me.name, hide: me.hide, mod: me.mod }, Date.now());
    if (s.changed) changed(t);
    return { t, me, full: !s.seated };
  }

  app.get("/api/room-games/:id", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      const { t, full } = await atTable(req, userId);
      const send = () => {
        if (res.writableEnded || res.destroyed) return;
        res.setHeader("Cache-Control", "no-store");
        res.json(view(t, userId, Date.now(), tokenOf(t), full) satisfies TableView);
      };
      if (req.query.since !== tokenOf(t)) return send();
      const list = waiting.get(t.id) ?? new Set<Waiter>();
      waiting.set(t.id, list);
      const done = () => {
        clearTimeout(timer);
        list.delete(w);
        if (!list.size && waiting.get(t.id) === list) waiting.delete(t.id);
      };
      const w: Waiter = { userId, wake: () => { done(); send(); } };
      const timer = setTimeout(w.wake, HOLD_MS);
      list.add(w);
      res.on("close", done);
    } catch (e) {
      fail(res, e, "table");
    }
  });

  /** Every move answers with the table as it is after it. */
  const move = (path: string, run: (t: Table, userId: string, body: any) => Promise<{ big?: boolean; quiet?: boolean; extra?: object } | void>) =>
    app.post(`/api/room-games/:id/${path}`, async (req, res) => {
      const userId = getUserId(req);
      if (!userId) return res.sendStatus(401);
      try {
        const { t, full } = await atTable(req, userId);
        if (full) throw new TableError("The table is full. You can watch until a seat frees up.");
        const r = (await run(t, userId, req.body ?? {})) ?? {};
        if (!r.quiet) changed(t, r.big);
        res.json({ ...view(t, userId, Date.now(), tokenOf(t)), ...r.extra });
      } catch (e) {
        fail(res, e, path);
      }
    });

  const checkText = async (t: Table, userId: string, text: string) => {
    const [m] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, t.groupId), eq(groupMembers.userId, userId)));
    const why = m ? await filterReason(t.groupId, m, text) : null;
    if (why) throw new TableError(why, 422);
  };

  move("start", async (t) => {
    const before = t.match;
    start(t, Date.now());
    return { big: true, quiet: t.match === before };
  });
  move("pause", async (t, userId) => {
    pause(t, userId, Date.now());
    return { big: true };
  });
  move("resume", async (t, userId) => {
    resume(t, userId, Date.now());
    return { big: true };
  });
  move("game", async (t, _u, body) => {
    if (!isRoomGameKind(body.kind)) throw new TableError("Pick a game", 400);
    changeGame(t, body.kind, Date.now());
    return { big: true };
  });
  move("answer", async (t, userId, body) => {
    // Judged by when it arrived, before the word filter takes its time.
    const at = Date.now();
    if (t.kind === "same_mind" && typeof body.v === "string") await checkText(t, userId, body.v);
    const { correct } = answer(t, userId, body.round, body.v, at);
    return { quiet: correct === false, extra: { correct } };
  });
  move("write", async (t, userId, body) => {
    if (Array.isArray(body.statements)) await checkText(t, userId, body.statements.filter((s: unknown) => typeof s === "string").join("\n"));
    write(t, userId, body.statements, body.lie, Date.now());
  });
  move("react", async (t, userId, body) => {
    if (!TABLE_REACTIONS.includes(body.r)) throw new TableError("Pick a reaction", 400);
    return { quiet: !react(t, userId, body.r, Date.now()) };
  });

  // Its own route: ending a game must work without a seat at it, from the
  // chat card or when the table is full.
  app.post("/api/room-games/:id/stop", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      await stopTable(num(req.params.id), userId);
      res.json({ ok: true });
    } catch (e) {
      fail(res, e, "stop");
    }
  });

  // Phones still on the app from before December 2026: nothing live to list,
  // and starting an old game says what to do.
  app.get("/api/groups/:id/games/active", (_req, res) => res.json({ games: [], recent: [] }));
  app.post("/api/groups/:id/games", (_req, res) => res.status(410).json({ message: "Games are new. Close Destira and open it again to play." }));
}

/** For tests: drops everything held in memory, as a restart would. */
export function forgetTables() {
  for (const t of Array.from(live.values())) forget(t);
  for (const s of Array.from(saveTimers.values())) clearTimeout(s);
  for (const s of Array.from(wakeTimers.values())) clearTimeout(s);
  saveTimers.clear();
  wakeTimers.clear();
  members.clear();
}
export const tableInMemory = (id: number) => tableById(id);
