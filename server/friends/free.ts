// "I'm free": the parts of the coming week a member is free, and who else is.
//   PUT /api/friends/free   { slots, audience, upFor }
// Read as part of GET /api/friends/plans. Only friends see it unless the
// member opens it to everyone, and even then a stranger only learns it when
// they're free at the same time in the same city.
import type { Express, Request } from "express";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { db } from "../db";
import { friendFree, friendPages, profiles } from "@shared/schema";
import type { Audience } from "@shared/friends-feed";
import { cleanSlots, planDays, type FreeView, type Slot } from "@shared/plans";
import { FriendsError, friendPeople, friendsMember, friendsRoute, onFriends, viewer, type Viewer } from "./feed";
import { savePage } from "./pages";

const PER_SLOT = 8;
const POOL = 500;

const cityOf = (p: { location: string | null; locationName: string | null }) =>
  (p.locationName || p.location || "").split(",").map((x) => x.trim().toLowerCase()).filter((x) => x && x !== "zimbabwe").pop() ?? "";
const hasAny = (slots: string[]) => sql`${friendFree.slots} ?| array[${sql.join(slots.map((s) => sql`${s}`), sql`, `)}]::text[]`;

async function othersFree(v: Viewer, slots: Slot[], friendsOnly = false) {
  if (!slots.length || (friendsOnly && !v.friends.size)) return [];
  const friend = v.friends.size ? inArray(friendFree.userId, Array.from(v.friends)) : undefined;
  const rows = await db.select({ userId: friendFree.userId, slots: friendFree.slots, location: profiles.location, locationName: profiles.locationName })
    .from(friendFree).innerJoin(profiles, and(eq(profiles.userId, friendFree.userId), onFriends))
    .where(and(ne(friendFree.userId, v.id), hasAny(slots), friendsOnly ? friend : or(friend, eq(friendFree.audience, "everyone"))))
    .limit(POOL);
  return rows.filter((r) => !v.blocked.has(r.userId));
}

export async function freeView(v: Viewer, now = Date.now()): Promise<FreeView> {
  const [[mine], [page], [me]] = await Promise.all([
    db.select().from(friendFree).where(eq(friendFree.userId, v.id)),
    db.select({ upFor: friendPages.upFor }).from(friendPages).where(eq(friendPages.userId, v.id)),
    db.select({ location: profiles.location, locationName: profiles.locationName }).from(profiles).where(eq(profiles.userId, v.id)),
  ]);
  const slots = cleanSlots(mine?.slots, now);
  const city = me ? cityOf(me) : "";
  const others = (await othersFree(v, slots)).filter((o) => v.friends.has(o.userId) || (city && cityOf(o) === city));
  const people = await friendPeople(others.map((o) => o.userId));
  return {
    slots,
    audience: mine?.audience === "everyone" ? "everyone" : "friends",
    upFor: page?.upFor ?? [],
    matches: slots.flatMap((slot) => {
      const here = others.filter((o) => o.slots.includes(slot) && people.has(o.userId))
        .map((o) => ({ ...people.get(o.userId)!, isFriend: v.friends.has(o.userId) }))
        .sort((a, b) => Number(b.isFriend) - Number(a.isFriend)).slice(0, PER_SLOT);
      return here.length ? [{ slot, people: here }] : [];
    }),
  };
}

/** Friends with some of today still free, and the soonest slot they share. */
export async function friendsFreeToday(v: Viewer, now = Date.now()): Promise<{ slot: Slot; names: string[] } | null> {
  const [today] = planDays(now);
  const slots = cleanSlots([`${today}:am`, `${today}:pm`, `${today}:eve`], now);
  const others = await othersFree(v, slots, true);
  const slot = slots.find((s) => others.some((o) => o.slots.includes(s)));
  if (!slot) return null;
  const people = await friendPeople(others.filter((o) => o.slots.includes(slot)).map((o) => o.userId));
  return { slot, names: Array.from(people.values()).map((p) => p.name) };
}

export async function hasSaidFree(userId: string, now = Date.now()): Promise<boolean> {
  const [mine] = await db.select({ slots: friendFree.slots }).from(friendFree).where(eq(friendFree.userId, userId));
  return cleanSlots(mine?.slots, now).length > 0;
}

export async function saveFree(userId: string, input: { slots?: unknown; audience?: unknown; upFor?: unknown }): Promise<FreeView> {
  const me = await friendsMember(userId);
  if (me.moderationStatus !== "active") throw new FriendsError(403, "Your account can't share this right now.");
  if (!Array.isArray(input.slots)) throw new FriendsError(400, "That didn't come through. Try again.");
  const slots = cleanSlots(input.slots);
  const audience: Audience = input.audience === "everyone" ? "everyone" : "friends";
  if (input.upFor !== undefined) await savePage(userId, { upFor: input.upFor });
  await db.insert(friendFree).values({ userId, slots, audience })
    .onConflictDoUpdate({ target: friendFree.userId, set: { slots, audience, updatedAt: sql`now()` } });
  return freeView(await viewer(userId));
}

export function registerFriendFreeRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.put("/api/friends/free", friendsRoute(getUserId, async (req, res, userId) => res.json(await saveFree(userId, req.body ?? {}))));
}
