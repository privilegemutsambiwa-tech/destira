// Getting people talking (Lounge plan, Phase 2):
//   announceJoin()       "Tendai joined" in the chat, with a Wave button for the others
//   runRoomStarterSweep  hourly: an open room that's gone quiet for a day gets a
//                        question from Destira (contentType 'prompt'), at most
//                        every two days, in daytime Harare hours
import { and, desc, eq, gte, inArray, notInArray, sql } from "drizzle-orm";
import { db } from "./db";
import { groupMembers, groupMessages, groups } from "@shared/schema";
import {
  ROOM_STARTERS, STARTER_GAP_HOURS, STARTER_MIN_MEMBERS, STARTER_QUIET_HOURS,
} from "@shared/lounge";
import { DESTIRA_SYSTEM_USER_ID, ensureDestiraSystemUser } from "./official-events";

const HOUR = 3600e3;
const ICEBREAKERS: string[] = [
  "What's a weird food combo you swear by?",
  "What's the last show you binge-watched?",
  "What's your go-to karaoke song?",
  "What's a skill you wish you had?",
  "What's the best meal you've had this year?",
  "What's a hot take you stand by?",
  "What's your comfort movie?",
  "What's the most spontaneous thing you've done?",
  "What's a place you want to visit before you're 40?",
  "What song instantly puts you in a good mood?",
  "What's your love language, honestly?",
  "What's a small thing that makes your day better?",
  "What's the last thing you laughed really hard at?",
  "What's a food you refuse to eat?",
  "If you could have dinner with anyone, who would it be?",
  "What's your ideal Sunday?",
  "What app do you spend the most time on?",
  "What's a childhood memory that still makes you smile?",
  "What's your go-to order at a restaurant you've never been to?",
  "What's one thing on your bucket list?",
];
const STARTERS = [...ROOM_STARTERS, ...ICEBREAKERS];

/** A line in the chat saying someone joined. Never fails the join. */
export async function announceJoin(groupId: number, userId: string, nickname: string | null | undefined): Promise<void> {
  try {
    await db.insert(groupMessages).values({ groupId, userId, nickname: nickname || "Someone", content: `${nickname || "Someone"} joined`, contentType: "system" });
  } catch (e) {
    console.error("[lounge] join line failed:", e);
  }
}

/** Harare is UTC+2 all year. Questions go out between 10:00 and 19:59 there. */
const harareHour = (now: Date) => (now.getUTCHours() + 2) % 24;

/** Which rooms get a question now, and which question (exported for tests). */
export async function roomsDueAStarter(now = new Date()): Promise<{ groupId: number; question: string }[]> {
  const open = await db.select({ id: groups.id, createdAt: groups.createdAt }).from(groups)
    .where(and(eq(groups.privacyMode, "open"), sql`coalesce(${groups.isEventChat}, false) = false`));
  if (!open.length) return [];
  const ids = open.map((g) => g.id);
  const [sizes, talk, prompts] = await Promise.all([
    db.select({ groupId: groupMembers.groupId, n: sql<number>`count(*)::int` }).from(groupMembers)
      .where(inArray(groupMembers.groupId, ids)).groupBy(groupMembers.groupId),
    db.select({ groupId: groupMessages.groupId, last: sql<Date>`max(${groupMessages.createdAt})` }).from(groupMessages)
      .where(and(inArray(groupMessages.groupId, ids), notInArray(groupMessages.contentType, ["system", "prompt"])))
      .groupBy(groupMessages.groupId),
    db.select({ groupId: groupMessages.groupId, n: sql<number>`count(*)::int`, last: sql<Date>`max(${groupMessages.createdAt})` }).from(groupMessages)
      .where(and(inArray(groupMessages.groupId, ids), eq(groupMessages.contentType, "prompt")))
      .groupBy(groupMessages.groupId),
  ]);
  const size = new Map(sizes.map((r) => [r.groupId, Number(r.n)]));
  const lastTalk = new Map(talk.map((r) => [r.groupId, new Date(r.last).getTime()]));
  const promptInfo = new Map(prompts.map((r) => [r.groupId, { n: Number(r.n), last: new Date(r.last).getTime() }]));
  const t = now.getTime();
  const due: { groupId: number; question: string }[] = [];
  for (const g of open) {
    if ((size.get(g.id) ?? 0) < STARTER_MIN_MEMBERS) continue;
    const quietSince = lastTalk.get(g.id) ?? (g.createdAt ? new Date(g.createdAt).getTime() : t);
    if (t - quietSince < STARTER_QUIET_HOURS * HOUR) continue;
    const p = promptInfo.get(g.id);
    if (p && t - p.last < STARTER_GAP_HOURS * HOUR) continue;
    // Each room works through the list in its own order, so neighbours differ.
    const n = p?.n ?? 0;
    due.push({ groupId: g.id, question: STARTERS[(n + g.id) % STARTERS.length] });
  }
  return due.slice(0, 25);
}

export async function runRoomStarterSweep(now = new Date()): Promise<number> {
  const h = harareHour(now);
  if (h < 10 || h >= 20) return 0;
  const due = await roomsDueAStarter(now);
  if (!due.length) return 0;
  await ensureDestiraSystemUser();
  for (const d of due) {
    await db.insert(groupMessages).values({
      groupId: d.groupId, userId: DESTIRA_SYSTEM_USER_ID, nickname: "Destira", content: d.question, contentType: "prompt",
    });
  }
  return due.length;
}

let timer: NodeJS.Timeout | null = null;
export function startRoomStarterSweep(): void {
  if (timer) return;
  const tick = () => runRoomStarterSweep().catch((e) => console.error("[lounge] starter sweep failed:", e));
  setTimeout(tick, 60_000);
  timer = setInterval(tick, 60 * 60 * 1000);
}
