// First session "aha" test (Part H4, shared/first-session.ts). A member who
// has just done Essentials is put in one arm, once: "people_first" sees 3 real
// people who fit before the twin questions, "twin_first" keeps today's order.
// Members who already finished the twin questions or already liked someone
// are never put in the test. FIRST_SESSION_TEST=off stops new assignments
// (everyone gets today's order); members already in an arm keep it.
import type { Express, Request } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { experimentArms, matches, profiles } from "@shared/schema";
import { FIRST_SESSION_ARMS, FIRST_SESSION_EXPERIMENT, firstSessionNext, pickArm, type FirstSessionArm } from "@shared/first-session";

export async function ensureExperimentArmsTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS experiment_arms (
      id serial PRIMARY KEY,
      user_id varchar NOT NULL,
      experiment text NOT NULL,
      arm text NOT NULL,
      assigned_at timestamp NOT NULL DEFAULT now(),
      done_at timestamp
    )`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS experiment_arms_user_idx ON experiment_arms (user_id, experiment)`);
}

const testOn = () => (process.env.FIRST_SESSION_TEST ?? "on").toLowerCase() !== "off";

async function memberState(userId: string) {
  const [[p], [liked], [row]] = await Promise.all([
    db.select({ onboardingCompleted: profiles.onboardingCompleted }).from(profiles).where(eq(profiles.userId, userId)),
    db.select({ id: matches.id }).from(matches).where(eq(matches.user1Id, userId)).limit(1),
    db.select().from(experimentArms).where(and(eq(experimentArms.userId, userId), eq(experimentArms.experiment, FIRST_SESSION_EXPERIMENT))),
  ]);
  return { onboardingCompleted: !!p?.onboardingCompleted, hasLiked: !!liked, row: row ?? null };
}

const asArm = (v: string | null | undefined): FirstSessionArm | null =>
  (FIRST_SESSION_ARMS as readonly string[]).includes(v ?? "") ? (v as FirstSessionArm) : null;

/** This member's arm and where they go next. Puts a new member in an arm
 *  the first time it's asked. */
export async function firstSession(userId: string, random?: () => number) {
  const s = await memberState(userId);
  let arm = asArm(s.row?.arm);
  let doneAt = s.row?.doneAt ?? null;
  if (!s.row && testOn() && !s.onboardingCompleted && !s.hasLiked) {
    await db
      .insert(experimentArms)
      .values({ userId, experiment: FIRST_SESSION_EXPERIMENT, arm: pickArm(random) })
      .onConflictDoNothing();
    // Whatever landed first wins, if two tabs asked at once.
    const [row] = await db
      .select()
      .from(experimentArms)
      .where(and(eq(experimentArms.userId, userId), eq(experimentArms.experiment, FIRST_SESSION_EXPERIMENT)));
    arm = asArm(row?.arm);
    doneAt = row?.doneAt ?? null;
  }
  return { arm, next: firstSessionNext({ arm, onboardingCompleted: s.onboardingCompleted, hasLiked: s.hasLiked, doneAt }) };
}

/** They left the "3 people" screen: from now on it's the twin questions. */
export async function finishFirstPeople(userId: string) {
  await db
    .update(experimentArms)
    .set({ doneAt: sql`coalesce(${experimentArms.doneAt}, now())` })
    .where(and(eq(experimentArms.userId, userId), eq(experimentArms.experiment, FIRST_SESSION_EXPERIMENT)));
  return firstSession(userId);
}

export function registerFirstSessionRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.get("/api/first-session", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      res.json(await firstSession(userId));
    } catch (e) {
      // Never strand anyone: today's order.
      console.error("[first-session]", e);
      res.json({ arm: null, next: "/onboarding" });
    }
  });

  app.post("/api/first-session/done", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      res.json(await finishFirstPeople(userId));
    } catch (e) {
      console.error("[first-session] done:", e);
      res.json({ arm: null, next: "/onboarding" });
    }
  });
}
