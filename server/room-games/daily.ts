// Today's five: the same five quiz questions for every member each day, one
// try, on the board of every room they're in. Changes at midnight in Harare.
//   GET  /api/daily-quiz?groupId=   where I am, my streak, the room's board
//   POST /api/daily-quiz/next       opens my next question (its clock starts now)
//   POST /api/daily-quiz/answer     { index, choice } choice -1 = ran out of time
import type { Express, Request } from "express";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "../db";
import { dailyQuizPlays, groupMembers } from "@shared/schema";
import {
  DAILY_ASK_MS, DAILY_QUESTIONS, QUIZ_POINTS, SPEED_POINTS, type DailyAnswer, type DailyQuestion, type DailyQuizView,
} from "@shared/room-games";
import { QUIZ } from "./content";

const LAG_MS = 400;
const GRACE_MS = 1_500;
const DAY_MS = 86_400_000;

export async function ensureDailyQuizSchema(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS daily_quiz_plays (
    id serial PRIMARY KEY,
    user_id varchar NOT NULL,
    day text NOT NULL,
    marks jsonb NOT NULL DEFAULT '[]'::jsonb,
    points integer NOT NULL DEFAULT 0,
    asked_at timestamp,
    finished_at timestamp
  )`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS daily_quiz_plays_day_idx ON daily_quiz_plays (user_id, day)`);
}

/** Harare is UTC+2 all year. */
const dayNumber = (now: number) => Math.floor((now + 2 * 3600e3) / DAY_MS);
const dayKey = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** The day's questions: a fixed walk through the bank, so none repeats until all have run. */
export function questionsFor(day: number): { text: string; options: string[]; correct: number }[] {
  let step = 71;
  while (gcd(step, QUIZ.length) !== 1) step += 2;
  return Array.from({ length: DAILY_QUESTIONS }, (_, k) => {
    const n = day * DAILY_QUESTIONS + k;
    const q = QUIZ[(n * step) % QUIZ.length];
    const wrong = [q[2], q[3], q[4]];
    // Same order for everyone, different from day to day.
    const correct = (n * 7 + Math.floor(n / 3)) % 4;
    return { text: q[0], options: [...wrong.slice(0, correct), q[1], ...wrong.slice(correct)], correct };
  });
}

async function playOf(userId: string, day: string) {
  const [p] = await db.select().from(dailyQuizPlays).where(and(eq(dailyQuizPlays.userId, userId), eq(dailyQuizPlays.day, day)));
  return p;
}

/** Days in a row finished, up to today (or yesterday, if today is still open). */
async function streakOf(userId: string, today: number): Promise<number> {
  const rows = await db.select({ day: dailyQuizPlays.day }).from(dailyQuizPlays)
    .where(and(eq(dailyQuizPlays.userId, userId), isNotNull(dailyQuizPlays.finishedAt))).orderBy(desc(dailyQuizPlays.day)).limit(400);
  const days = new Set(rows.map((r) => r.day));
  let n = days.has(dayKey(today)) ? today : today - 1;
  let streak = 0;
  while (days.has(dayKey(n))) { streak++; n--; }
  return streak;
}

export async function dailyQuizFor(userId: string, groupId: number | null, now = Date.now()): Promise<DailyQuizView> {
  const n = dayNumber(now);
  const day = dayKey(n);
  const [mine, streak, rows] = await Promise.all([
    playOf(userId, day),
    streakOf(userId, n),
    groupId == null ? [] : db.select({ id: dailyQuizPlays.userId, name: groupMembers.nickname, points: dailyQuizPlays.points })
      .from(dailyQuizPlays)
      .innerJoin(groupMembers, and(eq(groupMembers.userId, dailyQuizPlays.userId), eq(groupMembers.groupId, groupId)))
      .where(and(eq(dailyQuizPlays.day, day), isNotNull(dailyQuizPlays.finishedAt)))
      .orderBy(desc(dailyQuizPlays.points)).limit(10),
  ]);
  const marks = mine?.marks ?? [];
  return {
    day, total: DAILY_QUESTIONS, answered: marks.length, done: !!mine?.finishedAt, points: mine?.points ?? 0, streak, marks,
    board: rows.map((r) => ({ id: r.id, name: r.name || "Someone", points: r.points, place: rows.filter((x) => x.points > r.points).length + 1 })),
  };
}

type Fail = { error: number; message: string };

/** Writes one mark, unless another phone already did. */
async function mark(id: number, marks: boolean[], right: boolean, points: number, now: number): Promise<boolean> {
  const next = [...marks, right];
  const done = await db.update(dailyQuizPlays)
    .set({ marks: next, points, askedAt: null, finishedAt: next.length >= DAILY_QUESTIONS ? new Date(now) : null })
    .where(and(eq(dailyQuizPlays.id, id), sql`jsonb_array_length(${dailyQuizPlays.marks}) = ${marks.length}`))
    .returning({ id: dailyQuizPlays.id });
  return done.length > 0;
}

export async function nextDaily(userId: string, now = Date.now()): Promise<DailyQuestion | Fail> {
  const n = dayNumber(now);
  await db.insert(dailyQuizPlays).values({ userId, day: dayKey(n) }).onConflictDoNothing();
  let p = (await playOf(userId, dayKey(n)))!;
  // Closed the app on an open question: its time ran out while they were away.
  if (p.askedAt && now - p.askedAt.getTime() > DAILY_ASK_MS + GRACE_MS) {
    await mark(p.id, p.marks, false, p.points, now);
    p = (await playOf(userId, dayKey(n)))!;
  }
  if (p.finishedAt) return { error: 409, message: "You've played today's five. New ones at midnight." };
  // Opened twice keeps the first clock.
  const asked = p.askedAt?.getTime() ?? now;
  if (!p.askedAt) await db.update(dailyQuizPlays).set({ askedAt: new Date(now) }).where(eq(dailyQuizPlays.id, p.id));
  const index = p.marks.length;
  const q = questionsFor(n)[index];
  return { index, total: DAILY_QUESTIONS, text: q.text, options: q.options, now, startsAt: asked, endsAt: asked + DAILY_ASK_MS };
}

export async function answerDaily(userId: string, index: unknown, choice: unknown, now = Date.now()): Promise<DailyAnswer | Fail> {
  const n = dayNumber(now);
  const p = await playOf(userId, dayKey(n));
  if (!p || !p.askedAt || p.finishedAt || index !== p.marks.length) return { error: 409, message: "That question has closed." };
  const q = questionsFor(n)[p.marks.length];
  const ms = now - p.askedAt.getTime();
  const right = choice === q.correct && ms <= DAILY_ASK_MS + GRACE_MS;
  const points = right ? QUIZ_POINTS + Math.round(SPEED_POINTS * (1 - Math.min(1, Math.max(0, ms - LAG_MS) / DAILY_ASK_MS))) : 0;
  if (!(await mark(p.id, p.marks, right, p.points + points, now))) return { error: 409, message: "That question has closed." };
  return { correct: q.correct, points, total: p.points + points, done: p.marks.length + 1 >= DAILY_QUESTIONS };
}

export function registerDailyQuizRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.get("/api/daily-quiz", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const g = Number.parseInt(String(req.query.groupId ?? ""), 10);
    try {
      const inRoom = Number.isFinite(g) && (await db.select({ id: groupMembers.id }).from(groupMembers).where(and(eq(groupMembers.groupId, g), eq(groupMembers.userId, userId)))).length > 0;
      res.json(await dailyQuizFor(userId, inRoom ? g : null));
    } catch (e) {
      console.error("[daily-quiz] load:", e);
      res.status(500).json({ message: "Couldn't load today's quiz" });
    }
  });
  const post = (path: string, run: (userId: string, body: any) => Promise<object>) =>
    app.post(`/api/daily-quiz/${path}`, async (req, res) => {
      const userId = getUserId(req);
      if (!userId) return res.sendStatus(401);
      try {
        const r: any = await run(userId, req.body ?? {});
        if (r.error) return res.status(r.error).json({ message: r.message });
        res.json(r);
      } catch (e) {
        console.error(`[daily-quiz] ${path}:`, e);
        res.status(500).json({ message: "Something went wrong. Try again." });
      }
    });
  post("next", (userId) => nextDaily(userId));
  post("answer", (userId, b) => answerDaily(userId, b.index, b.choice));
}
