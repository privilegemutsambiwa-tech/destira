// Five questions for two, in a friends' chat. Each answers alone, whenever
// they like; the answers open once both are in.
//   POST /api/friends/chats/:matchId/game   start one (or get the one still open)
//   PUT  /api/friends/games/:id             { answers: number[] }
import type { Express, Request } from "express";
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { chatGames, directMessages, matches } from "@shared/schema";
import { GAME_QUESTIONS, type ChatGameView } from "@shared/chats";
import { DAILY_QUESTIONS } from "@shared/friend-questions";
import { storage } from "../storage";
import { sendCategorizedPush } from "../push";
import * as safety from "../safety";
import { chatMuted, friendChat } from "./chats";
import { blockedIds, firstName } from "./index";
import { FriendsError, friendsMember, friendsRoute } from "./feed";

type Row = typeof chatGames.$inferSelect;
const view = (g: Row, players: string[], userId: string): ChatGameView => {
  const other = players.find((p) => p !== userId)!;
  const mine = g.answers[userId] ?? null;
  const theirs = g.answers[other] ?? null;
  return { id: g.id, questions: g.questions, mine, theirsIn: !!theirs, theirs: mine ? theirs : null };
};

export async function gameViews(ids: number[], userId: string): Promise<Map<number, ChatGameView>> {
  if (!ids.length) return new Map();
  const rows = await db.select({ g: chatGames, a: matches.user1Id, b: matches.user2Id }).from(chatGames)
    .innerJoin(matches, eq(matches.id, chatGames.matchId)).where(inArray(chatGames.id, ids));
  return new Map(rows.filter((r) => r.a === userId || r.b === userId).map((r) => [r.g.id, view(r.g, [r.a, r.b], userId)]));
}

async function player(matchId: number, userId: string) {
  await friendsMember(userId);
  const chat = await friendChat(matchId, userId);
  if (!chat || (await blockedIds(userId)).has(chat.otherId)) throw new FriendsError(404, "That chat isn't there any more.");
  return chat;
}

/** Questions these two haven't had, while there are any left. */
function pickQuestions(played: Row[]): Row["questions"] {
  const had = new Map<string, number>();
  played.forEach((g, i) => g.questions.forEach((q) => { if (!had.has(q.text)) had.set(q.text, i + 1); }));
  // Never played first (0 sorts ahead), then the ones from longest ago.
  const age = (text: string) => (had.has(text) ? 1000 - had.get(text)! : 0);
  return DAILY_QUESTIONS.map((q) => ({ q, r: Math.random() })).sort((a, b) => age(a.q.text) - age(b.q.text) || a.r - b.r)
    .slice(0, GAME_QUESTIONS).map(({ q }) => ({ text: q.text, choices: q.choices }));
}

export async function startGame(matchId: number, userId: string): Promise<{ gameId: number; fresh: boolean }> {
  const chat = await player(matchId, userId);
  const { game, fresh } = await db.transaction(async (tx) => {
    // One at a time per chat, so both tapping at once still makes one game.
    await tx.select({ id: matches.id }).from(matches).where(eq(matches.id, matchId)).for("update");
    const played = await tx.select().from(chatGames).where(eq(chatGames.matchId, matchId)).orderBy(desc(chatGames.id)).limit(20);
    const open = played.find((g) => Object.keys(g.answers).length < 2);
    if (open) {
      // Its card may have been unsent: then this one takes its place.
      const cards = await tx.select().from(directMessages).where(eq(directMessages.matchId, matchId));
      if (cards.some((m) => m.mediaMeta?.gameId === open.id && !m.unsentAt)) return { game: open, fresh: false };
    }
    const [made] = await tx.insert(chatGames).values({ matchId, questions: pickQuestions(played) }).returning();
    await tx.insert(directMessages).values({ matchId, senderId: userId, content: "Five questions for two", contentType: "game", mediaMeta: { gameId: made.id } });
    return { game: made, fresh: true };
  });
  if (fresh) void tell(chat, userId, "Five questions for two. Are you in?");
  return { gameId: game.id, fresh };
}

export async function answerGame(gameId: number, userId: string, raw: unknown): Promise<ChatGameView> {
  const [found] = Number.isInteger(gameId) ? await db.select().from(chatGames).where(eq(chatGames.id, gameId)) : [];
  if (!found) throw new FriendsError(404, "That game isn't there any more.");
  const chat = await player(found.matchId, userId);
  const answers = Array.isArray(raw) ? raw.map(Number) : [];
  if (answers.length !== found.questions.length || answers.some((a, i) => !Number.isInteger(a) || a < 0 || a >= found.questions[i].choices.length)) {
    throw new FriendsError(400, "Answer all of them first.");
  }
  const { game, fresh } = await db.transaction(async (tx) => {
    const [g] = await tx.select().from(chatGames).where(eq(chatGames.id, gameId)).for("update");
    if (g.answers[userId]) return { game: g, fresh: false };
    const [saved] = await tx.update(chatGames).set({ answers: { ...g.answers, [userId]: answers } }).where(eq(chatGames.id, gameId)).returning();
    return { game: saved, fresh: true };
  });
  if (fresh && game.answers[chat.otherId]) void tell(chat, userId, "Both sets of answers are in. See where you agree.");
  return view(game, [userId, chat.otherId], userId);
}

async function tell(chat: { matchId: number; otherId: string }, fromId: string, body: string): Promise<void> {
  try {
    if (await chatMuted(chat.otherId, chat.matchId)) return;
    const me = await storage.getProfile(fromId);
    await sendCategorizedPush(chat.otherId, "messages", { title: firstName(me?.displayName), body, url: `/chat/${chat.matchId}`, tag: `dm-${chat.matchId}` });
  } catch (e) { console.error("[chat-game] push failed:", e); }
}

export function registerChatGameRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.post("/api/friends/chats/:matchId/game", friendsRoute(getUserId, async (req, res, userId) => {
    if (await safety.blockIfHeld(res, userId)) return;
    res.json(await startGame(Number(req.params.matchId), userId));
  }));
  app.put("/api/friends/games/:id", friendsRoute(getUserId, async (req, res, userId) => res.json(await answerGame(Number(req.params.id), userId, req.body?.answers))));
}
