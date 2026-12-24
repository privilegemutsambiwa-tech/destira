// Friends, Chats: one inbox for friends, circles, plans and the Sunday Table.
//   GET    /api/friends/chats                    every chat, waves waiting, and one friend to say hi to again
//   PUT    /api/friends/chats/:key               { muted? , archived? }  key: dm-<matchId> or room-<groupId>
//   POST   /api/friends/chats/hi/:userId/later   "not now", for HI_DISMISSED_DAYS
//   GET    /api/friends/chats/:key/starters      what you share, and three questions (friends only)
// Starters and reasons come from simple rules over what both people already
// put on Friends. The AI twin has no part in them.
import type { Express, Request } from "express";
import { and, count, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db";
import {
  chatPrefs, directMessages, friendAnswers, friendHi, friendPages, groupMembers, groups, matches, profiles,
} from "@shared/schema";
import {
  HI_AFTER_DAYS, HI_DISMISSED_DAYS, HI_EVERY_DAYS, SMALL_ROOMS, isSmallRoom,
  type ChatStarters, type ChatsView, type FriendChat, type HiAgain,
} from "@shared/chats";
import { lookingForOf } from "@shared/friends";
import { promptLabel, type FriendPerson } from "@shared/friends-feed";
import { loungeRoomRows } from "../lounge-extras";
import { interestsOf } from "./index";
import { FriendsError, friendPeople, friendsMember, friendsRoute, onFriends, viewer, type Viewer } from "./feed";
import { wavesWaiting } from "./waves";

const DAY_MS = 86_400_000;
const FACES = 3;
/** A plan or a lunch that's long over leaves the inbox once its chat goes quiet. */
const DONE_AFTER_MS = 21 * DAY_MS;

export async function ensureChatsSchema(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS chat_prefs (
    user_id varchar NOT NULL REFERENCES users(id),
    chat_key text NOT NULL,
    muted boolean NOT NULL DEFAULT false,
    archived_at timestamp,
    PRIMARY KEY (user_id, chat_key)
  )`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS friend_hi (
    user_id varchar NOT NULL REFERENCES users(id),
    friend_id varchar NOT NULL REFERENCES users(id),
    shown_at timestamp NOT NULL,
    dismissed_at timestamp,
    PRIMARY KEY (user_id, friend_id)
  )`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS chat_games (
    id serial PRIMARY KEY,
    match_id integer NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    questions jsonb NOT NULL,
    answers jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamp NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS chat_games_match_idx ON chat_games (match_id, id)`);
}

// ── one chat ───────────────────────────────────────────────────────────

const dmKey = (matchId: number) => `dm-${matchId}`;
const roomKey = (groupId: number) => `room-${groupId}`;

/** A friendship I'm in, and who the other person is. */
export async function friendChat(matchId: number, userId: string): Promise<{ matchId: number; otherId: string } | null> {
  if (!Number.isInteger(matchId)) return null;
  const [m] = await db.select().from(matches).where(and(eq(matches.id, matchId), eq(matches.status, "matched"), eq(matches.kind, "friends")));
  if (!m || (m.user1Id !== userId && m.user2Id !== userId)) return null;
  return { matchId, otherId: m.user1Id === userId ? m.user2Id : m.user1Id };
}

/** Has this member turned this chat's notifications off? Never the reason a message goes unsent. */
export async function chatMuted(userId: string, matchId: number): Promise<boolean> {
  try {
    const [p] = await db.select({ muted: chatPrefs.muted }).from(chatPrefs).where(and(eq(chatPrefs.userId, userId), eq(chatPrefs.chatKey, dmKey(matchId))));
    return !!p?.muted;
  } catch (e) {
    console.error("[chats] mute check failed:", e);
    return false;
  }
}

/** A line of a chat list for a message that may not be words. */
export function roomLine(type: string | null | undefined, content: string | null | undefined): string {
  switch (type) {
    case "image": return "Photo";
    case "video": return "Video";
    case "voice": return "Voice note";
    case "poll": return "Started a poll";
    case "game": return "Started a game";
    case "hangout": return "Planned a hangout";
    default: return (content ?? "").replace(/\s+/g, " ").trim() || "Sent something";
  }
}
function dmLine(m: typeof directMessages.$inferSelect, mine: boolean): string {
  if (m.unsentAt) return "Message unsent";
  if (m.contentType === "invite") return `${mine ? "You asked them along" : "Asked you along"}: ${m.content}`;
  if (m.contentType === "game") return mine ? "You started five questions" : "Started five questions for two";
  return m.content.replace(/\s+/g, " ").trim();
}

// ── the inbox ──────────────────────────────────────────────────────────

type Pref = typeof chatPrefs.$inferSelect;
/** Archived until something new arrives; a muted chat stays put away. */
const putAway = (p: Pref | undefined, muted: boolean, at: Date) => !!p?.archivedAt && (muted || at <= p.archivedAt);

async function friendChats(v: Viewer, lookingFor: string | null, prefs: Map<string, Pref>): Promise<FriendChat[]> {
  // Someone who has left Love keeps the chats they had there.
  const kinds = lookingForOf(lookingFor) === "friends" ? ["friends", "love"] : ["friends"];
  const all = (await db.select().from(matches).where(and(
    eq(matches.status, "matched"), inArray(matches.kind, kinds), or(eq(matches.user1Id, v.id), eq(matches.user2Id, v.id)),
  ))).map((m) => ({ m, otherId: m.user1Id === v.id ? m.user2Id : m.user1Id, readAt: m.user1Id === v.id ? m.user1LastReadAt : m.user2LastReadAt }))
    .filter((x) => !v.blocked.has(x.otherId));
  if (!all.length) return [];
  const ids = all.map((x) => x.m.id);
  const [lasts, unread, people] = await Promise.all([
    db.selectDistinctOn([directMessages.matchId]).from(directMessages).where(inArray(directMessages.matchId, ids))
      .orderBy(directMessages.matchId, desc(directMessages.createdAt), desc(directMessages.id)),
    db.select({ matchId: directMessages.matchId, n: count() }).from(directMessages).innerJoin(matches, eq(matches.id, directMessages.matchId))
      .where(and(
        inArray(directMessages.matchId, ids), ne(directMessages.senderId, v.id), isNull(directMessages.unsentAt),
        sql`${directMessages.createdAt} > coalesce(case when ${matches.user1Id} = ${v.id} then ${matches.user1LastReadAt} else ${matches.user2LastReadAt} end, 'epoch'::timestamp)`,
      )).groupBy(directMessages.matchId),
    friendPeople(all.map((x) => x.otherId)),
  ]);
  const lastOf = new Map(lasts.map((m) => [m.matchId, m]));
  const unreadOf = new Map(unread.map((u) => [u.matchId, Number(u.n)]));
  // Old data can hold two chats for one pair: the one written in last stands.
  const seen = new Set<string>();
  return all
    .map((x) => ({ ...x, last: lastOf.get(x.m.id), at: lastOf.get(x.m.id)?.createdAt ?? x.m.createdAt ?? new Date(0) }))
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .filter((x) => !seen.has(x.otherId) && seen.add(x.otherId))
    .flatMap(({ m, otherId, last, at }): FriendChat[] => {
      const person = people.get(otherId);
      if (!person) return [];
      const pref = prefs.get(dmKey(m.id));
      const mine = last?.senderId === v.id;
      return [{
        key: dmKey(m.id), kind: "friend", name: person.name, faces: [person],
        last: last ? { text: dmLine(last, mine), who: mine && !last.unsentAt && !["invite", "game"].includes(last.contentType) ? "You" : null } : null,
        at: at.toISOString(), unread: unreadOf.get(m.id) ?? 0, muted: !!pref?.muted, archived: putAway(pref, !!pref?.muted, at), href: `/chat/${m.id}`,
      }];
    });
}

async function smallRooms(v: Viewer, prefs: Map<string, Pref>, now: Date): Promise<FriendChat[]> {
  const mine = await db.select({ id: groups.id, name: groups.name, type: groups.type, createdAt: groups.createdAt }).from(groups)
    .innerJoin(groupMembers, and(eq(groupMembers.groupId, groups.id), eq(groupMembers.userId, v.id)))
    .where(inArray(groups.type, [...SMALL_ROOMS]));
  if (!mine.length) return [];
  const rows = (await loungeRoomRows(v.id, mine))
    .map((r) => ({ ...r, at: r.lastMessageAt ? new Date(r.lastMessageAt) : now }))
    .filter((r) => r.type === "circle" || now.getTime() - r.at.getTime() < DONE_AFTER_MS);
  if (!rows.length) return [];
  const inThem = await db.select({ groupId: groupMembers.groupId, userId: groupMembers.userId }).from(groupMembers).where(inArray(groupMembers.groupId, rows.map((r) => r.id)));
  const people = await friendPeople(inThem.map((m) => m.userId));
  return rows.map((r) => {
    const pref = prefs.get(roomKey(r.id));
    return {
      key: roomKey(r.id), kind: r.type as FriendChat["kind"], name: r.name,
      faces: inThem.filter((m) => m.groupId === r.id && m.userId !== v.id && !v.blocked.has(m.userId)).flatMap((m) => people.get(m.userId) ?? []).slice(0, FACES),
      last: r.lastMessageUserId ? { text: roomLine(r.lastMessageType, r.lastMessage), who: r.lastMessageUserId === v.id ? "You" : r.lastMessageNickname } : null,
      at: r.at.toISOString(), unread: r.unreadCount, muted: !!r.isMuted, archived: putAway(pref, !!r.isMuted, r.at), href: `/lounge/group/${r.id}`,
    };
  });
}

/** Something new in one of my circles or plans, for the dot on Chats. */
export async function smallRoomsUnread(userId: string): Promise<boolean> {
  const mine = await db.select({ id: groups.id, createdAt: groups.createdAt }).from(groups)
    .innerJoin(groupMembers, and(eq(groupMembers.groupId, groups.id), eq(groupMembers.userId, userId)))
    .where(inArray(groups.type, [...SMALL_ROOMS]));
  return (await loungeRoomRows(userId, mine)).some((r) => r.unreadCount > 0 && !r.isMuted && r.lastMessageAt && Date.now() - new Date(r.lastMessageAt).getTime() < DONE_AFTER_MS);
}

export async function chatsPage(userId: string, now = new Date()): Promise<ChatsView> {
  const me = await friendsMember(userId);
  const [v, prefRows, waiting] = await Promise.all([
    viewer(userId), db.select().from(chatPrefs).where(eq(chatPrefs.userId, userId)), wavesWaiting(userId),
  ]);
  const prefs = new Map(prefRows.map((p) => [p.chatKey, p]));
  const [dms, rooms, wavers, hi] = await Promise.all([
    friendChats(v, me.lookingFor, prefs), smallRooms(v, prefs, now), friendPeople(waiting.slice(0, FACES)), hiAgain(v, prefs, now),
  ]);
  return {
    chats: [...dms, ...rooms].sort((a, b) => b.at.localeCompare(a.at)),
    waves: { count: waiting.length, people: waiting.slice(0, FACES).flatMap((id) => wavers.get(id) ?? []) },
    hi,
  };
}

export async function setChat(userId: string, key: string, change: { muted?: unknown; archived?: unknown }): Promise<void> {
  const [, kind, raw] = /^(dm|room)-(\d+)$/.exec(key) ?? [];
  const id = Number(raw);
  const gone = () => new FriendsError(404, "That chat isn't there any more.");
  if (!kind) throw gone();
  const muted = typeof change.muted === "boolean" ? change.muted : undefined;
  const archived = typeof change.archived === "boolean" ? change.archived : undefined;
  if (muted === undefined && archived === undefined) throw new FriendsError(400, "Nothing to change.");
  if (kind === "dm") {
    const [m] = await db.select({ id: matches.id }).from(matches).where(and(eq(matches.id, id), eq(matches.status, "matched"), or(eq(matches.user1Id, userId), eq(matches.user2Id, userId))));
    if (!m) throw gone();
  } else {
    const mine = and(eq(groupMembers.groupId, id), eq(groupMembers.userId, userId));
    const [g] = await db.select({ type: groups.type }).from(groups).innerJoin(groupMembers, eq(groupMembers.groupId, groups.id)).where(mine);
    if (!g || !isSmallRoom(g.type)) throw gone();
    if (muted !== undefined) await db.update(groupMembers).set({ isMuted: muted }).where(mine);
  }
  const set = {
    ...(muted !== undefined && kind === "dm" ? { muted } : {}),
    ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}),
  };
  if (Object.keys(set).length) {
    await db.insert(chatPrefs).values({ userId, chatKey: key, ...set }).onConflictDoUpdate({ target: [chatPrefs.userId, chatPrefs.chatKey], set });
  }
}

// ── what two people share ──────────────────────────────────────────────

/** The latest answer I share with each of these people. */
async function sharedAnswers(userId: string, ids: string[]) {
  if (!ids.length) return new Map<string, { question: string; answer: string }>();
  const theirs = alias(friendAnswers, "theirs");
  const rows = await db.selectDistinctOn([theirs.userId], { id: theirs.userId, question: theirs.question, answer: theirs.answer }).from(friendAnswers)
    .innerJoin(theirs, and(eq(theirs.day, friendAnswers.day), eq(theirs.answer, friendAnswers.answer), inArray(theirs.userId, ids)))
    .where(eq(friendAnswers.userId, userId)).orderBy(theirs.userId, desc(theirs.day));
  return new Map(rows.map((r) => [r.id, r]));
}

/** "Coffee" reads as "coffee" mid-sentence; what to ask about each thing they're both up for. */
const UP_FOR_TALK: Record<string, { share: string; ask: string }> = {
  coffee: { share: "coffee", ask: "Where's the best coffee near you?" },
  braai: { share: "a braai", ask: "Who's on the fire when we have that braai?" },
  food: { share: "trying new food", ask: "Which place have you been meaning to try?" },
  walks: { share: "walks and hikes", ask: "What's the best walk you know around here?" },
  football: { share: "watching football", ask: "Who do you support, and do we need to talk about it?" },
  sport: { share: "playing sport", ask: "What do you play, and do you need one more?" },
  gym: { share: "the gym or a run", ask: "Morning or evening, when do you train?" },
  music: { share: "live music", ask: "Who's the best act you've seen live?" },
  movies: { share: "movies", ask: "What should I watch this weekend?" },
  games: { share: "a games night", ask: "Which game do you always win?" },
  church: { share: "church things", ask: "Which church do you go to?" },
  trips: { share: "road trips", ask: "Where should the next road trip go?" },
  business: { share: "talking business", ask: "What are you working on right now?" },
};
const ANYONE_CAN_ANSWER = ["What's been the best part of your week?", "What's a song you have on repeat?", "What's the plan for the weekend?"];
const STARTERS = 3;

interface Common { answer?: { question: string; answer: string }; upFor: string[]; interests: string[] }
async function inCommon(userId: string, ids: string[]): Promise<Map<string, Common>> {
  const [answers, pages, interests] = await Promise.all([
    sharedAnswers(userId, ids),
    db.select({ id: friendPages.userId, upFor: friendPages.upFor }).from(friendPages).where(inArray(friendPages.userId, [userId, ...ids])),
    interestsOf([userId, ...ids]),
  ]);
  const upFor = new Map(pages.map((p) => [p.id, p.upFor]));
  const mine = new Set((interests.get(userId) ?? []).map((i) => i.toLowerCase()));
  return new Map(ids.map((id) => [id, {
    answer: answers.get(id),
    upFor: (upFor.get(id) ?? []).filter((u) => UP_FOR_TALK[u] && upFor.get(userId)?.includes(u)),
    interests: (interests.get(id) ?? []).filter((i) => mine.has(i.toLowerCase())),
  }]));
}
const shareLines = (c: Common): string[] => [
  ...(c.answer ? [`You both said “${c.answer.answer}”`] : []),
  ...c.upFor.map((u) => `Both up for ${UP_FOR_TALK[u].share}`),
  ...c.interests.map((i) => `You both like ${i}`),
];

export async function starters(userId: string, matchId: number): Promise<ChatStarters> {
  await friendsMember(userId);
  const chat = await friendChat(matchId, userId);
  if (!chat) throw new FriendsError(404, "That chat isn't there any more.");
  const [common, [page]] = await Promise.all([
    inCommon(userId, [chat.otherId]), db.select({ prompts: friendPages.prompts }).from(friendPages).where(eq(friendPages.userId, chat.otherId)),
  ]);
  const c = common.get(chat.otherId)!;
  const prompt = page?.prompts[0];
  const questions = [
    ...(prompt ? [`You wrote “${promptLabel(prompt.key)} ${prompt.text}”. What's the story?`] : []),
    ...(c.answer ? [`We both said “${c.answer.answer}”. What else do we agree on?`] : []),
    ...c.upFor.map((u) => UP_FOR_TALK[u].ask),
    ...c.interests.map((i) => `How did you get into ${i}?`),
    ...ANYONE_CAN_ANSWER,
  ];
  return { shares: shareLines(c).slice(0, STARTERS), questions: questions.slice(0, STARTERS) };
}

// ── say hi again ───────────────────────────────────────────────────────

/** One quiet friend, for a week at a time. Writing to them, or "not now", clears it. */
async function hiAgain(v: Viewer, prefs: Map<string, Pref>, now: Date): Promise<HiAgain | null> {
  const friends = Array.from(v.friends).filter((id) => !v.blocked.has(id));
  if (!friends.length) return null;
  const weekAgo = new Date(now.getTime() - HI_EVERY_DAYS * DAY_MS);
  const past = await db.select().from(friendHi).where(eq(friendHi.userId, v.id));
  const thisWeek = past.filter((h) => h.shownAt > weekAgo).sort((a, b) => b.shownAt.getTime() - a.shownAt.getTime())[0];
  if (thisWeek?.dismissedAt) return null;

  const spoke = sql<Date | null>`(select max(d.created_at) from direct_messages d where d.match_id = matches.id)`;
  const quiet = (await db.select({ id: matches.id, a: matches.user1Id, b: matches.user2Id, since: matches.createdAt, last: spoke.mapWith(directMessages.createdAt) }).from(matches)
    .where(and(eq(matches.status, "matched"), eq(matches.kind, "friends"), or(eq(matches.user1Id, v.id), eq(matches.user2Id, v.id)))))
    .map((m) => ({ matchId: m.id, id: m.a === v.id ? m.b : m.a, at: m.last ?? m.since ?? now, wrote: !!m.last }))
    .filter((m) => friends.includes(m.id) && now.getTime() - m.at.getTime() > HI_AFTER_DAYS * DAY_MS && !prefs.get(dmKey(m.matchId))?.muted && !prefs.get(dmKey(m.matchId))?.archivedAt);
  if (!quiet.length) return null;
  const resting = new Set(past.filter((h) => h.dismissedAt && now.getTime() - h.dismissedAt.getTime() < HI_DISMISSED_DAYS * DAY_MS).map((h) => h.friendId));
  const here = new Set((await db.select({ id: profiles.userId }).from(profiles).where(and(inArray(profiles.userId, quiet.map((q) => q.id)), onFriends))).map((r) => r.id));
  const could = quiet.filter((q) => here.has(q.id) && !resting.has(q.id) && (!thisWeek || q.id === thisWeek.friendId)).sort((a, b) => b.at.getTime() - a.at.getTime());
  if (!could.length) return null;
  const common = await inCommon(v.id, could.map((q) => q.id));
  const line = (id: string) => shareLines(common.get(id)!)[0];
  const pick = could.find((q) => line(q.id)) ?? could[0];
  const person: FriendPerson | undefined = (await friendPeople([pick.id])).get(pick.id);
  if (!person) return null;
  if (!thisWeek) {
    await db.insert(friendHi).values({ userId: v.id, friendId: pick.id, shownAt: now })
      .onConflictDoUpdate({ target: [friendHi.userId, friendHi.friendId], set: { shownAt: now, dismissedAt: null } });
  }
  const since = pick.at.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Africa/Harare" });
  return { matchId: pick.matchId, person, reason: line(pick.id) ?? (pick.wrote ? `You last talked on ${since}` : `Friends since ${since}`) };
}

export async function hiLater(userId: string, friendId: string, now = new Date()): Promise<void> {
  await db.update(friendHi).set({ dismissedAt: now }).where(and(eq(friendHi.userId, userId), eq(friendHi.friendId, friendId)));
}

export function registerFriendChatRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  ensureChatsSchema().catch((e) => console.error("[chats] schema check failed:", e));
  app.get("/api/friends/chats", friendsRoute(getUserId, async (_req, res, userId) => res.json(await chatsPage(userId))));
  app.put("/api/friends/chats/:key", friendsRoute(getUserId, async (req, res, userId) => {
    await setChat(userId, String(req.params.key), req.body ?? {});
    res.json({ ok: true });
  }));
  app.post("/api/friends/chats/hi/:userId/later", friendsRoute(getUserId, async (req, res, userId) => {
    await hiLater(userId, String(req.params.userId));
    res.json({ ok: true });
  }));
  app.get("/api/friends/chats/:matchId/starters", friendsRoute(getUserId, async (req, res, userId) => res.json(await starters(userId, Number(req.params.matchId)))));
}
