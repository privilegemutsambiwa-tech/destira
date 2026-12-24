// Plans members make (docs/destira-3-upgrade-prompt.md Part O4).
//   GET    /api/board                         mine, the ones I asked to join, and the week's open plans
//   GET    /api/board/places?q=               public places a plan can be at
//   GET    /api/board/:id                     one plan
//   POST   /api/board                         { title, startsAt, placeId | placeText, seats, who, audience, invite, postId, matchId }
//   DELETE /api/board/:id                     the host calls it off
//   POST   /api/board/:id/in                  join, or ask to
//   DELETE /api/board/:id/in                  never mind
//   POST   /api/board/:id/on-my-way           tell the others
//   POST   /api/board/:id/requests/:userId    { approve } the host decides
// The timeline that gathers these with everything else is in plans.ts.
// Safety (Part B): a plan strangers can see is at a public place from
// `places` and the host chooses who comes. Typed places are for friends only,
// and friends who are asked along don't need a second yes. Single-gender
// plans are only for that gender, and blocks hide plans both ways.
import type { Express, Request } from "express";
import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { db } from "../db";
import { boardPlanRequests, boardPlans, friendPosts, groups, places, profiles, type BoardPlan } from "@shared/schema";
import {
  BOARD_DAYS, BOARD_HOSTING_MAX, BOARD_MIN_LEAD_MIN, BOARD_PLACE_MAX, BOARD_PLACE_TYPES, BOARD_SEATS_MAX, BOARD_TITLE_MAX, BOARD_WHO_VALUES,
  PLANS_HOSTING_MAX, isBoardAudience, onWayOpen,
  type BoardAudience, type BoardMe, type BoardPerson, type BoardPlace, type BoardPlanView, type BoardRequestStatus, type BoardWho,
} from "@shared/board";
import { publicTextProblem } from "@shared/friends-feed";
import type { PlanState, PostPlan } from "@shared/plans";
import { storage } from "../storage";
import { notify } from "../push";
import { friendChat } from "./chats";
import { friendPeople, onFriends, viewer, visiblePost, type Viewer } from "./feed";

type Fail = { error: number; message: string };
const fail = (error: number, message: string): Fail => ({ error, message });
const planUrl = (id: number) => `/friends/plan/${id}`;

/** New columns on tables that scripts/migrate-board.ts made. */
export async function ensurePlansSchema(): Promise<void> {
  await db.execute(sql`ALTER TABLE board_plans
    ADD COLUMN IF NOT EXISTS place_text text,
    ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'everyone',
    ADD COLUMN IF NOT EXISTS post_id integer,
    ADD COLUMN IF NOT EXISTS on_way jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS day_before_at timestamp,
    ADD COLUMN IF NOT EXISTS soon_at timestamp`);
  await db.execute(sql`ALTER TABLE board_plans ALTER COLUMN place_id DROP NOT NULL`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS board_plans_post_idx ON board_plans (post_id)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS friend_free (
    user_id varchar PRIMARY KEY REFERENCES users(id),
    slots jsonb NOT NULL DEFAULT '[]'::jsonb,
    audience text NOT NULL DEFAULT 'friends',
    updated_at timestamp NOT NULL DEFAULT now()
  )`);
}

// ── places ─────────────────────────────────────────────────────────────

/** Seeded or admin-verified public places only: never a member's "I'm at…". */
const publicPlace = and(
  inArray(places.placeType, [...BOARD_PLACE_TYPES]),
  or(isNull(places.createdByUserId), isNotNull(places.verifiedAt)),
);
const placeView = (p: { id: number; name: string; suburb: string; city: string }): BoardPlace => ({
  id: p.id, name: p.name,
  detail: p.suburb === "CBD" ? `${p.city} CBD` : p.suburb.trim().toLowerCase() === p.city.trim().toLowerCase() ? p.city : `${p.suburb}, ${p.city}`,
});

/** Matching public places, the member's own suburb and city first. */
export async function searchPlaces(q: string, userId: string): Promise<BoardPlace[]> {
  const like = `%${q.trim()}%`;
  const me = await storage.getProfile(userId);
  const parts = (me?.location || me?.locationName || "").split(",").map((x) => x.trim()).filter(Boolean);
  const area = parts[0] ?? "";
  const city = parts.length > 1 ? parts[parts.length - 1] : area;
  const rows = await db.select().from(places)
    .where(q.trim() ? and(publicPlace, or(ilike(places.name, like), ilike(places.suburb, like))) : publicPlace)
    .orderBy(
      sql`case when lower(${places.suburb}) = lower(${area}) then 0 when lower(${places.city}) = lower(${city}) then 1 else 2 end`,
      asc(places.name),
    ).limit(12);
  return rows.map(placeView);
}

// ── reading ────────────────────────────────────────────────────────────

const personOr = (m: Map<string, BoardPerson>, id: string): BoardPerson =>
  m.get(id) ?? { userId: id, name: "Someone", area: null, photoUrl: null, isVerified: false };
const placeOf = (p: BoardPlan, all: (typeof places.$inferSelect)[]): BoardPlace => {
  const at = all.find((x) => x.id === p.placeId);
  return at ? placeView(at) : { id: null, name: p.placeText || "Place to be agreed", detail: "" };
};
const placesOf = async (plans: BoardPlan[]) => {
  const ids = Array.from(new Set(plans.flatMap((p) => p.placeId ?? [])));
  return ids.length ? db.select().from(places).where(inArray(places.id, ids)) : [];
};
type Row = typeof boardPlanRequests.$inferSelect;
const requestsOf = (ids: number[]): Promise<Row[]> =>
  ids.length ? db.select().from(boardPlanRequests).where(inArray(boardPlanRequests.planId, ids)).orderBy(asc(boardPlanRequests.id)) : Promise.resolve([]);

export async function planViews(plans: BoardPlan[], v: Viewer): Promise<BoardPlanView[]> {
  if (!plans.length) return [];
  const [reqs, pls] = await Promise.all([requestsOf(plans.map((p) => p.id)), placesOf(plans)]);
  const ppl = await friendPeople([...plans.map((p) => p.hostId), ...reqs.map((r) => r.userId)]);
  return plans.map((p) => {
    const mine = reqs.filter((r) => r.planId === p.id);
    const approved = mine.filter((r) => r.status === "approved");
    const me = mine.find((r) => r.userId === v.id);
    const isMine = p.hostId === v.id;
    const inside = isMine || me?.status === "approved";
    const shown = (rows: Row[]) => rows.filter((r) => !v.blocked.has(r.userId))
      .sort((a, b) => Number(v.friends.has(b.userId)) - Number(v.friends.has(a.userId))).map((r) => personOr(ppl, r.userId));
    return {
      id: p.id,
      title: p.title,
      startsAt: p.startsAt.toISOString(),
      place: placeOf(p, pls),
      seats: p.seats,
      taken: approved.length,
      who: p.who as BoardWho,
      audience: p.audience as BoardAudience,
      host: personOr(ppl, p.hostId),
      isMine,
      myStatus: (me?.status as BoardRequestStatus) ?? null,
      chatGroupId: inside ? p.chatGroupId : null,
      // Who's coming is for the people coming. Anyone else sees the friends they'd know there.
      going: shown(inside ? approved : approved.filter((r) => v.friends.has(r.userId))),
      invited: inside ? shown(mine.filter((r) => r.status === "invited")) : [],
      onWay: inside ? p.onWay : [],
      requests: isMine ? mine.filter((r) => ["pending", "approved", "declined"].includes(r.status)).map((r) => ({ person: personOr(ppl, r.userId), status: r.status as BoardRequestStatus })) : [],
    };
  });
}

/** Can this member see this plan? `status` is where they already stand with it. */
function canSee(p: BoardPlan, v: Viewer, gender: string | null, status: string | null): boolean {
  if (p.hostId === v.id) return true;
  if (v.blocked.has(p.hostId)) return false;
  if (status) return true;
  if (p.audience !== "everyone") return p.audience === "friends" && v.friends.has(p.hostId);
  if (p.who === "women") return gender === "woman";
  if (p.who === "men") return gender === "man";
  return true;
}
const genderOf = async (userId: string) => (await storage.getProfile(userId))?.gender ?? null;
const upcoming = (now = new Date()) => and(isNull(boardPlans.cancelledAt), gt(boardPlans.startsAt, now));

/** Every plan this member may see in the coming week, soonest first, with where they stand with each. */
export async function weekPlans(v: Viewer, now = new Date()): Promise<{ plan: BoardPlan; status: string | null }[]> {
  const until = new Date(now.getTime() + BOARD_DAYS * 86_400_000);
  const [gender, rows] = await Promise.all([
    genderOf(v.id),
    db.select({ plan: boardPlans, status: boardPlanRequests.status }).from(boardPlans)
      .innerJoin(profiles, eq(profiles.userId, boardPlans.hostId))
      .leftJoin(boardPlanRequests, and(eq(boardPlanRequests.planId, boardPlans.id), eq(boardPlanRequests.userId, v.id)))
      .where(and(
        upcoming(now), lt(boardPlans.startsAt, until), eq(profiles.moderationStatus, "active"),
        or(eq(boardPlans.hostId, v.id), eq(boardPlans.audience, "everyone"), isNotNull(boardPlanRequests.id),
          v.friends.size ? and(eq(boardPlans.audience, "friends"), inArray(boardPlans.hostId, Array.from(v.friends))) : undefined),
      ))
      .orderBy(asc(boardPlans.startsAt)).limit(200),
  ]);
  return rows.filter((r) => canSee(r.plan, v, gender, r.status));
}

export async function boardMe(userId: string): Promise<BoardMe> {
  const v = await viewer(userId);
  const rows = await weekPlans(v);
  const pv = await planViews(rows.map((r) => r.plan), v);
  const mine = pv.filter((p) => p.isMine);
  return {
    mine, asked: pv.filter((p) => !p.isMine && p.myStatus), open: pv.filter((p) => !p.isMine && !p.myStatus),
    canHost: mine.filter((p) => p.audience === "everyone").length < BOARD_HOSTING_MAX && mine.length < PLANS_HOSTING_MAX,
  };
}

/** A plan this member may open, with where they stand. Afterwards it's only for who went. */
async function openable(planId: number, v: Viewer): Promise<{ plan: BoardPlan; status: string | null } | null> {
  if (!Number.isInteger(planId)) return null;
  const [row] = await db.select({ plan: boardPlans, status: boardPlanRequests.status, active: profiles.moderationStatus }).from(boardPlans)
    .leftJoin(profiles, eq(profiles.userId, boardPlans.hostId))
    .leftJoin(boardPlanRequests, and(eq(boardPlanRequests.planId, boardPlans.id), eq(boardPlanRequests.userId, v.id)))
    .where(and(eq(boardPlans.id, planId), isNull(boardPlans.cancelledAt)));
  if (!row || (row.plan.hostId !== v.id && row.active !== "active")) return null;
  if (row.plan.startsAt <= new Date() && row.plan.hostId !== v.id && row.status !== "approved") return null;
  return canSee(row.plan, v, await genderOf(v.id), row.status) ? row : null;
}

export async function onePlan(planId: number, userId: string): Promise<BoardPlanView | Fail> {
  const v = await viewer(userId);
  const row = await openable(planId, v);
  return row ? (await planViews([row.plan], v))[0] : fail(404, "This plan isn't on any more.");
}

export const planState = (p: Pick<BoardPlanView, "isMine" | "myStatus">): PlanState =>
  p.isMine ? "mine" : p.myStatus === "approved" ? "going" : p.myStatus === "pending" ? "asked" : p.myStatus === "invited" ? "invited" : null;
/** What tapping "I'm in" would do: friends are simply in, anyone else asks. */
export function planJoin(p: BoardPlanView): PostPlan["join"] {
  if (p.isMine || p.seats <= p.taken) return null;
  if (p.myStatus === "invited" || p.myStatus === "passed") return "in";
  return p.myStatus ? null : p.audience === "friends" ? "in" : "ask";
}

/** The coming plan made from each of these posts, where this member may see it. */
export async function plansFromPosts(postIds: number[], v: Viewer): Promise<{ plans: Map<number, PostPlan>; taken: Set<number> }> {
  const none = { plans: new Map<number, PostPlan>(), taken: new Set<number>() };
  if (!postIds.length) return none;
  const rows = await db.select({ plan: boardPlans, status: boardPlanRequests.status }).from(boardPlans)
    .innerJoin(profiles, and(eq(profiles.userId, boardPlans.hostId), eq(profiles.moderationStatus, "active")))
    .leftJoin(boardPlanRequests, and(eq(boardPlanRequests.planId, boardPlans.id), eq(boardPlanRequests.userId, v.id)))
    .where(and(inArray(boardPlans.postId, postIds), upcoming())).orderBy(asc(boardPlans.id));
  if (!rows.length) return none;
  const gender = await genderOf(v.id);
  const seen = await planViews(rows.filter((r) => canSee(r.plan, v, gender, r.status)).map((r) => r.plan), v);
  return {
    taken: new Set(rows.map((r) => r.plan.postId!)),
    plans: new Map(seen.map((p) => [rows.find((r) => r.plan.id === p.id)!.plan.postId!, onCard(p)])),
  };
}

/** Coming plans by id, where this member may see them: the card in a chat. */
export async function plansByIds(ids: number[], userId: string): Promise<Map<number, PostPlan>> {
  if (!ids.length) return new Map();
  const v = await viewer(userId);
  const rows = await db.select({ plan: boardPlans, status: boardPlanRequests.status }).from(boardPlans)
    .leftJoin(boardPlanRequests, and(eq(boardPlanRequests.planId, boardPlans.id), eq(boardPlanRequests.userId, userId)))
    .where(and(inArray(boardPlans.id, ids), upcoming()));
  const gender = await genderOf(userId);
  const seen = await planViews(rows.filter((r) => canSee(r.plan, v, gender, r.status)).map((r) => r.plan), v);
  return new Map(seen.map((p) => [p.id, onCard(p)]));
}
/** A plan, small: on a post or in a chat. */
const onCard = (p: BoardPlanView): PostPlan => ({
  id: p.id, title: p.title, startsAt: p.startsAt, place: p.place.name, left: Math.max(0, p.seats - p.taken), state: planState(p), join: planJoin(p),
});

/** Plans this member was at in the past week, with the people who came. */
export async function pastPlans(v: Viewer, now = new Date()): Promise<BoardPlanView[]> {
  const rows = await db.selectDistinct({ plan: boardPlans }).from(boardPlans)
    .innerJoin(boardPlanRequests, and(eq(boardPlanRequests.planId, boardPlans.id), eq(boardPlanRequests.status, "approved")))
    .where(and(
      isNull(boardPlans.cancelledAt), lte(boardPlans.startsAt, now), gt(boardPlans.startsAt, new Date(now.getTime() - 7 * 86_400_000)),
      or(eq(boardPlans.hostId, v.id), eq(boardPlanRequests.userId, v.id)),
    )).orderBy(desc(boardPlans.startsAt)).limit(5);
  return planViews(rows.map((r) => r.plan), v);
}

// ── changing ───────────────────────────────────────────────────────────

async function firstName(userId: string) {
  return (await friendPeople([userId])).get(userId)?.name ?? "Someone";
}
const when = (d: Date) => d.toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Harare" });
const tell = (userId: string, planId: number, title: string, body: string) =>
  notify(userId, "board", { type: "board", title, body, url: planUrl(planId), tag: `board-${planId}` }).catch(() => {});

export async function postPlan(userId: string, body: Record<string, unknown>): Promise<BoardPlan | Fail> {
  const me = await storage.getProfile(userId);
  if (!me?.onboardingCompleted) return fail(403, "Finish your profile first.");
  if (me.moderationStatus !== "active") return fail(403, "Your account can't post plans right now.");
  const title = typeof body.title === "string" ? body.title.trim().replace(/\s+/g, " ").slice(0, BOARD_TITLE_MAX) : "";
  if (title.length < 3) return fail(400, "Say what the plan is.");
  const startsAt = new Date(String(body.startsAt ?? ""));
  if (Number.isNaN(startsAt.getTime())) return fail(400, "When is it?");
  if (startsAt.getTime() < Date.now() + BOARD_MIN_LEAD_MIN * 60_000) return fail(400, `At least ${BOARD_MIN_LEAD_MIN} minutes from now, so people can answer.`);
  if (startsAt.getTime() > Date.now() + BOARD_DAYS * 86_400_000) return fail(400, "Plans are for the next 7 days.");
  const audience = body.audience === undefined ? "everyone" : body.audience;
  if (!isBoardAudience(audience)) return fail(400, "Who can see it?");
  const seats = Math.floor(Number(body.seats));
  if (!(seats >= 1 && seats <= BOARD_SEATS_MAX)) return fail(400, `Between 1 and ${BOARD_SEATS_MAX} seats.`);
  const who = audience === "everyone" ? String(body.who ?? "anyone") : "anyone";
  if (!BOARD_WHO_VALUES.includes(who)) return fail(400, "Anyone, women only or men only.");
  if (who === "women" && me.gender !== "woman") return fail(400, "Women-only plans are for women to post.");
  if (who === "men" && me.gender !== "man") return fail(400, "Men-only plans are for men to post.");

  // Where. Words of their own only when nobody but friends can read them.
  let placeId: number | null = null;
  let placeText: string | null = null;
  if (body.placeId != null) {
    const [place] = await db.select({ id: places.id }).from(places).where(and(eq(places.id, Number(body.placeId)), publicPlace));
    if (!place) return fail(400, "Pick a public place from the list.");
    placeId = place.id;
  } else if (audience === "everyone") {
    return fail(400, "Pick a public place from the list.");
  } else {
    placeText = typeof body.placeText === "string" ? body.placeText.trim().replace(/\s+/g, " ").slice(0, BOARD_PLACE_MAX) || null : null;
  }
  const problem = audience === "everyone" ? publicTextProblem(title) : null;
  if (problem) return fail(400, problem);

  // Who. Only friends can be asked along.
  const v = await viewer(userId);
  const asked = Array.isArray(body.invite) ? Array.from(new Set(body.invite.map(String))).filter((id) => v.friends.has(id) && !v.blocked.has(id)) : [];
  const invited = asked.length
    ? await db.select({ id: profiles.userId, gender: profiles.gender }).from(profiles).where(and(inArray(profiles.userId, asked), onFriends))
    : [];
  if (audience === "invited" && !invited.length) return fail(400, "Pick at least one friend.");
  if (invited.length > seats) return fail(400, `That's ${invited.length} people for ${seats} ${seats === 1 ? "seat" : "seats"}. Add seats or ask fewer.`);
  if (who !== "anyone" && invited.some((i) => i.gender !== (who === "women" ? "woman" : "man"))) return fail(400, "Someone you picked can't come to this one. Change who it's for.");

  // The post it came from: mine or a friend's, and only one coming plan each.
  let post: typeof friendPosts.$inferSelect | null = null;
  if (body.postId != null) {
    post = await visiblePost(Number(body.postId), v).catch(() => null);
    if (!post || (post.authorId !== userId && !v.friends.has(post.authorId))) return fail(404, "That post isn't there any more.");
    if ((await plansFromPosts([post.id], v)).taken.has(post.id)) return fail(409, "There's already a plan from this post.");
  }

  const hosting = await db.select({ audience: boardPlans.audience }).from(boardPlans).where(and(eq(boardPlans.hostId, userId), upcoming()));
  if (hosting.length >= PLANS_HOSTING_MAX) return fail(409, `You have ${PLANS_HOSTING_MAX} plans up already. Let one happen first.`);
  if (audience === "everyone" && hosting.filter((h) => h.audience === "everyone").length >= BOARD_HOSTING_MAX) {
    return fail(409, `You have ${BOARD_HOSTING_MAX} plans open to everyone already. Let one happen first, or make this one for friends.`);
  }
  const plan = await db.transaction(async (tx) => {
    const [p] = await tx.insert(boardPlans).values({ hostId: userId, title, startsAt, placeId, placeText, seats, who, audience, postId: post?.id ?? null }).returning();
    if (invited.length) await tx.insert(boardPlanRequests).values(invited.map((i) => ({ planId: p.id, userId: i.id, status: "invited" })));
    return p;
  });
  // Made inside a friend's chat: it shows there too.
  const chatWith = body.matchId != null && await friendChat(Number(body.matchId), userId);
  if (chatWith && invited.some((i) => i.id === chatWith.otherId)) {
    await storage.sendDirectMessage(chatWith.matchId, userId, `${title}, ${when(startsAt)}`, { contentType: "invite", mediaMeta: { planId: plan.id } });
  }
  const name = await firstName(userId);
  for (const i of invited) void tell(i.id, plan.id, `${name} asked you along: ${title}`, `${when(startsAt)}. Are you in?`);
  if (post && post.authorId !== userId && !invited.some((i) => i.id === post!.authorId) && audience !== "invited") {
    void tell(post.authorId, plan.id, `${name} made a plan from your post`, `${title}, ${when(startsAt)}. Are you in?`);
  }
  return plan;
}

const requestOf = async (planId: number, userId: string): Promise<Row | undefined> =>
  (await db.select().from(boardPlanRequests).where(and(eq(boardPlanRequests.planId, planId), eq(boardPlanRequests.userId, userId))))[0];

/** Gives them a seat if there is one, and opens the plan's chat to them. */
async function letIn(p: BoardPlan, userId: string): Promise<boolean> {
  const seated = await db.transaction(async (tx) => {
    // One at a time per plan, so the last seat only goes once.
    await tx.execute(sql`SELECT id FROM board_plans WHERE id = ${p.id} FOR UPDATE`);
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(boardPlanRequests)
      .where(and(eq(boardPlanRequests.planId, p.id), eq(boardPlanRequests.status, "approved"), ne(boardPlanRequests.userId, userId)));
    if (n >= p.seats) return false;
    await tx.insert(boardPlanRequests).values({ planId: p.id, userId, status: "approved", decidedAt: new Date() })
      .onConflictDoUpdate({ target: [boardPlanRequests.planId, boardPlanRequests.userId], set: { status: "approved", decidedAt: new Date() } });
    return true;
  });
  if (!seated) return false;
  const groupId = await ensureChat(p);
  if (!(await storage.isGroupMember(groupId, userId))) {
    const prof = await storage.getProfile(userId);
    await storage.joinGroup(groupId, userId, prof?.groupNickname || (prof?.displayName || "Guest").split(/\s+/)[0]);
  }
  return true;
}

export async function askToJoin(planId: number, userId: string): Promise<{ status: BoardRequestStatus } | Fail> {
  const v = await viewer(userId);
  const row = await openable(planId, v);
  const me = await storage.getProfile(userId);
  if (!row || row.plan.startsAt <= new Date() || !me) return fail(404, "That plan isn't open.");
  const p = row.plan;
  if (p.hostId === userId) return fail(400, "It's your plan.");
  if (!me.onboardingCompleted) return fail(403, "Finish your profile first.");
  if (me.moderationStatus !== "active") return fail(403, "Your account can't join plans right now.");
  if (row.status && !["invited", "passed"].includes(row.status)) return { status: row.status as BoardRequestStatus };
  // Friends who were asked, or whose friend opened it to friends, are simply in.
  if (row.status || p.audience === "friends") {
    if (!(await letIn(p, userId))) return fail(409, "That plan is full.");
    void tell(p.hostId, p.id, `${await firstName(userId)} is in for "${p.title}"`, `${when(p.startsAt)}. The plan's chat is open.`);
    return { status: "approved" };
  }
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(boardPlanRequests).where(and(eq(boardPlanRequests.planId, planId), eq(boardPlanRequests.status, "approved")));
  if (n >= p.seats) return fail(409, "That plan is full.");
  await db.insert(boardPlanRequests).values({ planId, userId, status: "pending" }).onConflictDoNothing();
  void tell(p.hostId, p.id, `${await firstName(userId)} wants to come to "${p.title}"`, "Say yes or no on the plan.");
  return { status: "pending" };
}

export async function withdraw(planId: number, userId: string) {
  const p = await planFor(planId);
  const r = p && (await requestOf(planId, userId));
  if (!p || !r) return;
  // Someone who was asked along keeps the plan in reach, in case things change.
  if (r.status === "invited" || p.audience !== "everyone") await db.update(boardPlanRequests).set({ status: "passed", decidedAt: new Date() }).where(eq(boardPlanRequests.id, r.id));
  else await db.delete(boardPlanRequests).where(eq(boardPlanRequests.id, r.id));
  await db.update(boardPlans).set({ onWay: sql`${boardPlans.onWay} - ${userId}::text` }).where(eq(boardPlans.id, planId));
  if (p.chatGroupId) await storage.removeGroupMember(p.chatGroupId, userId).catch(() => {});
  if (r.status === "approved" && !p.cancelledAt && p.startsAt > new Date()) void tell(p.hostId, p.id, `${await firstName(userId)} can't make "${p.title}"`, "Their seat is open again.");
}

async function planFor(id: number): Promise<BoardPlan | undefined> {
  if (!Number.isInteger(id)) return undefined;
  const [p] = await db.select().from(boardPlans).where(eq(boardPlans.id, id));
  return p;
}

async function ensureChat(plan: BoardPlan): Promise<number> {
  const p = (await planFor(plan.id)) ?? plan;
  if (p.chatGroupId) return p.chatGroupId;
  const place = placeOf(p, await placesOf([p]));
  const group = await storage.createGroupFull({
    name: `${p.title}`.slice(0, 60),
    description: `${place.name}, ${when(p.startsAt)}. The chat for this plan.`,
    type: "plan", ownerId: p.hostId, privacyMode: "invite-only", isEventChat: true, inviteDirectJoinEnabled: false,
  });
  await db.update(groups).set({ canMembersAddOthers: false, maxMembers: p.seats + 1 }).where(eq(groups.id, group.id));
  const host = await storage.getProfile(p.hostId);
  await storage.joinGroup(group.id, p.hostId, host?.groupNickname || (host?.displayName || "Host").split(/\s+/)[0]);
  await db.update(boardPlans).set({ chatGroupId: group.id }).where(eq(boardPlans.id, p.id));
  return group.id;
}

export async function decide(planId: number, hostId: string, userId: string, approve: boolean): Promise<BoardPlanView | Fail> {
  const p = await planFor(planId);
  if (!p || p.hostId !== hostId) return fail(404, "No such plan.");
  if (p.cancelledAt || p.startsAt <= new Date()) return fail(409, "That plan has passed.");
  const r = await requestOf(planId, userId);
  if (!r || !["pending", "approved", "declined"].includes(r.status)) return fail(404, "They're not asking any more.");
  if (approve && r.status !== "approved") {
    if (!(await letIn(p, userId))) return fail(409, "No seats left. Add more by posting a new plan, or say no.");
    void tell(userId, p.id, `You're in: ${p.title}`, `${placeOf(p, await placesOf([p])).name}, ${when(p.startsAt)}. The plan's chat is open.`);
  } else if (!approve) {
    // A no is quiet: no push, it just shows on the plan.
    await db.update(boardPlanRequests).set({ status: "declined", decidedAt: new Date() }).where(eq(boardPlanRequests.id, r.id));
    if (p.chatGroupId) await storage.removeGroupMember(p.chatGroupId, userId).catch(() => {});
  }
  return (await planViews([(await planFor(planId))!], await viewer(hostId)))[0];
}

/** Everyone coming, the host included. */
const comers = async (p: BoardPlan) => [p.hostId, ...(await requestsOf([p.id])).filter((r) => r.status === "approved").map((r) => r.userId)];

export async function onMyWay(planId: number, userId: string): Promise<BoardPlanView | Fail> {
  const p = await planFor(planId);
  const all = p && !p.cancelledAt ? await comers(p) : [];
  if (!p || !all.includes(userId)) return fail(404, "You're not on this plan.");
  if (!onWayOpen(p.startsAt)) return fail(409, "That's for just before the plan starts.");
  const [first] = await db.update(boardPlans).set({ onWay: sql`${boardPlans.onWay} || ${JSON.stringify([userId])}::jsonb` })
    .where(and(eq(boardPlans.id, planId), sql`NOT ${boardPlans.onWay} @> ${JSON.stringify([userId])}::jsonb`)).returning();
  const v = await viewer(userId);
  if (first) {
    const name = await firstName(userId);
    for (const id of all) if (id !== userId && !v.blocked.has(id)) void tell(id, p.id, `${name} is on the way`, p.title);
  }
  return (await planViews([first ?? p], v))[0];
}

export async function cancelPlan(planId: number, hostId: string): Promise<boolean> {
  const p = await planFor(planId);
  if (!p || p.hostId !== hostId || p.cancelledAt || p.startsAt <= new Date()) return false;
  await db.update(boardPlans).set({ cancelledAt: new Date() }).where(eq(boardPlans.id, planId));
  for (const r of await requestsOf([planId])) {
    if (!["pending", "approved", "invited"].includes(r.status)) continue;
    notify(r.userId, "board", { type: "board", title: `Called off: ${p.title}`, body: "It isn't happening any more.", url: "/friends/plans", tag: `board-${p.id}` }).catch(() => {});
  }
  return true;
}

// ── reminders ──────────────────────────────────────────────────────────

const HOUR = 3600_000;

/** The day before, and two hours before, to everyone coming. Returns how many plans it reminded. */
export async function runPlanReminders(now = new Date()): Promise<number> {
  const at = (h: number) => new Date(now.getTime() + h * HOUR);
  const due = await db.select().from(boardPlans).where(and(upcoming(now), or(
    and(isNull(boardPlans.soonAt), lte(boardPlans.startsAt, at(2))),
    // Only if it was made before then: nobody needs reminding of what they just agreed to.
    and(isNull(boardPlans.dayBeforeAt), lte(boardPlans.startsAt, at(24)), gt(boardPlans.startsAt, at(12)), sql`${boardPlans.createdAt} < ${boardPlans.startsAt} - interval '26 hours'`),
  )));
  let n = 0;
  for (const p of due) {
    const soon = p.startsAt <= at(2);
    const col = soon ? boardPlans.soonAt : boardPlans.dayBeforeAt;
    // Claimed first, so a second server never sends it twice.
    const claimed = await db.update(boardPlans).set(soon ? { soonAt: now } : { dayBeforeAt: now }).where(and(eq(boardPlans.id, p.id), isNull(col))).returning({ id: boardPlans.id });
    const all = claimed.length ? await comers(p) : [];
    if (all.length < 2) continue;
    n++;
    const place = placeOf(p, await placesOf([p])).name;
    const time = p.startsAt.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Harare" });
    await Promise.all(all.map((id) => tell(id, p.id, soon ? `${p.title} at ${time}` : `Tomorrow: ${p.title}`,
      soon ? `${place}. ${all.length} going. Tell a friend where you'll be.` : `${time}, ${place}. ${all.length} going.`)));
  }
  return n;
}

let timer: NodeJS.Timeout | null = null;
export function startPlanReminders(): void {
  if (timer) return;
  const tick = () => { runPlanReminders().catch((e) => console.error("[plans] reminders failed:", e)); };
  setTimeout(tick, 45_000);
  timer = setInterval(tick, 5 * 60_000);
}

// ── routes ─────────────────────────────────────────────────────────────

export function registerBoardRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  ensurePlansSchema().catch((e) => console.error("[plans] schema check failed:", e));
  const wrap = (fn: (req: Request, res: any, userId: string) => Promise<unknown>) => async (req: Request, res: any) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try { await fn(req, res, userId); } catch (e) { console.error("[board]", e); if (!res.headersSent) res.status(500).json({ message: "Something went wrong" }); }
  };
  const send = (res: any, out: any, ok = 200) => (out && "error" in out ? res.status(out.error).json({ message: out.message }) : res.status(ok).json(out));

  app.get("/api/board", wrap(async (_req, res, userId) => res.json(await boardMe(userId))));
  app.get("/api/board/places", wrap(async (req, res, userId) => res.json(await searchPlaces(typeof req.query.q === "string" ? req.query.q : "", userId))));
  app.get("/api/board/:id", wrap(async (req, res, userId) => send(res, await onePlan(Number(req.params.id), userId))));
  app.post("/api/board", wrap(async (req, res, userId) => {
    const out = await postPlan(userId, req.body ?? {});
    if ("error" in out) return send(res, out);
    res.status(201).json((await planViews([out], await viewer(userId)))[0]);
  }));
  app.delete("/api/board/:id", wrap(async (req, res, userId) => {
    if (!(await cancelPlan(Number(req.params.id), userId))) return res.status(404).json({ message: "No such plan." });
    res.json({ ok: true });
  }));
  app.post("/api/board/:id/in", wrap(async (req, res, userId) => send(res, await askToJoin(Number(req.params.id), userId))));
  app.delete("/api/board/:id/in", wrap(async (req, res, userId) => { await withdraw(Number(req.params.id), userId); res.json({ ok: true }); }));
  app.post("/api/board/:id/on-my-way", wrap(async (req, res, userId) => send(res, await onMyWay(Number(req.params.id), userId))));
  app.post("/api/board/:id/requests/:userId", wrap(async (req, res, userId) =>
    send(res, await decide(Number(req.params.id), userId, String(req.params.userId), req.body?.approve === true))));
}
