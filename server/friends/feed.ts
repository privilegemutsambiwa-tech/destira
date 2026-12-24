// The Friends feed (shared/friends-feed.ts): what people post, react to and
// talk about on the Friends side.
//   GET    /api/friends/posts?scope=&author=&before=   newest first, FEED_PAGE at a time
//   GET    /api/friends/posts/:id                      one post and its replies
//   POST   /api/friends/posts                          multipart: body, audience, poll, aboutToday, theme, photos[] or voice
//   PATCH  /api/friends/posts/:id                      { body }, for POST_EDIT_MINUTES
//   DELETE /api/friends/posts/:id
//   GET    /api/friends/posts/:id/voice                the audio, for people who may see the post
//   GET    /api/friends/posts/:id/reactions            who reacted
//   PUT    /api/friends/posts/:id/reaction             { kind } or { kind: null }
//   POST   /api/friends/posts/:id/vote                 { choice }
//   POST   /api/friends/posts/:id/comments             { body, to? }
//   DELETE /api/friends/comments/:id                   the writer, or whose post it is
// The question of the day and Friends pages are in question.ts and pages.ts.
//
// Who sees a post: people with Friends on, never across a block, only while
// its writer is in good standing and still on Friends. "My friends" posts go
// to friendships (a `matches` row of kind "friends") only.
import type { Express, Request, Response } from "express";
import sharp from "sharp";
import { and, asc, count, desc, eq, exists, gt, inArray, isNull, lt, min, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import {
  boardPlans, friendAnswers, friendPollVotes, friendPostComments, friendPages, friendPostReactions, friendPosts, friendWaves,
  matches, profiles, reports, twinNotifications, type FriendPost, type Profile,
} from "@shared/schema";
import {
  COMMENT_MAX, FEED_PAGE, POST_EDIT_MINUTES, VOICE_POST_MAX_MS, cleanPeaks, POLL_OPTION_MAX, POLL_OPTIONS_MAX, POLL_OPTIONS_MIN, POST_MAX, POST_PHOTOS_MAX, POSTS_PER_DAY, REACTIONS,
  REPORTS_TO_HIDE, cleanText, isReaction, promptLabel, publicTextProblem,
  type FeedPage, type FriendCommentView, type FriendPerson, type FriendPostView, type PostPhoto, type Reaction, type ReactorView,
} from "@shared/friends-feed";
import { harareDay, photoThemeFor } from "@shared/friend-questions";
import { wantsFriends } from "@shared/friends";
import { VOICE_MAX_BYTES } from "@shared/dm";
import { storage } from "../storage";
import { notify } from "../push";
import * as safety from "../safety";
import { deleteObject, generateFilename, getObjectBuffer, keyFromUploadUrl, putObject } from "../storage/objectStorage";
import { cancelPlan, plansFromPosts } from "./board";
import { VOICE_TYPES, voiceType } from "./voice";
import { firesideWords, removeFiresideWords } from "./fireside-reports";
import { uploadPost } from "../routes/shared";
import { areaOf, blockedIds, firstName, relationsTo } from "./index";

export class FriendsError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function ensureFeedSchema(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS friend_posts (
    id serial PRIMARY KEY,
    author_id varchar NOT NULL REFERENCES users(id),
    body text NOT NULL DEFAULT '',
    photos jsonb NOT NULL DEFAULT '[]'::jsonb,
    audience text NOT NULL DEFAULT 'everyone',
    poll_options jsonb,
    question_text text,
    question_answer text,
    hidden_at timestamp,
    created_at timestamp NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`ALTER TABLE friend_posts
    ADD COLUMN IF NOT EXISTS voice jsonb,
    ADD COLUMN IF NOT EXISTS theme text,
    ADD COLUMN IF NOT EXISTS edited_at timestamp`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS friend_posts_author_idx ON friend_posts (author_id, id)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS friend_post_reactions (
    post_id integer NOT NULL REFERENCES friend_posts(id) ON DELETE CASCADE,
    user_id varchar NOT NULL REFERENCES users(id),
    kind text NOT NULL,
    created_at timestamp NOT NULL DEFAULT now(),
    PRIMARY KEY (post_id, user_id)
  )`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS friend_post_comments (
    id serial PRIMARY KEY,
    post_id integer NOT NULL REFERENCES friend_posts(id) ON DELETE CASCADE,
    author_id varchar NOT NULL REFERENCES users(id),
    body text NOT NULL,
    hidden_at timestamp,
    created_at timestamp NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`ALTER TABLE friend_post_comments ADD COLUMN IF NOT EXISTS to_user_id varchar`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS friend_post_comments_post_idx ON friend_post_comments (post_id, id)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS friend_poll_votes (
    post_id integer NOT NULL REFERENCES friend_posts(id) ON DELETE CASCADE,
    user_id varchar NOT NULL REFERENCES users(id),
    choice integer NOT NULL,
    PRIMARY KEY (post_id, user_id)
  )`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS friend_answers (
    user_id varchar NOT NULL REFERENCES users(id),
    day text NOT NULL,
    choice integer NOT NULL,
    question text NOT NULL,
    answer text NOT NULL,
    created_at timestamp NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, day)
  )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS friend_answers_day_idx ON friend_answers (day, choice)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS friend_pages (
    user_id varchar PRIMARY KEY REFERENCES users(id),
    line text,
    taken boolean NOT NULL DEFAULT false,
    updated_at timestamp NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`ALTER TABLE friend_pages
    ADD COLUMN IF NOT EXISTS prompts jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS up_for jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS cover jsonb`);
  await db.execute(sql`ALTER TABLE friend_waves
    ADD COLUMN IF NOT EXISTS body text,
    ADD COLUMN IF NOT EXISTS about jsonb,
    ADD COLUMN IF NOT EXISTS answered_at timestamp`);
  // Waves from before answered_at that already made a friendship.
  await db.execute(sql`UPDATE friend_waves w SET answered_at = now() WHERE w.answered_at IS NULL
    AND EXISTS (SELECT 1 FROM friend_waves b WHERE b.from_id = w.to_id AND b.to_id = w.from_id)`);
}

// ── who ────────────────────────────────────────────────────────────────

/** The member, if they're on the Friends side. */
export async function friendsMember(userId: string): Promise<Profile> {
  const me = await storage.getProfile(userId);
  if (!me?.onboardingCompleted) throw new FriendsError(403, "Finish your profile first.");
  if (!wantsFriends(me.lookingFor)) throw new FriendsError(403, "Turn on Friends first.");
  return me;
}

/** Same, and allowed to say things right now. */
async function canSay(userId: string): Promise<Profile> {
  const me = await friendsMember(userId);
  if (me.moderationStatus !== "active") throw new FriendsError(403, "Your account can't post right now.");
  return me;
}

export async function friendIds(userId: string): Promise<Set<string>> {
  const rows = await db.select({ a: matches.user1Id, b: matches.user2Id }).from(matches).where(and(
    eq(matches.status, "matched"), eq(matches.kind, "friends"), or(eq(matches.user1Id, userId), eq(matches.user2Id, userId)),
  ));
  return new Set(rows.map((r) => (r.a === userId ? r.b : r.a)));
}

/** Members who are on the Friends side and in good standing. */
export const onFriends = and(
  eq(profiles.onboardingCompleted, true), eq(profiles.moderationStatus, "active"), inArray(profiles.lookingFor, ["friends", "both"]),
)!;

export async function friendPeople(ids: string[]): Promise<Map<string, FriendPerson>> {
  const uniq = Array.from(new Set(ids));
  if (!uniq.length) return new Map();
  const ps = await db.select({
    userId: profiles.userId, displayName: profiles.displayName, location: profiles.location, locationName: profiles.locationName,
    isPublic: profiles.isPublic, coverPhotoUrl: profiles.coverPhotoUrl, isVerified: profiles.isVerified,
  }).from(profiles).where(inArray(profiles.userId, uniq));
  const photos = await storage.resolveProfilePhotos(ps.map((p) => ({ userId: p.userId, isPublic: p.isPublic, coverPhotoUrl: p.coverPhotoUrl ?? null, profileImageUrl: null })));
  return new Map(ps.map((p) => [p.userId, {
    userId: p.userId, name: firstName(p.displayName), area: areaOf(p), photoUrl: photos.get(p.userId) ?? null, isVerified: !!p.isVerified,
  }]));
}
const personOr = (m: Map<string, FriendPerson>, id: string): FriendPerson =>
  m.get(id) ?? { userId: id, name: "Someone", area: null, photoUrl: null, isVerified: false };

// ── reading ────────────────────────────────────────────────────────────

export type Viewer = { id: string; blocked: Set<string>; friends: Set<string> };
export async function viewer(userId: string): Promise<Viewer> {
  const [blocked, friends] = await Promise.all([blockedIds(userId), friendIds(userId)]);
  return { id: userId, blocked, friends };
}

/** The one rule for which posts a member may see. Every read goes through it. */
export function visible(v: Viewer): SQL {
  const parts: (SQL | undefined)[] = [
    or(isNull(friendPosts.hiddenAt), eq(friendPosts.authorId, v.id)),
    or(eq(friendPosts.authorId, v.id), eq(friendPosts.audience, "everyone"),
      v.friends.size ? inArray(friendPosts.authorId, Array.from(v.friends)) : undefined),
    exists(db.select({ x: sql`1` }).from(profiles).where(and(eq(profiles.userId, friendPosts.authorId), onFriends))),
  ];
  if (v.blocked.size) parts.push(notInArray(friendPosts.authorId, Array.from(v.blocked)));
  return and(...parts)!;
}
const commentVisible = (v: Viewer) => and(
  or(isNull(friendPostComments.hiddenAt), eq(friendPostComments.authorId, v.id)),
  v.blocked.size ? notInArray(friendPostComments.authorId, Array.from(v.blocked)) : undefined,
  exists(db.select({ x: sql`1` }).from(profiles).where(and(eq(profiles.userId, friendPostComments.authorId), eq(profiles.moderationStatus, "active")))),
);

type CommentRow = typeof friendPostComments.$inferSelect;
const commentView = (c: CommentRow, postAuthor: string, me: string, people: Map<string, FriendPerson>): FriendCommentView => ({
  id: c.id, author: personOr(people, c.authorId), body: c.body, createdAt: c.createdAt.toISOString(),
  to: c.toUserId && people.has(c.toUserId) ? { userId: c.toUserId, name: people.get(c.toUserId)!.name } : null,
  isMine: c.authorId === me, canRemove: c.authorId === me || postAuthor === me,
});
/** Everyone a list of replies names, minus anyone across a block. */
const named = (rows: CommentRow[], v: Viewer) =>
  rows.flatMap((c) => [c.authorId, ...(c.toUserId && !v.blocked.has(c.toUserId) ? [c.toUserId] : [])]);

/** The latest reply from a friend on each post, or else its first. */
async function topReplies(ids: number[], v: Viewer): Promise<Map<number, CommentRow>> {
  const id = friendPostComments.id;
  const friend = v.friends.size ? inArray(friendPostComments.authorId, Array.from(v.friends)) : null;
  const best = friend ? [sql`(${friend}) desc`, sql`case when ${friend} then -${id} else ${id} end`] : [asc(id)];
  const rows = await db.selectDistinctOn([friendPostComments.postId]).from(friendPostComments)
    .where(and(inArray(friendPostComments.postId, ids), commentVisible(v))).orderBy(friendPostComments.postId, ...best);
  return new Map(rows.map((r) => [r.postId, r]));
}

const lockTime = (p: FriendPost) => new Date(p.createdAt.getTime() + POST_EDIT_MINUTES * 60_000);
const NEW_MS = 7 * 86_400_000;

/** Posts as this member sees them: a fixed handful of queries, however many posts. */
async function views(posts: FriendPost[], v: Viewer): Promise<FriendPostView[]> {
  if (!posts.length) return [];
  const ids = posts.map((p) => p.id);
  const authors = Array.from(new Set(posts.map((p) => p.authorId)));
  const top = await topReplies(ids, v);
  const [people, reacts, mine, comments, votes, myVotes, relations, firsts, planned] = await Promise.all([
    friendPeople([...authors, ...named(Array.from(top.values()), v)]),
    db.select({ postId: friendPostReactions.postId, kind: friendPostReactions.kind, n: count() }).from(friendPostReactions)
      .where(inArray(friendPostReactions.postId, ids)).groupBy(friendPostReactions.postId, friendPostReactions.kind),
    db.select().from(friendPostReactions).where(and(inArray(friendPostReactions.postId, ids), eq(friendPostReactions.userId, v.id))),
    db.select({ postId: friendPostComments.postId, n: count() }).from(friendPostComments)
      .where(and(inArray(friendPostComments.postId, ids), commentVisible(v))).groupBy(friendPostComments.postId),
    db.select({ postId: friendPollVotes.postId, choice: friendPollVotes.choice, n: count() }).from(friendPollVotes)
      .where(inArray(friendPollVotes.postId, ids)).groupBy(friendPollVotes.postId, friendPollVotes.choice),
    db.select().from(friendPollVotes).where(and(inArray(friendPollVotes.postId, ids), eq(friendPollVotes.userId, v.id))),
    relationsTo(v.id, authors, v.friends),
    db.select({ id: min(friendPosts.id) }).from(friendPosts).where(inArray(friendPosts.authorId, authors)).groupBy(friendPosts.authorId),
    plansFromPosts(ids, v),
  ]);
  const firstIds = new Set(firsts.map((r) => r.id));
  return posts.map((p) => {
    const isMine = p.authorId === v.id;
    const vote = myVotes.find((x) => x.postId === p.id)?.choice ?? null;
    const reactions = Object.fromEntries(REACTIONS.map((r) => [
      r.value, Number(reacts.find((x) => x.postId === p.id && x.kind === r.value)?.n ?? 0),
    ])) as Record<Reaction, number>;
    return {
      id: p.id,
      author: personOr(people, p.authorId),
      relation: relations.get(p.authorId) ?? "none",
      body: p.body,
      photos: p.photos ?? [],
      audience: p.audience === "friends" ? "friends" : "everyone",
      question: p.questionText && p.questionAnswer ? { text: p.questionText, answer: p.questionAnswer } : null,
      poll: p.pollOptions ? {
        options: p.pollOptions,
        mine: vote,
        counts: vote != null || isMine
          ? p.pollOptions.map((_, i) => Number(votes.find((x) => x.postId === p.id && x.choice === i)?.n ?? 0))
          : null,
      } : null,
      reactions,
      myReaction: (mine.find((x) => x.postId === p.id)?.kind as Reaction) ?? null,
      comments: Number(comments.find((x) => x.postId === p.id)?.n ?? 0),
      topReply: top.has(p.id) ? commentView(top.get(p.id)!, p.authorId, v.id, people) : null,
      voice: p.voice ? { url: `/api/friends/posts/${p.id}/voice`, durationMs: p.voice.durationMs, peaks: p.voice.peaks } : null,
      theme: p.theme ? photoThemeFor(p.theme.split(":")[1])?.title ?? null : null,
      plan: planned.plans.get(p.id) ?? null,
      canPlan: !p.hiddenAt && !planned.taken.has(p.id) && (isMine || v.friends.has(p.authorId)),
      isFirst: firstIds.has(p.id) && Date.now() - p.createdAt.getTime() < NEW_MS,
      edited: !!p.editedAt,
      editableUntil: isMine && !p.hiddenAt && lockTime(p) > new Date() ? lockTime(p).toISOString() : null,
      createdAt: p.createdAt.toISOString(),
      isMine,
      hidden: isMine && !!p.hiddenAt,
    };
  });
}

export async function feed(userId: string, q: { scope?: "everyone" | "friends"; author?: string; before?: number } = {}): Promise<FeedPage> {
  await friendsMember(userId);
  const v = await viewer(userId);
  const where: (SQL | undefined)[] = [visible(v)];
  if (q.author) where.push(eq(friendPosts.authorId, q.author));
  else if (q.scope === "friends") where.push(inArray(friendPosts.authorId, [userId, ...Array.from(v.friends)]));
  if (q.before) where.push(lt(friendPosts.id, q.before));
  const rows = await db.select().from(friendPosts).where(and(...where)).orderBy(desc(friendPosts.id)).limit(FEED_PAGE + 1);
  const page = rows.slice(0, FEED_PAGE);
  return { posts: await views(page, v), next: rows.length > FEED_PAGE ? page[page.length - 1].id : null };
}

/** Photos from someone's posts, and their latest words, as far as this viewer may see. */
export async function pageHighlights(authorId: string, viewerId: string): Promise<{ photos: (PostPhoto & { postId: number })[]; latestPost: { id: number; text: string } | null }> {
  const rows = await db.select({ id: friendPosts.id, body: friendPosts.body, photos: friendPosts.photos }).from(friendPosts)
    .where(and(eq(friendPosts.authorId, authorId), visible(await viewer(viewerId)))).orderBy(desc(friendPosts.id)).limit(100);
  const words = rows.find((r) => r.body);
  return {
    photos: rows.flatMap((r) => (r.photos ?? []).map((p) => ({ ...p, postId: r.id }))).slice(0, 60),
    latestPost: words ? { id: words.id, text: words.body.replace(/\s+/g, " ").slice(0, 140) } : null,
  };
}

/** Has anyone else posted something I'd see since then? (the dot on Friends) */
export async function newFriendPosts(userId: string, since: Date): Promise<boolean> {
  const me = await storage.getProfile(userId);
  if (!wantsFriends(me?.lookingFor)) return false;
  const [hit] = await db.select({ id: friendPosts.id }).from(friendPosts)
    .where(and(visible(await viewer(userId)), ne(friendPosts.authorId, userId), gt(friendPosts.createdAt, since))).limit(1);
  return !!hit;
}

export async function visiblePost(postId: number, v: Viewer): Promise<FriendPost> {
  const [p] = Number.isInteger(postId) ? await db.select().from(friendPosts).where(and(eq(friendPosts.id, postId), visible(v))) : [];
  if (!p) throw new FriendsError(404, "That post isn't here any more.");
  return p;
}

export async function onePost(postId: number, userId: string): Promise<{ post: FriendPostView; comments: FriendCommentView[] }> {
  await friendsMember(userId);
  const v = await viewer(userId);
  const p = await visiblePost(postId, v);
  const rows = await db.select().from(friendPostComments).where(and(eq(friendPostComments.postId, p.id), commentVisible(v)))
    .orderBy(asc(friendPostComments.id)).limit(300);
  const people = await friendPeople(named(rows, v));
  const [post] = await views([p], v);
  return {
    post,
    comments: rows.map((c) => commentView(c, p.authorId, userId, people)),
  };
}

// ── posting ────────────────────────────────────────────────────────────

export interface NewPost {
  body?: unknown;
  audience?: unknown;
  poll?: unknown;
  /** True: this says why I picked today's answer. */
  aboutToday?: boolean;
  photos?: PostPhoto[];
  voice?: { key: string; durationMs: number; peaks: number[] } | null;
  /** The key of today's photo theme, when it's posted for that. */
  theme?: unknown;
}

function pollFrom(raw: unknown): string[] | null {
  if (raw == null || (Array.isArray(raw) && !raw.length)) return null;
  if (!Array.isArray(raw)) throw new FriendsError(400, "That poll didn't come through. Try again.");
  const options = raw.map((o) => cleanText(o, POLL_OPTION_MAX)).filter(Boolean);
  if (options.length < POLL_OPTIONS_MIN || options.length > POLL_OPTIONS_MAX) throw new FriendsError(400, `A poll needs ${POLL_OPTIONS_MIN} to ${POLL_OPTIONS_MAX} answers.`);
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) throw new FriendsError(400, "Two of those answers are the same.");
  return options;
}

/** Money asks are refused and also reach the console's Risk queue. */
export function refuseUnsafe(userId: string, text: string) {
  const problem = publicTextProblem(text);
  if (!problem) return;
  safety.scanText({ senderId: userId, text, source: "friends" }).catch(() => {});
  throw new FriendsError(400, problem);
}

/** Checks everything that can be checked before photos are stored. */
export async function checkNewPost(userId: string, input: NewPost, photoCount: number, hasVoice = !!input.voice) {
  await canSay(userId);
  const body = cleanText(input.body, POST_MAX + 1);
  if (body.length > POST_MAX) throw new FriendsError(400, `Keep it under ${POST_MAX} characters.`);
  const poll = pollFrom(input.poll);
  if (!body && !photoCount && !hasVoice) throw new FriendsError(400, poll ? "Ask something above the poll." : "Write something, or add a photo or your voice.");
  if (poll && !body) throw new FriendsError(400, "Ask something above the poll.");
  if (photoCount > POST_PHOTOS_MAX) throw new FriendsError(400, `Up to ${POST_PHOTOS_MAX} photos in one post.`);
  if (hasVoice && (photoCount || poll)) throw new FriendsError(400, "A voice post stands on its own. Take the photos or poll off first.");
  const theme = photoThemeFor(harareDay());
  if (input.theme) {
    if (input.theme !== theme?.key) throw new FriendsError(409, "That theme has ended. Post it as a normal photo.");
    if (!photoCount) throw new FriendsError(400, "Add a photo for this one.");
  }
  refuseUnsafe(userId, [body, ...(poll ?? [])].join("\n"));
  const [{ n }] = await db.select({ n: count() }).from(friendPosts)
    .where(and(eq(friendPosts.authorId, userId), gt(friendPosts.createdAt, sql`now() - interval '24 hours'`)));
  if (Number(n) >= POSTS_PER_DAY) throw new FriendsError(429, `That's ${POSTS_PER_DAY} posts in a day. Come back tomorrow with more.`);
  return { body, poll, theme: input.theme ? theme!.key : null, audience: input.audience === "friends" ? "friends" as const : "everyone" as const };
}

export async function createPost(userId: string, input: NewPost): Promise<FriendPostView> {
  const { body, poll, theme, audience } = await checkNewPost(userId, input, input.photos?.length ?? 0);
  let question: { text: string; answer: string } | null = null;
  if (input.aboutToday) {
    const [a] = await db.select().from(friendAnswers).where(and(eq(friendAnswers.userId, userId), eq(friendAnswers.day, harareDay())));
    if (a) question = { text: a.question, answer: a.answer };
  }
  const [p] = await db.insert(friendPosts).values({
    authorId: userId, body, audience, pollOptions: poll, photos: input.photos ?? [], voice: input.voice ?? null, theme,
    questionText: question?.text ?? null, questionAnswer: question?.answer ?? null,
  }).returning();
  safety.scanText({ senderId: userId, text: body, source: "friends", refId: p.id }).catch(() => {});
  return (await views([p], await viewer(userId)))[0];
}

/** Change the words of a post that's still fresh. */
export async function editPost(postId: number, userId: string, raw: unknown): Promise<FriendPostView> {
  await canSay(userId);
  const [p] = Number.isInteger(postId) ? await db.select().from(friendPosts).where(and(eq(friendPosts.id, postId), eq(friendPosts.authorId, userId))) : [];
  if (!p) throw new FriendsError(404, "That post isn't here any more.");
  if (p.hiddenAt) throw new FriendsError(403, "This post can't change while the team looks at it.");
  if (lockTime(p) <= new Date()) throw new FriendsError(403, `Posts can be changed for ${POST_EDIT_MINUTES} minutes. This one is locked now.`);
  const body = cleanText(raw, POST_MAX + 1);
  if (body.length > POST_MAX) throw new FriendsError(400, `Keep it under ${POST_MAX} characters.`);
  if (!body && (p.pollOptions || (!p.photos.length && !p.voice))) throw new FriendsError(400, "Write something first.");
  if (p.pollOptions && body !== p.body) {
    // Nobody's vote may end up under a question they never saw.
    const [voted] = await db.select({ id: friendPollVotes.postId }).from(friendPollVotes).where(eq(friendPollVotes.postId, p.id)).limit(1);
    if (voted) throw new FriendsError(409, "People have voted, so the question stays as it is.");
  }
  refuseUnsafe(userId, body);
  const next = body === p.body ? p : (await db.update(friendPosts).set({ body, editedAt: new Date() }).where(eq(friendPosts.id, p.id)).returning())[0];
  if (next !== p) safety.scanText({ senderId: userId, text: body, source: "friends", refId: p.id }).catch(() => {});
  return (await views([next], await viewer(userId)))[0];
}

/** Keep a voice post's audio, checked. */
export async function storeVoice(file: { buffer: Buffer; mimetype: string }, meta: { durationMs?: unknown; peaks?: unknown }) {
  const durationMs = Math.round(Number(meta.durationMs));
  if (!Number.isFinite(durationMs) || durationMs < 700) throw new FriendsError(400, "That was too short. Hold on for a second or two.");
  if (durationMs > VOICE_POST_MAX_MS + 1500) throw new FriendsError(400, "Voice posts can be up to 30 seconds.");
  const type = voiceType(file.mimetype);
  if (file.buffer.length > VOICE_MAX_BYTES) throw new FriendsError(413, "That recording is too big. Try a shorter one.");
  if (!type) throw new FriendsError(415, "That recording didn't come through. Try again.");
  // The "dm-" start keeps it out of the general /uploads route.
  const key = `dm-friends-${Date.now()}-${Math.round(Math.random() * 1e9)}.${VOICE_TYPES[type]}`;
  await putObject(key, file.buffer, type);
  return { key, durationMs: Math.min(durationMs, VOICE_POST_MAX_MS), peaks: cleanPeaks(meta.peaks) };
}

/** Small webp copies only. Re-encoding drops EXIF, and with it any GPS. */
export async function storePhoto(file: { buffer: Buffer; originalname: string }): Promise<PostPhoto> {
  const base = `friends-${generateFilename(file.originalname).replace(/\.[^.]+$/, "")}`;
  const size = async (w: number) => {
    const { data, info } = await sharp(file.buffer).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 74 }).toBuffer({ resolveWithObject: true });
    await putObject(`${base}-${w}.webp`, data, "image/webp");
    return info;
  };
  const [, big] = await Promise.all([size(480), size(1080)]);
  return { url: `/uploads/${base}-1080.webp`, thumb: `/uploads/${base}-480.webp`, width: big.width, height: big.height };
}

const photoKeys = (photos: PostPhoto[] | null) =>
  (photos ?? []).flatMap((p) => [keyFromUploadUrl(p.url), keyFromUploadUrl(p.thumb)]).filter((k): k is string => !!k);
export const dropPhotos = (photos: PostPhoto[] | null) => Promise.allSettled(photoKeys(photos).map((k) => deleteObject(k)));

/** Every file a member has here, posts (voice too) and cover, for account deletion. */
export async function friendPhotoKeys(userId: string): Promise<string[]> {
  const rows = await db.select({ photos: friendPosts.photos, voice: friendPosts.voice }).from(friendPosts).where(eq(friendPosts.authorId, userId));
  const [page] = await db.select({ cover: friendPages.cover }).from(friendPages).where(eq(friendPages.userId, userId));
  return [...rows.flatMap((r) => [...photoKeys(r.photos), ...(r.voice ? [r.voice.key] : [])]), ...photoKeys(page?.cover ? [page.cover] : null)];
}

/** The post, its reactions, replies, votes and photos. `authorId` must be the writer. */
export async function deletePost(postId: number, authorId: string): Promise<boolean> {
  const [p] = await db.delete(friendPosts).where(and(eq(friendPosts.id, postId), eq(friendPosts.authorId, authorId))).returning();
  if (p) void dropPhotos(p.photos);
  if (p?.voice) void deleteObject(p.voice.key).catch(() => {});
  return !!p;
}

// ── joining in ─────────────────────────────────────────────────────────

export async function react(postId: number, userId: string, kind: unknown): Promise<FriendPostView> {
  if (kind !== null && !isReaction(kind)) throw new FriendsError(400, "Pick Haha, Same or Big up.");
  await canSay(userId);
  const v = await viewer(userId);
  const p = await visiblePost(postId, v);
  if (kind === null) {
    await db.delete(friendPostReactions).where(and(eq(friendPostReactions.postId, p.id), eq(friendPostReactions.userId, userId)));
  } else {
    await db.insert(friendPostReactions).values({ postId: p.id, userId, kind })
      .onConflictDoUpdate({ target: [friendPostReactions.postId, friendPostReactions.userId], set: { kind } });
    if (p.authorId !== userId) await tellAboutReactions(p, userId).catch((e) => console.error("[friends] reaction note failed:", e));
  }
  return (await views([p], v))[0];
}

/** Who reacted, friends first, for the people who can see the post. */
export async function reactors(postId: number, userId: string): Promise<ReactorView[]> {
  await friendsMember(userId);
  const v = await viewer(userId);
  const p = await visiblePost(postId, v);
  const rows = await db.select({ id: friendPostReactions.userId, kind: friendPostReactions.kind }).from(friendPostReactions)
    .innerJoin(profiles, eq(profiles.userId, friendPostReactions.userId))
    .where(and(eq(friendPostReactions.postId, p.id), or(onFriends, eq(profiles.userId, userId)), v.blocked.size ? notInArray(friendPostReactions.userId, Array.from(v.blocked)) : undefined))
    .orderBy(desc(friendPostReactions.createdAt)).limit(200);
  const people = await friendPeople(rows.map((r) => r.id));
  return rows.sort((a, b) => Number(v.friends.has(b.id)) - Number(v.friends.has(a.id)))
    .flatMap((r) => (people.has(r.id) && isReaction(r.kind) ? [{ person: people.get(r.id)!, kind: r.kind }] : []));
}

/** One quiet row in the bell per post per day, never a push. */
async function tellAboutReactions(p: FriendPost, latestId: string) {
  const [{ n }] = await db.select({ n: count() }).from(friendPostReactions)
    .where(and(eq(friendPostReactions.postId, p.id), ne(friendPostReactions.userId, p.authorId)));
  const name = (await friendPeople([latestId])).get(latestId)?.name ?? "Someone";
  const others = Number(n) - 1;
  const title = others > 0 ? `${name} and ${others} other${others === 1 ? "" : "s"} reacted to your post` : `${name} reacted to your post`;
  const body = p.body.slice(0, 120) || (p.voice ? "Your voice post" : "Your photo on Friends");
  const url = `/friends/post/${p.id}`;
  const today = and(
    eq(twinNotifications.userId, p.authorId), eq(twinNotifications.type, "friend_reaction"), eq(twinNotifications.url, url),
    gt(twinNotifications.createdAt, sql`now() - interval '24 hours'`),
  );
  const updated = await db.update(twinNotifications).set({ title, body }).where(today).returning({ id: twinNotifications.id });
  if (!updated.length) await db.insert(twinNotifications).values({ userId: p.authorId, type: "friend_reaction", title, body, url });
}

export async function vote(postId: number, userId: string, choice: unknown): Promise<FriendPostView> {
  await canSay(userId);
  const v = await viewer(userId);
  const p = await visiblePost(postId, v);
  const c = Number(choice);
  if (!p.pollOptions || !Number.isInteger(c) || c < 0 || c >= p.pollOptions.length) throw new FriendsError(400, "Pick one of the answers.");
  await db.insert(friendPollVotes).values({ postId: p.id, userId, choice: c })
    .onConflictDoUpdate({ target: [friendPollVotes.postId, friendPollVotes.userId], set: { choice: c } });
  return (await views([p], v))[0];
}

export async function comment(postId: number, userId: string, raw: unknown, to?: unknown): Promise<FriendCommentView> {
  await canSay(userId);
  const v = await viewer(userId);
  const p = await visiblePost(postId, v);
  if (p.hiddenAt) throw new FriendsError(403, "Replies are off while the team looks at this post.");
  const body = cleanText(raw, COMMENT_MAX + 1);
  if (!body) throw new FriendsError(400, "Write something first.");
  if (body.length > COMMENT_MAX) throw new FriendsError(400, `Keep it under ${COMMENT_MAX} characters.`);
  refuseUnsafe(userId, body);
  // Only someone already in this conversation, as far as I can see it.
  let toUserId: string | null = null;
  if (typeof to === "string" && to && to !== userId) {
    const [there] = await db.select({ id: friendPostComments.id }).from(friendPostComments)
      .where(and(eq(friendPostComments.postId, p.id), eq(friendPostComments.authorId, to), commentVisible(v))).limit(1);
    if (there) toUserId = to;
  }
  const [c] = await db.insert(friendPostComments).values({ postId: p.id, authorId: userId, body, toUserId }).returning();
  safety.scanText({ senderId: userId, text: body, source: "friends", refId: p.id }).catch(() => {});
  const people = await friendPeople([userId, ...(toUserId ? [toUserId] : [])]);
  await tellAboutReply(p, personOr(people, userId), body, toUserId).catch((e) => console.error("[friends] reply note failed:", e));
  return commentView(c, p.authorId, userId, people);
}

/** The writer hears every reply, and so does the person it answers; others in the conversation once a day per post. */
async function tellAboutReply(p: FriendPost, from: FriendPerson, body: string, to: string | null) {
  const url = `/friends/post/${p.id}`;
  const tag = `friend-post-${p.id}`;
  const preview = body.slice(0, 140);
  if (p.authorId !== from.userId) {
    await notify(p.authorId, "friends", { type: "friend_reply", title: to === p.authorId ? `${from.name} replied to you` : `${from.name} replied to your post`, body: preview, url, tag });
  }
  const rows = await db.selectDistinct({ id: friendPostComments.authorId }).from(friendPostComments).where(eq(friendPostComments.postId, p.id));
  const others = rows.map((r) => r.id).filter((id) => id !== p.authorId && id !== from.userId);
  if (!others.length) return;
  const cut = await blockedIds(from.userId);
  const still = await db.select({ id: profiles.userId }).from(profiles).where(and(inArray(profiles.userId, others), onFriends));
  for (const { id } of still) {
    if (cut.has(id)) continue;
    // Someone who has since blocked the writer can't open the post either.
    if (await storage.isBlocked(id, p.authorId) || await storage.isBlocked(p.authorId, id)) continue;
    if (id === to) {
      await notify(id, "friends", { type: "friend_reply", title: `${from.name} replied to you`, body: preview, url, tag });
      continue;
    }
    await notify(id, "friends", { type: "friend_reply", title: `${from.name} also replied`, body: preview, url, tag },
      { dedupeKey: `friend-reply-${p.id}-${id}-${harareDay()}` });
  }
}

export async function deleteComment(commentId: number, userId: string): Promise<void> {
  const [row] = await db.select({ id: friendPostComments.id, authorId: friendPostComments.authorId, postAuthor: friendPosts.authorId })
    .from(friendPostComments).innerJoin(friendPosts, eq(friendPosts.id, friendPostComments.postId)).where(eq(friendPostComments.id, commentId));
  if (!row) throw new FriendsError(404, "That reply is already gone.");
  if (row.authorId !== userId && row.postAuthor !== userId) throw new FriendsError(403, "Not yours to remove.");
  await db.delete(friendPostComments).where(eq(friendPostComments.id, commentId));
}

// ── reports ────────────────────────────────────────────────────────────

const tableFor = (type: string) => (type === "friend_post" ? friendPosts : type === "friend_comment" ? friendPostComments : null);

/** After a report lands: enough different people, and it's hidden until the team looks. */
export async function hideIfReported(type: string, id: number, subjectId: string): Promise<boolean> {
  const table = tableFor(type);
  if (!table || !Number.isInteger(id)) return false;
  const [{ n }] = await db.select({ n: sql<number>`count(distinct ${reports.reporterId})` }).from(reports).where(and(
    eq(reports.subjectId, subjectId), inArray(reports.status, ["open", "investigating"]),
    sql`${reports.evidence} @> ${JSON.stringify([{ type, id: String(id) }])}::jsonb`,
  ));
  if (Number(n) < REPORTS_TO_HIDE) return false;
  const hid = await db.update(table).set({ hiddenAt: new Date() })
    .where(and(eq(table.id, id), eq(table.authorId, subjectId), isNull(table.hiddenAt))).returning({ id: table.id });
  return hid.length > 0;
}

/** The team looked and it's fine: back up it goes. */
export async function unhideReported(type: string, id: number): Promise<void> {
  const table = tableFor(type);
  if (table && Number.isInteger(id)) await db.update(table).set({ hiddenAt: null }).where(eq(table.id, id));
}

/** The kinds of thing on Friends a report can point at. */
export const FRIEND_EVIDENCE = ["friend_post", "friend_comment", "friend_wave", "friend_page", "board_plan", "fireside", "fireside_line"] as const;
export const isFriendEvidence = (type: string) => (FRIEND_EVIDENCE as readonly string[]).includes(type);
type Report = { subjectId: string; reporterId: string };

/** The wave a report cites: only one its subject sent to the person reporting. */
const citedWave = (id: string, r: Report) => and(eq(friendWaves.id, Number(id)), eq(friendWaves.fromId, r.subjectId), eq(friendWaves.toId, r.reporterId));

/** The words (and photos) a report points at, for the console. */
export async function reportedContent(type: string, id: string, r: Report): Promise<string | null> {
  if (type === "friend_page") {
    const [p] = await db.select().from(friendPages).where(eq(friendPages.userId, r.subjectId));
    return p ? [p.line, ...p.prompts.map((x) => `${promptLabel(x.key)}: ${x.text}`), p.cover?.url].filter(Boolean).join("\n") || null : null;
  }
  if (!Number.isInteger(Number(id))) return null;
  if (type === "fireside" || type === "fireside_line") return firesideWords(type, Number(id), r);
  if (type === "friend_wave") {
    const [w] = await db.select({ body: friendWaves.body }).from(friendWaves).where(citedWave(id, r));
    return w?.body ?? null;
  }
  if (type === "board_plan") {
    const [p] = await db.select().from(boardPlans).where(and(eq(boardPlans.id, Number(id)), eq(boardPlans.hostId, r.subjectId)));
    return p ? [p.title, p.placeText].filter(Boolean).join("\n") : null;
  }
  if (type === "friend_post") {
    const [p] = await db.select().from(friendPosts).where(eq(friendPosts.id, Number(id)));
    if (!p) return null;
    return [p.body, p.pollOptions?.length ? `Poll: ${p.pollOptions.join(" / ")}` : "", p.voice ? `Voice post, ${Math.round(p.voice.durationMs / 1000)} seconds` : "", ...p.photos.map((x) => x.url)].filter(Boolean).join("\n");
  }
  const [c] = await db.select({ body: friendPostComments.body }).from(friendPostComments).where(eq(friendPostComments.id, Number(id)));
  return c?.body ?? null;
}

/** A voice post by the person reported, or null when it isn't one. */
export async function reportedVoice(postId: number, authorId: string): Promise<FriendPost | null> {
  if (!Number.isInteger(postId)) return null;
  const [p] = await db.select().from(friendPosts).where(and(eq(friendPosts.id, postId), eq(friendPosts.authorId, authorId)));
  return p?.voice ? p : null;
}

/** The team removes it. False when it isn't that member's. */
export async function removeReported(type: string, id: string, r: Report): Promise<boolean> {
  if (type === "friend_page") {
    const [before] = await db.select({ cover: friendPages.cover }).from(friendPages).where(eq(friendPages.userId, r.subjectId));
    if (!before) return false;
    await db.update(friendPages).set({ line: null, prompts: [], cover: null, updatedAt: new Date() }).where(eq(friendPages.userId, r.subjectId));
    if (before.cover) void dropPhotos([before.cover]);
    return true;
  }
  if (!Number.isInteger(Number(id))) return false;
  if (type === "friend_wave") {
    return (await db.update(friendWaves).set({ body: null }).where(citedWave(id, r)).returning({ id: friendWaves.id })).length > 0;
  }
  if (type === "fireside" || type === "fireside_line") return removeFiresideWords(type, Number(id), r);
  if (type === "board_plan") return cancelPlan(Number(id), r.subjectId);
  if (type === "friend_post") return deletePost(Number(id), r.subjectId);
  const gone = await db.delete(friendPostComments)
    .where(and(eq(friendPostComments.id, Number(id)), eq(friendPostComments.authorId, r.subjectId))).returning({ id: friendPostComments.id });
  return gone.length > 0;
}

// ── routes ─────────────────────────────────────────────────────────────

export function friendsRoute(getUserId: (req: Request) => string | null | undefined, fn: (req: Request, res: Response, userId: string) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      await fn(req, res, userId);
    } catch (e) {
      if (e instanceof FriendsError) return res.status(e.status).json({ message: e.message });
      console.error("[friends] request failed:", e);
      if (!res.headersSent) res.status(500).json({ message: "Something went wrong. Try again." });
    }
  };
}

/** The audio itself. The caller has checked this person may hear it. */
export async function sendVoice(res: Response, p: FriendPost) {
  const audio = p.voice && await getObjectBuffer(p.voice.key);
  if (!audio) throw new FriendsError(404, "That recording isn't here any more.");
  const ext = p.voice!.key.split(".").pop();
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.type(Object.entries(VOICE_TYPES).find(([, e]) => e === ext)?.[0] ?? "application/octet-stream").send(audio);
}

const parse = (v: unknown): unknown => {
  if (typeof v !== "string" || !v) return null;
  try { return JSON.parse(v); } catch { return v; }
};

export function registerFriendFeedRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  ensureFeedSchema().catch((e) => console.error("[friends] schema check failed:", e));
  const route = (fn: (req: Request, res: Response, userId: string) => Promise<unknown>) => friendsRoute(getUserId, fn);
  const id = (req: Request) => Number(req.params.id);

  app.get("/api/friends/posts", route(async (req, res, userId) => {
    const before = Number(req.query.before);
    res.json(await feed(userId, {
      scope: req.query.scope === "friends" ? "friends" : "everyone",
      author: typeof req.query.author === "string" && req.query.author ? req.query.author : undefined,
      before: Number.isInteger(before) && before > 0 ? before : undefined,
    }));
  }));
  app.get("/api/friends/posts/:id", route(async (req, res, userId) => res.json(await onePost(id(req), userId))));
  app.get("/api/friends/posts/:id/reactions", route(async (req, res, userId) => res.json(await reactors(id(req), userId))));
  app.get("/api/friends/posts/:id/voice", route(async (req, res, userId) => {
    await friendsMember(userId);
    await sendVoice(res, await visiblePost(id(req), await viewer(userId)));
  }));
  const files = uploadPost.fields([{ name: "photos", maxCount: POST_PHOTOS_MAX }, { name: "voice", maxCount: 1 }]);
  app.post("/api/friends/posts", files, route(async (req, res, userId) => {
    const sent = (req.files ?? {}) as Record<string, Express.Multer.File[] | undefined>;
    const pics = sent.photos ?? [];
    const recording = sent.voice?.[0];
    const input: NewPost = {
      body: req.body?.body, audience: req.body?.audience, poll: parse(req.body?.poll),
      aboutToday: req.body?.aboutToday === "true", theme: req.body?.theme,
    };
    await checkNewPost(userId, input, pics.length, !!recording);
    const photos: PostPhoto[] = [];
    let voice: NewPost["voice"] = null;
    try {
      if (recording) voice = await storeVoice(recording, { durationMs: req.body?.durationMs, peaks: parse(req.body?.peaks) });
      for (const f of pics) photos.push(await storePhoto(f));
      res.status(201).json(await createPost(userId, { ...input, photos, voice }));
    } catch (e) {
      void dropPhotos(photos);
      if (voice) void deleteObject(voice.key).catch(() => {});
      throw e;
    }
  }));
  app.patch("/api/friends/posts/:id", route(async (req, res, userId) => res.json(await editPost(id(req), userId, req.body?.body))));
  app.delete("/api/friends/posts/:id", route(async (req, res, userId) => {
    if (!(await deletePost(id(req), userId))) throw new FriendsError(404, "That post isn't here any more.");
    res.json({ ok: true });
  }));
  app.put("/api/friends/posts/:id/reaction", route(async (req, res, userId) => res.json(await react(id(req), userId, req.body?.kind ?? null))));
  app.post("/api/friends/posts/:id/vote", route(async (req, res, userId) => res.json(await vote(id(req), userId, req.body?.choice))));
  app.post("/api/friends/posts/:id/comments", route(async (req, res, userId) => res.status(201).json(await comment(id(req), userId, req.body?.body, req.body?.to))));
  app.delete("/api/friends/comments/:id", route(async (req, res, userId) => { await deleteComment(id(req), userId); res.json({ ok: true }); }));
}
