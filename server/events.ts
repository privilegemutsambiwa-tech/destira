// Events service layer: small hosted gatherings attached to a group, with
// resonance signal (docs/redesign-handoff.md's Events build prompt).
//
// Everything that mutates event_attendees.status runs inside db.transaction()
// with the parent event row locked FOR UPDATE. That lock is what makes
// attendEvent/cancelEventAttendance safe under concurrency — two attendees
// racing for the last capped seat, or a double-tapped attend request, both
// serialize on the same event row instead of doing a read-then-write race.
import { db } from "./db";
import {
  events, eventAttendees, profiles, groupMembers, blockedUsers, groups, suburbCentroids,
  twinNotifications, twinAlertLog, places, eventPhotos, eventContactViews, eventResourcePledges,
  PRIVATE_RESIDENCE_MIN_ATTENDEES,
  type Event, type InsertEvent, type EventAttendee,
  type HostEventInput, type EventLocationTier, type Place, type EventPhoto, type EventResourcePledge,
} from "@shared/schema";
import { users } from "@shared/models/auth";
import { eq, and, ne, or, ilike, inArray, asc, desc, gte, lte, count, isNull, sql } from "drizzle-orm";
import { storage } from "./storage";
import { notifyLikersGoing } from "./reminders";
import { isCrown } from "./crown";
import { getEffectiveTier } from "./gate";
import { LIMITS } from "@shared/entitlements";
import { heldTicket, sweepEventTickets } from "./event-tickets";
import { heldDeposit, settleOnCancel, sweepDeposits } from "./event-deposits";
import { TICKET_HOST_NEEDS_VERIFIED, normalizePayoutNumber } from "@shared/event-tickets";
import { DEPOSIT_HOST_NEEDS_VERIFIED, depositPrice } from "@shared/event-deposits";
import { firstPickUntil } from "@shared/event-live";
import { MAX_COHOSTS, canSeeEvent, isCoHost, joinRefusal, pickHostEdit, runsEvent, JOIN_REFUSAL_COPY, type JoinRefusal } from "@shared/event-access";

export class EventNotFoundError extends Error {
  constructor() { super("Event not found"); }
}
export class NotEventHostError extends Error {
  constructor() { super("Only the event host can do that"); }
}
export class NotGroupMemberError extends Error {
  constructor() { super("Must be a member of the group to host an event there"); }
}
// How many events a host may put into the world per rolling 7 days (published
// or still in review) depends on their plan: Flame 3, Ember 10, Crown no limit
// (shared/entitlements.ts hostEventsPerWeek). Keeps the calendar real.
export class HostRateLimitError extends Error {
  constructor(limit: number) { super(`You've put up ${limit} events this week. Give it a few days.`); }
}
/** Selling tickets needs a verified host (shared/event-tickets.ts). */
export class TicketHostNotVerifiedError extends Error {
  constructor(deposit = false) { super(deposit ? DEPOSIT_HOST_NEEDS_VERIFIED : TICKET_HOST_NEEDS_VERIFIED); }
}
/** First pick (shared/event-live.ts): Ember and Crown have the seats for a while. */
export class FirstPickError extends Error {
  constructor(public until: Date) {
    super(`Ember and Crown members have first pick. Seats open to everyone ${until.toLocaleString("en-GB", { timeZone: "Africa/Harare", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })}.`);
  }
}
/** A show-up deposit comes before the seat (shared/event-deposits.ts). */
export class DepositRequiredError extends Error {
  constructor(cents: number) { super(`This event asks for a ${depositPrice(cents)} show-up deposit to hold your seat.`); }
}
export class ModeratorOnlyError extends Error {
  constructor() { super("Only a moderator can review events"); }
}
export class PhotoLimitError extends Error {
  constructor() { super("A place gets 6 photos, no more."); }
}
export class ContactNotReleasedError extends Error {
  constructor(msg = "Contact details unlock the day before, once you're confirmed as going.") { super(msg); }
}
/** A ticketed event: the seat comes with a paid ticket (server/event-tickets.ts). */
export class TicketRequiredError extends Error {
  constructor() { super("This event needs a ticket."); }
}

export class GenderPolicyError extends Error {
  constructor(msg: string) { super(msg); }
}
/** The event is called off, not yet open, or already over. */
export class EventClosedError extends Error {
  constructor(public reason: JoinRefusal) { super(JOIN_REFUSAL_COPY[reason]); }
}
export class EventEditError extends Error {
  constructor(msg: string) { super(msg); }
}

/**
 * Throws EventNotFoundError unless the viewer may see this event: visibility
 * and status rules (shared/event-access.ts), plus a block either way between
 * viewer and host. "Not found" rather than "forbidden", so a guessed id says
 * nothing about what is behind it. Moderators see everything.
 */
export async function assertCanSeeEvent(event: Event, viewerId: string, q: typeof db = db): Promise<void> {
  if (isEventModerator(viewerId)) return;
  const [row] = await q.select({ status: eventAttendees.status }).from(eventAttendees)
    .where(and(eq(eventAttendees.eventId, event.id), eq(eventAttendees.userId, viewerId)));
  const onList = !!row && row.status !== "cancelled";
  let inGroup = false;
  if (event.visibility === "group" && event.groupId != null) {
    const [m] = await q.select({ id: groupMembers.id }).from(groupMembers)
      .where(and(eq(groupMembers.groupId, event.groupId), eq(groupMembers.userId, viewerId)));
    inGroup = !!m;
  }
  if (!canSeeEvent(event, { viewerId, onList, inGroup })) throw new EventNotFoundError();
  if (event.hostUserId !== viewerId && !event.isOfficial) {
    const [blocked] = await q.select({ id: blockedUsers.id }).from(blockedUsers).where(or(
      and(eq(blockedUsers.blockerId, viewerId), eq(blockedUsers.blockedId, event.hostUserId)),
      and(eq(blockedUsers.blockerId, event.hostUserId), eq(blockedUsers.blockedId, viewerId)),
    ));
    if (blocked) throw new EventNotFoundError();
  }
}

/** Loads an event the viewer may see, or throws EventNotFoundError. */
export async function getVisibleEvent(eventId: number, viewerId: string): Promise<Event> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw new EventNotFoundError();
  await assertCanSeeEvent(event, viewerId);
  return event;
}

/** The floor for anyone allowed to host (Flame). */
export const HOST_WEEKLY_LIMIT = LIMITS.flame.hostEventsPerWeek;

/** Events this member may put up per rolling 7 days; null = no limit (Crown). */
export async function hostWeeklyLimit(userId: string): Promise<number | null> {
  if (await isCrown(userId)) return null;
  const tier = await getEffectiveTier(userId);
  return Math.max(HOST_WEEKLY_LIMIT, LIMITS[tier]?.hostEventsPerWeek ?? 0);
}

// ── v3: location tier (server-computed, never host-declared) ──
export function computeLocationTier(input: {
  placeVerified: boolean;
  isPrivateAddress: boolean;
}): EventLocationTier {
  if (input.isPrivateAddress) return "private_residence";
  if (input.placeVerified) return "venue_verified";
  return "venue_public_unverified";
}

export interface EventViewerCtx {
  isHost: boolean;
  myStatus: string | null;
  goingCount: number;
}

// The ONE place an event row is sanitised for a viewer. No event read path may
// return a raw row.
//   addressLine  — host always; a 'going' attendee only when the event is
//                  "confirmed viable" (private homes: >= minAttendees going AND
//                  an approved host video; everywhere else: always)
//   contactPhone / contactWhatsapp — host only in any payload; everyone else
//                  goes through GET /api/events/:id/contact (24h + going gate)
//   hostVideoUrl / poster — only once the video is 'approved'
export function serializeEvent<T extends Event>(row: T, ctx: EventViewerCtx) {
  const isPrivate = row.locationTier === "private_residence";
  const minNeeded = row.minAttendees ?? PRIVATE_RESIDENCE_MIN_ATTENDEES;
  const confirmedViable = !isPrivate || (ctx.goingCount >= minNeeded && row.hostVideoStatus === "approved");
  const addressVisible = ctx.isHost || (ctx.myStatus === "going" && confirmedViable);
  const approved = row.hostVideoStatus === "approved";

  return {
    ...row,
    addressLine: addressVisible ? row.addressLine : null,
    addressWithheld: !addressVisible && !!row.addressLine,
    contactPhone: ctx.isHost ? row.contactPhone : null,
    contactWhatsapp: ctx.isHost ? row.contactWhatsapp : null,
    payoutNumber: ctx.isHost ? row.payoutNumber : null,
    hostPayoutNote: null,
    hostPaidOutBy: null,
    contributionAmount: row.contributionAmount != null ? Number(row.contributionAmount) : null,
    hostVideoUrl: approved ? row.hostVideoUrl : null,
    hostVideoPosterUrl: approved ? row.hostVideoPosterUrl : null,
  };
}

export type SerializedEvent = ReturnType<typeof serializeEvent>;

// Names for a batch of official-event lead ids, for payloads that show
// "led by X". Display name only — never anything contact-like.
export async function leadNamesFor(leadIds: Array<string | null | undefined>): Promise<Map<string, string>> {
  const ids = Array.from(new Set(leadIds.filter((x): x is string => !!x)));
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ userId: profiles.userId, nickname: profiles.groupNickname, name: profiles.displayName })
    .from(profiles)
    .where(inArray(profiles.userId, ids));
  return new Map(rows.map((r) => [r.userId, r.nickname || r.name || "A member"]));
}

// Comma-separated user ids in EVENT_MODERATOR_IDS may approve first events out
// of the pending_review queue. Empty = nobody (events stay held).
export function isEventModerator(userId: string): boolean {
  const ids = (process.env.EVENT_MODERATOR_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return ids.includes(userId);
}

export async function approveEvent(eventId: number, moderatorId: string): Promise<Event> {
  if (!isEventModerator(moderatorId)) throw new ModeratorOnlyError();
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw new EventNotFoundError();
  if (event.status !== "pending_review") return event;
  const videoWaiting = !!event.hostVideoUrl && event.hostVideoStatus !== "approved";
  const [updated] = await db
    .update(events)
    .set(videoWaiting ? { status: "published", hostVideoStatus: "approved", hostVideoRejectReason: null } : { status: "published" })
    .where(eq(events.id, eventId))
    .returning();
  return updated;
}

type AttendeeStatus = "going" | "waitlisted" | "requested" | "declined" | "cancelled";

interface NotableAttendee {
  id: string;
  name: string;
  avatarUrl: string | null;
}
interface ResonanceBlock {
  goingCount: number;
  /** Always 0. It counted attendees whose own self-averaged trait score was
   *  80+, which says nothing about how they'd get on with the viewer
   *  (docs/destira-upgrade-prompt.md: no fake scores). Kept so older
   *  bundles that read it don't break. */
  highReadCount: number;
  /** Up to five visible, public attendees (people with photos first), for
   *  the avatar stack. Not ranked by any score. */
  notableAttendees: NotableAttendee[];
  /** How many visible people going share at least IN_COMMON_MIN interests
   *  with the viewer, and the interests shared most often among them. Facts
   *  both people put on their own profiles, never a score. */
  inCommon: { count: number; interests: string[] };
}

/** Shared interests that make someone going "in common" with the viewer. */
export const IN_COMMON_MIN = 2;

/** Pure: who going shares IN_COMMON_MIN+ interests with the viewer. */
export function interestsInCommon(mine: string[], theirs: string[][]): { count: number; interests: string[] } {
  const norm = (x: string) => x.trim().toLowerCase();
  const myLabel = new Map(mine.map((m) => [norm(m), m]));
  const tally = new Map<string, number>();
  let count = 0;
  for (const list of theirs) {
    const shared = Array.from(new Set(list.map(norm))).filter((i) => myLabel.has(i));
    if (shared.length < IN_COMMON_MIN) continue;
    count++;
    for (const i of shared) tally.set(i, (tally.get(i) ?? 0) + 1);
  }
  const interests = Array.from(tally.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 2)
    .map(([k]) => myLabel.get(k)!);
  return { count, interests };
}

// One batched pass: pulls every 'going' attendee for the given events, every
// profile those attendees need, and the viewer's blocked-pairs set, then
// builds the resonance block for each event in memory. Called once per
// request (list or detail), never per-event.
export async function buildResonanceBlocks(
  eventIds: number[],
  viewerId: string,
): Promise<Map<number, ResonanceBlock>> {
  const blocks = new Map<number, ResonanceBlock>();
  if (eventIds.length === 0) return blocks;

  const attendeeRows = await db
    .select({ eventId: eventAttendees.eventId, userId: eventAttendees.userId })
    .from(eventAttendees)
    .where(and(inArray(eventAttendees.eventId, eventIds), eq(eventAttendees.status, "going")));

  for (const id of eventIds) blocks.set(id, { goingCount: 0, highReadCount: 0, notableAttendees: [], inCommon: { count: 0, interests: [] } });
  if (attendeeRows.length === 0) return blocks;

  const attendeeUserIds = Array.from(new Set(attendeeRows.map((r) => r.userId)));

  const [profileRows, blockedByViewer, blockedOfViewer, interestsByUser] = await Promise.all([
    db.select({
      userId: profiles.userId,
      displayName: profiles.displayName,
      coverPhotoUrl: profiles.coverPhotoUrl,
      isPublic: profiles.isPublic,
    }).from(profiles).where(inArray(profiles.userId, attendeeUserIds)),
    db.select({ blockedId: blockedUsers.blockedId }).from(blockedUsers).where(eq(blockedUsers.blockerId, viewerId)),
    db.select({ blockerId: blockedUsers.blockerId }).from(blockedUsers).where(eq(blockedUsers.blockedId, viewerId)),
    storage.getInterestsForUsers([viewerId, ...attendeeUserIds]),
  ]);
  const myInterests = interestsByUser.get(viewerId) ?? [];

  const hiddenIds = new Set<string>([
    ...blockedByViewer.map((r) => r.blockedId),
    ...blockedOfViewer.map((r) => r.blockerId),
  ]);

  const profileById = new Map(profileRows.map((p) => [p.userId, p]));

  const byEvent = new Map<number, string[]>();
  for (const row of attendeeRows) {
    if (!byEvent.has(row.eventId)) byEvent.set(row.eventId, []);
    byEvent.get(row.eventId)!.push(row.userId);
  }

  byEvent.forEach((userIds, eventId) => {
    const visible = userIds
      .filter((uid) => uid !== viewerId && !hiddenIds.has(uid))
      .map((uid) => profileById.get(uid))
      .filter((p): p is NonNullable<typeof p> => !!p && p.isPublic === true);

    const withPhotoFirst = visible
      .map((p, i) => ({ p, i }))
      .sort((a, b) => Number(!!b.p.coverPhotoUrl) - Number(!!a.p.coverPhotoUrl) || a.i - b.i)
      .map((x) => x.p);

    blocks.set(eventId, {
      goingCount: userIds.length,
      highReadCount: 0,
      inCommon: myInterests.length >= IN_COMMON_MIN
        ? interestsInCommon(myInterests, visible.map((p) => interestsByUser.get(p.userId) ?? []))
        : { count: 0, interests: [] },
      notableAttendees: withPhotoFirst.slice(0, 5).map((p) => ({
        id: p.userId,
        name: p.displayName || "Someone",
        avatarUrl: p.coverPhotoUrl,
      })),
    });
  });

  return blocks;
}

export async function listEvents(
  viewerId: string,
  filters: { groupId?: number; city?: string; from?: Date; to?: Date } = {},
): Promise<Array<Event & { resonance: ResonanceBlock; myStatus: AttendeeStatus | null }>> {
  const conditions = [eq(events.status, "published"), eq(profiles.moderationStatus, "active")];
  if (filters.groupId != null) conditions.push(eq(events.groupId, filters.groupId));
  if (filters.city) conditions.push(eq(events.city, filters.city));
  if (filters.from) conditions.push(gte(events.startsAt, filters.from));
  if (filters.to) conditions.push(lte(events.startsAt, filters.to));

  // A host suspended/banned after their event auto-published must not stay
  // reachable through it — same reasoning as getEventsFeed/searchEvents.
  const rows = await db
    .select({ event: events })
    .from(events)
    .innerJoin(profiles, eq(profiles.userId, events.hostUserId))
    .where(and(...conditions))
    .orderBy(asc(events.startsAt))
    .then((r) => r.map((row) => row.event));
  const eventIds = rows.map((r) => r.id);

  const [blocks, myRows] = await Promise.all([
    buildResonanceBlocks(eventIds, viewerId),
    eventIds.length
      ? db.select({ eventId: eventAttendees.eventId, status: eventAttendees.status })
          .from(eventAttendees)
          .where(and(inArray(eventAttendees.eventId, eventIds), eq(eventAttendees.userId, viewerId)))
      : Promise.resolve([]),
  ]);
  const myStatusByEvent = new Map(myRows.map((r) => [r.eventId, r.status as AttendeeStatus]));
  // The same visibility as the feed and search: public for everyone, a
  // room's events for its members, invite-only for the host and the people
  // already on it. Without this, anyone could list invite-only events.
  const needsGroupCheck = rows.some((e) => e.visibility === "group");
  const myGroupIds = needsGroupCheck
    ? new Set(
        (await db.select({ groupId: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, viewerId))).map(
          (r) => r.groupId,
        ),
      )
    : new Set<number>();
  const visible = rows.filter((e) => {
    if (e.hostUserId === viewerId || myStatusByEvent.has(e.id)) return true;
    if (e.visibility === "invite") return false;
    if (e.visibility === "group") return e.groupId != null && myGroupIds.has(e.groupId);
    return true;
  });
  const leadNames = await leadNamesFor(visible.map((r) => r.leadUserId));

  return visible.map((event) => {
    const resonance = blocks.get(event.id) || { goingCount: 0, highReadCount: 0, notableAttendees: [], inCommon: { count: 0, interests: [] } };
    const myStatus = myStatusByEvent.get(event.id) ?? null;
    return {
      ...serializeEvent(event, { isHost: event.hostUserId === viewerId, myStatus, goingCount: resonance.goingCount }),
      resonance,
      myStatus,
      leadName: event.leadUserId ? leadNames.get(event.leadUserId) ?? null : null,
    };
  });
}

// "My seats" (docs/destira-upgrade-prompt.md §5.7): every upcoming event the
// member holds a seat at (or is waitlisted / has asked for), soonest first,
// each with a real seat number: the order seats were saved in among
// everyone going.
export async function listMySeats(viewerId: string) {
  const since = new Date(Date.now() - 6 * 60 * 60 * 1000);
  const mine = await db
    .select({ event: events, status: eventAttendees.status, savedAt: eventAttendees.createdAt })
    .from(eventAttendees)
    .innerJoin(events, eq(events.id, eventAttendees.eventId))
    .where(and(
      eq(eventAttendees.userId, viewerId),
      inArray(eventAttendees.status, ["going", "waitlisted", "requested"]),
      inArray(events.status, ["published", "cancelled"]),
      gte(events.startsAt, since),
    ))
    .orderBy(asc(events.startsAt));
  if (mine.length === 0) return [];
  const eventIds = mine.map((m) => m.event.id);
  const [blocks, going] = await Promise.all([
    buildResonanceBlocks(eventIds, viewerId),
    db.select({ eventId: eventAttendees.eventId, userId: eventAttendees.userId, createdAt: eventAttendees.createdAt, id: eventAttendees.id })
      .from(eventAttendees)
      .where(and(inArray(eventAttendees.eventId, eventIds), eq(eventAttendees.status, "going"))),
  ]);
  const leadNames = await leadNamesFor(mine.map((m) => m.event.leadUserId));
  return mine.map(({ event, status }) => {
    const resonance = blocks.get(event.id) || { goingCount: 0, highReadCount: 0, notableAttendees: [], inCommon: { count: 0, interests: [] } };
    const myStatus = status as AttendeeStatus;
    let seatNumber: number | null = null;
    if (myStatus === "going") {
      const order = going
        .filter((g) => g.eventId === event.id)
        .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) || a.id - b.id);
      const idx = order.findIndex((g) => g.userId === viewerId);
      seatNumber = idx >= 0 ? idx + 1 : null;
    }
    return {
      ...serializeEvent(event, { isHost: event.hostUserId === viewerId, myStatus, goingCount: resonance.goingCount }),
      resonance,
      myStatus,
      seatNumber,
      leadName: event.leadUserId ? leadNames.get(event.leadUserId) ?? null : null,
    };
  });
}

export async function getEventDetail(eventId: number, viewerId: string) {
  const event = await getVisibleEvent(eventId, viewerId);

  const [blocks, [myRow], [flagRow]] = await Promise.all([
    buildResonanceBlocks([eventId], viewerId),
    db.select({ status: eventAttendees.status })
      .from(eventAttendees)
      .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.userId, viewerId))),
    db.select({ id: twinAlertLog.id })
      .from(twinAlertLog)
      .where(and(eq(twinAlertLog.eventId, eventId), eq(twinAlertLog.userId, viewerId))),
  ]);

  const resonance = blocks.get(eventId) || { goingCount: 0, highReadCount: 0, notableAttendees: [], inCommon: { count: 0, interests: [] } };
  const myStatus = (myRow?.status as AttendeeStatus | undefined) ?? null;
  const photos = await listEventPhotos(eventId);
  const coHostIds = event.coHostIds ?? [];
  const leadNames = await leadNamesFor([event.leadUserId, ...coHostIds]);
  return {
    ...serializeEvent(event, { isHost: event.hostUserId === viewerId, myStatus, goingCount: resonance.goingCount }),
    resonance,
    myStatus,
    leadName: event.leadUserId ? leadNames.get(event.leadUserId) ?? null : null,
    iAmLead: event.leadUserId === viewerId,
    coHosts: coHostIds.map((id) => ({ userId: id, name: leadNames.get(id) ?? "A member" })),
    iAmCoHost: isCoHost(event, viewerId),
    twinFlagged: !!flagRow,
    photos,
  };
}

async function suburbCentroidFor(suburb: string, city: string): Promise<{ lat: string; lng: string } | null> {
  const [row] = await db
    .select({ lat: suburbCentroids.lat, lng: suburbCentroids.lng })
    .from(suburbCentroids)
    .where(eq(suburbCentroids.suburb, suburb));
  return row ?? null;
}

export async function createHostedEvent(hostUserId: string, data: HostEventInput): Promise<Event> {
  if (data.groupId != null) {
    const [membership] = await db.select().from(groupMembers).where(
      and(eq(groupMembers.groupId, data.groupId), eq(groupMembers.userId, hostUserId))
    );
    if (!membership) throw new NotGroupMemberError();
  }

  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const recent = await db
    .select({ status: events.status })
    .from(events)
    .where(and(eq(events.createdByUserId, hostUserId), gte(events.createdAt, weekAgo)));
  const liveOrPending = recent.filter((r) => r.status === "published" || r.status === "pending_review");
  const limit = await hostWeeklyLimit(hostUserId);
  if (limit != null && liveOrPending.length >= limit) throw new HostRateLimitError(limit);

  const takesDeposit = data.costModel !== "ticket" && data.depositCents != null;
  if (data.costModel === "ticket" || takesDeposit) {
    const [p] = await db.select({ v: profiles.isVerified }).from(profiles).where(eq(profiles.userId, hostUserId));
    if (!p?.v) throw new TicketHostNotVerifiedError(takesDeposit);
  }

  // v3: resolve place, compute the tier (never trust the client), and pull
  // venue name / address / suburb from a matched place.
  let placeVerified = false;
  let venueName = data.venueName || null;
  let suburb = data.suburb;
  let city = data.city;
  let addressLine = (data.addressLine || "").trim() || null;
  if (data.placeId != null) {
    const [place] = await db.select().from(places).where(eq(places.id, data.placeId));
    if (place) {
      placeVerified = place.verifiedAt != null;
      venueName = venueName || place.name;
      suburb = place.suburb;
      city = place.city;
      addressLine = place.addressLine;
    }
  }
  const locationTier = computeLocationTier({ placeVerified, isPrivateAddress: data.isPrivateAddress });
  const minAttendees = locationTier === "private_residence" ? PRIVATE_RESIDENCE_MIN_ATTENDEES : null;
  // Every event auto-publishes immediately except a private home — that one
  // case is a physical-safety check (host video/ID verification before
  // sending anyone to a stranger's address), not a content-quality gate, so
  // it's the one review this app still holds pre-publish. Everything else
  // relies on the report + admin-takedown path instead of a review queue.
  const status = locationTier === "private_residence" ? "pending_review" : "published";

  const centroid = await suburbCentroidFor(suburb, city);

  const [event] = await db
    .insert(events)
    .values({
      hostUserId,
      createdByUserId: hostUserId,
      status,
      title: data.title,
      description: data.description || null,
      kind: data.kind,
      vibes: data.vibes,
      placeType: data.placeType,
      venueName,
      suburb,
      city,
      lat: centroid?.lat ?? null,
      lng: centroid?.lng ?? null,
      startsAt: data.startsAt,
      endsAt: data.endsAt ?? null,
      seatModel: data.seatModel,
      seatCount: data.seatModel === "open" ? null : data.seatCount ?? null,
      isSober: data.isSober,
      accessibility: data.accessibility,
      visibility: data.visibility,
      groupId: data.groupId ?? null,
      placeId: data.placeId ?? null,
      addressLine,
      locationTier,
      minAttendees,
      costModel: data.costModel,
      contributionAmount: data.contributionAmount != null ? String(data.contributionAmount) : null,
      contributionCurrency: "USD",
      contributionNote: data.contributionNote || null,
      ticketCents: data.costModel === "ticket" ? data.ticketCents ?? null : null,
      depositCents: takesDeposit ? data.depositCents! : null,
      payoutNumber: data.costModel === "ticket" || takesDeposit ? normalizePayoutNumber(data.payoutNumber) : null,
      contactPhone: data.contactPhone || null,
      contactWhatsapp: data.contactWhatsapp || null,
      genderPolicy: data.genderPolicy,
      menSlots: data.genderPolicy === "quota" ? data.menSlots ?? null : null,
      womenSlots: data.genderPolicy === "quota" ? data.womenSlots ?? null : null,
    })
    .returning();
  return event;
}

// Host edits. Only the fields in HOST_EDITABLE_FIELDS (shared/event-access.ts)
// can change: anything that decides who gets in, where people are sent, what
// is charged or which chat people join is fixed at creation. A new start time
// tells everyone on the list.
export async function updateEvent(eventId: number, hostUserId: string, data: Record<string, unknown>): Promise<Event> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw new EventNotFoundError();
  if (!runsEvent(event, hostUserId)) throw new NotEventHostError();
  if (event.status === "cancelled") throw new EventEditError("This event was called off, so it can't be changed.");
  const patch = pickHostEdit(data) as Partial<Pick<Event, "title" | "description" | "startsAt" | "endsAt" | "seatCount">>;

  if (patch.startsAt !== undefined) {
    const at = new Date(patch.startsAt as Date);
    if (Number.isNaN(at.getTime()) || at.getTime() <= Date.now()) throw new EventEditError("Pick a start time in the future.");
    patch.startsAt = at;
  }
  const startsAt = patch.startsAt ?? event.startsAt;
  if (patch.endsAt != null) {
    const end = new Date(patch.endsAt as Date);
    if (Number.isNaN(end.getTime()) || end.getTime() <= startsAt.getTime()) throw new EventEditError("The end has to be after the start.");
    patch.endsAt = end;
  }
  if (patch.seatCount !== undefined) {
    if (event.seatModel === "open") throw new EventEditError("This event has open seating, so there's no seat count to change.");
    const n = Number(patch.seatCount);
    const [{ c }] = await db.select({ c: count() }).from(eventAttendees)
      .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.status, "going")));
    if (!Number.isInteger(n) || n < 1 || n > 500) throw new EventEditError("Seats must be between 1 and 500.");
    if (n < Number(c)) throw new EventEditError(`${c} people already have seats, so it can't go below ${c}.`);
    patch.seatCount = n;
  }
  if (Object.keys(patch).length === 0) return event;

  const [updated] = await db.update(events).set(patch).where(eq(events.id, eventId)).returning();

  // More seats on a capped event: let the waitlist in, oldest first.
  if (patch.seatCount !== undefined && (event.seatCount ?? 0) < (patch.seatCount as number) && event.seatModel === "capped") {
    promoteFromWaitlist(eventId).catch((e) => console.error("[events] waitlist promotion failed:", e));
  }
  if (patch.startsAt !== undefined && patch.startsAt.getTime() !== event.startsAt.getTime()) {
    notifyTimeChange(updated).catch((e) => console.error("[events] time-change notice failed:", e));
  }
  return updated;
}

const harareWhen = (d: Date) => d.toLocaleString("en-GB", {
  weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Harare",
});

async function notifyTimeChange(e: Event): Promise<void> {
  const { notify } = await import("./push");
  const people = await db.select({ userId: eventAttendees.userId }).from(eventAttendees)
    .where(and(eq(eventAttendees.eventId, e.id), inArray(eventAttendees.status, ["going", "waitlisted", "requested"])));
  for (const { userId } of people) {
    await notify(userId, "events", {
      type: "event_moved",
      title: `"${e.title}" has a new time`,
      body: `It now starts ${harareWhen(e.startsAt)}. Your seat is still saved.`,
      url: `/events/${e.id}`,
      tag: `event-moved-${e.id}`,
    }, { dedupeKey: `event-moved-${e.id}-${e.startsAt.getTime()}-${userId}` }).catch(() => {});
  }
}

/** Tells someone they now have a seat, and adds them to the event chat. */
async function welcomeToSeat(eventId: number, userId: string, how: "waitlist" | "approved"): Promise<void> {
  const [e] = await db.select().from(events).where(eq(events.id, eventId));
  if (!e) return;
  if (e.chatGroupId != null && !(await storage.getGroupMember(e.chatGroupId, userId))) {
    const profile = await storage.getProfile(userId);
    await storage.joinGroup(e.chatGroupId, userId, profile?.groupNickname || profile?.displayName || "Guest");
  }
  const { notify } = await import("./push");
  await notify(userId, "events", {
    type: "event_seat",
    title: how === "waitlist" ? `A seat opened up: ${e.title}` : `You're in: ${e.title}`,
    body: how === "waitlist"
      ? `You were next on the waitlist, so the seat is yours. It starts ${harareWhen(e.startsAt)}.`
      : `The host said yes. It starts ${harareWhen(e.startsAt)}.`,
    url: `/events/${eventId}`,
    tag: `event-seat-${eventId}`,
  }, { dedupeKey: `event-seat-${eventId}-${userId}` });
  notifyLikersGoing(eventId, userId).catch(() => {});
}

/**
 * Fills free seats on a capped event from its waitlist, oldest first. With a
 * gender quota, each person only takes a seat from their own bucket.
 */
export async function promoteFromWaitlist(eventId: number): Promise<string[]> {
  const promoted = await db.transaction(async (tx) => {
    const [e] = await tx.select().from(events).where(eq(events.id, eventId)).for("update");
    if (!e || e.status !== "published" || e.seatModel !== "capped" || joinRefusal(e)) return [] as string[];
    const going = await tx.select({ userId: eventAttendees.userId, gender: profiles.gender }).from(eventAttendees)
      .leftJoin(profiles, eq(profiles.userId, eventAttendees.userId))
      .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.status, "going")));
    const waiting = await tx.select({ id: eventAttendees.id, userId: eventAttendees.userId, gender: profiles.gender }).from(eventAttendees)
      .leftJoin(profiles, eq(profiles.userId, eventAttendees.userId))
      .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.status, "waitlisted")))
      .orderBy(asc(eventAttendees.createdAt), asc(eventAttendees.id));
    let free = e.seatCount == null ? waiting.length : Math.max(0, e.seatCount - going.length);
    const quota = e.genderPolicy === "quota";
    const inBucket = (g: string | null) => going.filter((x) => x.gender === g).length;
    const out: string[] = [];
    for (const w of waiting) {
      if (free <= 0) break;
      if (quota && (w.gender === "man" || w.gender === "woman")) {
        const slots = w.gender === "man" ? e.menSlots : e.womenSlots;
        if (slots != null && inBucket(w.gender) >= slots) continue;
      }
      await tx.update(eventAttendees).set({ status: "going", decidedAt: new Date() }).where(eq(eventAttendees.id, w.id));
      going.push({ userId: w.userId, gender: w.gender });
      out.push(w.userId);
      free--;
    }
    return out;
  });
  for (const userId of promoted) await welcomeToSeat(eventId, userId, "waitlist").catch(() => {});
  return promoted;
}

/** Curated events: the host's list of people asking for a seat, oldest first. */
export async function listSeatRequests(eventId: number, hostUserId: string) {
  const [e] = await db.select().from(events).where(eq(events.id, eventId));
  if (!e) throw new EventNotFoundError();
  if (!runsEvent(e, hostUserId)) throw new NotEventHostError();
  const rows = await db.select({
    userId: eventAttendees.userId, createdAt: eventAttendees.createdAt,
    displayName: profiles.displayName, coverPhotoUrl: profiles.coverPhotoUrl, gender: profiles.gender,
  }).from(eventAttendees)
    .leftJoin(profiles, eq(profiles.userId, eventAttendees.userId))
    .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.status, "requested")))
    .orderBy(asc(eventAttendees.createdAt));
  const [{ c }] = await db.select({ c: count() }).from(eventAttendees)
    .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.status, "going")));
  return { seatCount: e.seatCount, goingCount: Number(c), requests: rows };
}

export async function decideSeatRequest(
  eventId: number, hostUserId: string, userId: string, decision: "approve" | "decline",
): Promise<{ status: AttendeeStatus }> {
  const status = await db.transaction(async (tx) => {
    const [e] = await tx.select().from(events).where(eq(events.id, eventId)).for("update");
    if (!e) throw new EventNotFoundError();
    if (!runsEvent(e, hostUserId)) throw new NotEventHostError();
    const [row] = await tx.select().from(eventAttendees)
      .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.userId, userId)));
    if (!row || row.status !== "requested") throw new EventEditError("That request isn't waiting any more.");
    if (decision === "decline") {
      await tx.update(eventAttendees).set({ status: "declined", decidedAt: new Date() }).where(eq(eventAttendees.id, row.id));
      return "declined" as AttendeeStatus;
    }
    const refusal = joinRefusal(e);
    if (refusal) throw new EventClosedError(refusal);
    if (e.seatCount != null) {
      const [{ c }] = await tx.select({ c: count() }).from(eventAttendees)
        .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.status, "going")));
      if (Number(c) >= e.seatCount) throw new EventEditError("Every seat is taken. Add seats first, or decline.");
    }
    await tx.update(eventAttendees).set({ status: "going", decidedAt: new Date() }).where(eq(eventAttendees.id, row.id));
    return "going" as AttendeeStatus;
  });
  if (status === "going") await welcomeToSeat(eventId, userId, "approved").catch(() => {});
  return { status };
}

async function cancelEventInternal(eventId: number, reason: string): Promise<Event> {
  const [updated] = await db
    .update(events)
    .set({ status: "cancelled", cancelReason: reason, cancelledAt: new Date() })
    .where(eq(events.id, eventId))
    .returning();
  // Paid tickets come back in full (server/event-tickets.ts).
  sweepEventTickets(eventId).catch((e) => console.error("[tickets] refund on cancel failed:", e));
  // Show-up deposits come back as credit (server/event-deposits.ts).
  sweepDeposits(eventId).catch((e) => console.error("[deposits] return on cancel failed:", e));

  const affected = await db
    .select({ userId: eventAttendees.userId })
    .from(eventAttendees)
    .where(
      and(
        eq(eventAttendees.eventId, eventId),
        inArray(eventAttendees.status, ["going", "waitlisted", "requested"]),
      ),
    );
  if (affected.length > 0) {
    await db.insert(twinNotifications).values(
      affected.map((a) => ({
        userId: a.userId,
        type: "event_cancelled",
        title: `"${updated.title}" was called off`,
        body: reason,
        url: `/events/${eventId}`,
      })),
    );
  }
  return updated;
}

export async function cancelHostedEvent(
  eventId: number,
  hostUserId: string,
  reason: string,
): Promise<Event> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw new EventNotFoundError();
  if (event.hostUserId !== hostUserId) throw new NotEventHostError();
  if (event.status === "cancelled") return event;
  return cancelEventInternal(eventId, reason);
}

// Admin-console counterparts to the moderator-only approveEvent above — these
// skip the EVENT_MODERATOR_IDS check because the admin route itself is
// already gated by requireAdmin(), a completely separate auth domain from
// regular user accounts.
// The reviewer watches the host's video on the same screen before approving,
// so approving the event approves the video too. Without that, a private
// home's address could never be released to the people going.
export async function adminApproveEvent(eventId: number): Promise<Event> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw new EventNotFoundError();
  if (event.status !== "pending_review") return event;
  const videoWaiting = !!event.hostVideoUrl && event.hostVideoStatus !== "approved";
  const [updated] = await db
    .update(events)
    .set(videoWaiting ? { status: "published", hostVideoStatus: "approved", hostVideoRejectReason: null } : { status: "published" })
    .where(eq(events.id, eventId))
    .returning();
  return updated;
}

export async function adminRejectEvent(eventId: number, reason: string): Promise<Event> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw new EventNotFoundError();
  if (event.status === "cancelled") return event;
  return cancelEventInternal(eventId, reason);
}

export type PendingReviewEvent = Event & {
  hostName: string | null;
  hostEmail: string | null;
  hostModerationStatus: string | null;
  photos: EventPhoto[];
  startsAtPassed: boolean;
};

// Everything currently held for review — after the auto-publish change this
// is exclusively private-residence events waiting on their host-verification
// video/ID check, but the query itself doesn't assume that (any future
// reason an event lands in pending_review shows up here too). Returns
// everything a reviewer needs to make the call without leaving this screen:
// the host's email and moderation standing (a suspended/banned host's event
// should never quietly get approved), every photo, and whether the event's
// date has already slipped past while it sat waiting — approving that one
// can't make it visible (see getEventsFeed's future-only filter).
export async function listPendingReviewEvents(): Promise<PendingReviewEvent[]> {
  const rows = await db
    .select({
      event: events,
      hostName: profiles.displayName,
      hostEmail: users.email,
      hostModerationStatus: profiles.moderationStatus,
    })
    .from(events)
    .leftJoin(profiles, eq(profiles.userId, events.hostUserId))
    .leftJoin(users, eq(users.id, events.hostUserId))
    .where(eq(events.status, "pending_review"))
    .orderBy(asc(events.createdAt));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.event.id);
  const photoRows = await db.select().from(eventPhotos).where(inArray(eventPhotos.eventId, ids)).orderBy(asc(eventPhotos.sortOrder));
  const photosByEvent = new Map<number, EventPhoto[]>();
  for (const p of photoRows) {
    const list = photosByEvent.get(p.eventId) ?? [];
    list.push(p);
    photosByEvent.set(p.eventId, list);
  }
  const now = Date.now();
  return rows.map((r) => ({
    ...r.event,
    hostName: r.hostName,
    hostEmail: r.hostEmail,
    hostModerationStatus: r.hostModerationStatus,
    photos: photosByEvent.get(r.event.id) ?? [],
    startsAtPassed: r.event.startsAt ? new Date(r.event.startsAt).getTime() < now : false,
  }));
}

export type HostedEventRow = SerializedEvent & {
  goingCount: number;
};

// Everything the current user hosts or created, any status, soonest first.
export async function listHostedByUser(userId: string): Promise<HostedEventRow[]> {
  const rows = await db
    .select()
    .from(events)
    .where(or(eq(events.createdByUserId, userId), eq(events.hostUserId, userId)))
    .orderBy(desc(events.startsAt));
  const ids = rows.map((r) => r.id);
  const counts = ids.length
    ? await db
        .select({ eventId: eventAttendees.eventId, c: count() })
        .from(eventAttendees)
        .where(and(inArray(eventAttendees.eventId, ids), eq(eventAttendees.status, "going")))
        .groupBy(eventAttendees.eventId)
    : [];
  const countById = new Map(counts.map((r) => [r.eventId, Number(r.c)]));
  return rows.map((r) => {
    const goingCount = countById.get(r.id) ?? 0;
    return {
      ...serializeEvent(r, { isHost: true, myStatus: null, goingCount }),
      goingCount,
    };
  });
}

function seatStatusFor(seatModel: string, goingCount: number, seatCount: number | null): AttendeeStatus {
  if (seatModel === "curated") return "requested";
  if (seatModel === "capped" && seatCount != null && goingCount >= seatCount) return "waitlisted";
  return "going";
}

export async function attendEvent(
  eventId: number,
  userId: string,
): Promise<{ status: AttendeeStatus; waitlistPosition?: number }> {
  const crown = await isCrown(userId);
  // Read before the transaction (it reads with db, not the tx).
  const firstPick = crown || (await getEffectiveTier(userId)) === "ember";
  const result = await db.transaction(async (tx) => {
    const [event] = await tx.select().from(events).where(eq(events.id, eventId)).for("update");
    if (!event) throw new EventNotFoundError();

    const [existing] = await tx.select().from(eventAttendees).where(
      and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.userId, userId))
    );

    // Idempotent: an active row already reflects a decision — return it as-is
    // rather than re-running allocation (double-tap / retry safety).
    if (existing && ["going", "waitlisted", "requested"].includes(existing.status)) {
      const status = existing.status as AttendeeStatus;
      if (status !== "waitlisted") return { status, chatGroupId: event.chatGroupId };
      const position = await waitlistPosition(tx, eventId, existing.id);
      return { status, waitlistPosition: position, chatGroupId: event.chatGroupId };
    }

    // Only a published, visible event that hasn't ended takes new seats.
    await assertCanSeeEvent(event, userId, tx as unknown as typeof db);
    const refusal = joinRefusal(event);
    if (refusal) throw new EventClosedError(refusal);

    // A ticketed event's seat comes with a paid ticket; a ticket holder who
    // gave up their seat can take one back while there's room.
    if (event.costModel === "ticket" && !runsEvent(event, userId) && !(await heldTicket(tx, eventId, userId))) {
      throw new TicketRequiredError();
    }
    if (event.depositCents != null && event.costModel !== "ticket" && !runsEvent(event, userId) && !(await heldDeposit(tx, eventId, userId))) {
      throw new DepositRequiredError(event.depositCents);
    }
    const pickUntil = firstPickUntil(event);
    if (pickUntil && Date.now() < pickUntil.getTime() && !runsEvent(event, userId) && !firstPick) {
      throw new FirstPickError(pickUntil);
    }

    let requesterGender: string | null | undefined;
    if (event.genderPolicy !== "mixed") {
      const [profile] = await tx.select({ gender: profiles.gender }).from(profiles).where(eq(profiles.userId, userId));
      requesterGender = profile?.gender ?? null;
      if (event.genderPolicy === "men_only" && requesterGender !== "man") {
        throw new GenderPolicyError("This event is for men only.");
      }
      if (event.genderPolicy === "women_only" && requesterGender !== "woman") {
        throw new GenderPolicyError("This event is for women only.");
      }
    }

    const [{ count: goingCount }] = await tx
      .select({ count: count() })
      .from(eventAttendees)
      .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.status, "going")));

    // Non-binary/self-describe/unset attendees are never quota-limited — the
    // quota only splits capacity between the two binary buckets.
    let status: AttendeeStatus;
    if (event.genderPolicy === "quota" && (requesterGender === "man" || requesterGender === "woman")) {
      const slot = requesterGender === "man" ? event.menSlots : event.womenSlots;
      const [{ count: sameGenderGoing }] = await tx
        .select({ count: count() })
        .from(eventAttendees)
        .innerJoin(profiles, eq(profiles.userId, eventAttendees.userId))
        .where(and(
          eq(eventAttendees.eventId, eventId),
          eq(eventAttendees.status, "going"),
          eq(profiles.gender, requesterGender),
        ));
      status = seatStatusFor(event.seatModel, Number(sameGenderGoing), slot);
    } else {
      status = seatStatusFor(event.seatModel, Number(goingCount), event.seatCount);
    }
    // Crown Table (shared/crown-table.ts): a reserved seat at every official
    // event, so a Crown member is never waitlisted or left waiting on one.
    if (event.isOfficial && status !== "going" && crown) status = "going";
    const decidedAt = status === "requested" ? null : new Date();

    let row: EventAttendee;
    if (existing) {
      [row] = await tx.update(eventAttendees)
        .set({ status, decidedAt })
        .where(eq(eventAttendees.id, existing.id))
        .returning();
    } else {
      [row] = await tx.insert(eventAttendees)
        .values({ eventId, userId, status, decidedAt })
        .returning();
    }

    if (status !== "waitlisted") return { status, chatGroupId: event.chatGroupId };
    return { status, waitlistPosition: await waitlistPosition(tx, eventId, row.id), chatGroupId: event.chatGroupId };
  });

  // Best-effort: a late RSVP still lands in an already-created event chat.
  // Not part of the RSVP transaction — a failure here shouldn't undo the
  // seat decision, which has already been committed.
  if (result.status === "going" && result.chatGroupId != null) {
    const alreadyMember = await storage.getGroupMember(result.chatGroupId, userId);
    if (!alreadyMember) {
      const profile = await storage.getProfile(userId);
      const nickname = profile?.groupNickname || profile?.displayName || "Guest";
      await storage.joinGroup(result.chatGroupId, userId, nickname);
    }
  }

  // Anyone already going who liked this member hears about it (Part I).
  if (result.status === "going") notifyLikersGoing(eventId, userId).catch(() => {});

  return { status: result.status, waitlistPosition: result.waitlistPosition };
}

export async function cancelEventAttendance(
  eventId: number,
  userId: string,
): Promise<{ status: AttendeeStatus; promotedUserId?: string }> {
  const out = await db.transaction(async (tx) => {
    const [event] = await tx.select().from(events).where(eq(events.id, eventId)).for("update");
    if (!event) throw new EventNotFoundError();

    const [existing] = await tx.select().from(eventAttendees).where(
      and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.userId, userId))
    );
    if (!existing || existing.status === "cancelled" || existing.status === "declined") return null;

    const wasGoing = existing.status === "going";
    await tx.update(eventAttendees)
      .set({ status: "cancelled", decidedAt: new Date() })
      .where(eq(eventAttendees.id, existing.id));
    return { event, wasGoing, freed: wasGoing && event.seatModel === "capped" };
  });
  // Someone who's not coming can't co-host.
  if (out && isCoHost(out.event, userId)) await removeCoHost(eventId, userId, userId).catch(() => {});
  // A show-up deposit: back if it's in time, the host's if it's late.
  if (out?.event.depositCents != null) {
    await settleOnCancel(out.event, userId, out.wasGoing).catch((e) => console.error("[deposits] settle on cancel failed:", e));
  }
  if (!out?.freed) return { status: "cancelled" };
  // The freed seat goes to the waitlist, who hear about it and join the chat.
  const promoted = await promoteFromWaitlist(eventId).catch(() => [] as string[]);
  return { status: "cancelled", promotedUserId: promoted[0] };
}

export async function getEventAttendeesList(eventId: number, requesterId: string) {
  const event = await getVisibleEvent(eventId, requesterId);
  const isHost = runsEvent(event, requesterId);

  const rows = await db.select({
    userId: eventAttendees.userId,
    status: eventAttendees.status,
    createdAt: eventAttendees.createdAt,
    displayName: profiles.displayName,
    coverPhotoUrl: profiles.coverPhotoUrl,
    isPublic: profiles.isPublic,
    subscriptionTier: profiles.subscriptionTier,
    gender: profiles.gender,
  })
    .from(eventAttendees)
    .leftJoin(profiles, eq(profiles.userId, eventAttendees.userId))
    .where(and(eq(eventAttendees.eventId, eventId), ne(eventAttendees.status, "cancelled")))
    .orderBy(asc(eventAttendees.createdAt));

  if (isHost) return rows;

  const [blockedByViewer, blockedOfViewer] = await Promise.all([
    db.select({ blockedId: blockedUsers.blockedId }).from(blockedUsers).where(eq(blockedUsers.blockerId, requesterId)),
    db.select({ blockerId: blockedUsers.blockerId }).from(blockedUsers).where(eq(blockedUsers.blockedId, requesterId)),
  ]);
  const hiddenIds = new Set([...blockedByViewer.map((r) => r.blockedId), ...blockedOfViewer.map((r) => r.blockerId)]);

  return rows.filter((r) => r.userId === requesterId || (r.isPublic === true && !hiddenIds.has(r.userId)));
}

async function waitlistPosition(tx: any, eventId: number, attendeeRowId: number): Promise<number> {
  const waitlisted = await tx.select({ id: eventAttendees.id })
    .from(eventAttendees)
    .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.status, "waitlisted")))
    .orderBy(asc(eventAttendees.createdAt));
  const idx = waitlisted.findIndex((r: { id: number }) => r.id === attendeeRowId);
  return idx === -1 ? waitlisted.length : idx + 1;
}

// ── v3: places, venue photos, host video, contact release ──────────────

export async function listPlaces(q?: string, limit = 12): Promise<Place[]> {
  if (q && q.trim()) {
    const like = `%${q.trim()}%`;
    return db
      .select()
      .from(places)
      .where(or(ilike(places.name, like), ilike(places.suburb, like), ilike(places.addressLine, like)))
      .orderBy(asc(places.name))
      .limit(limit);
  }
  return db.select().from(places).orderBy(asc(places.name)).limit(limit);
}

export async function listEventPhotos(eventId: number): Promise<EventPhoto[]> {
  return db
    .select()
    .from(eventPhotos)
    .where(eq(eventPhotos.eventId, eventId))
    .orderBy(asc(eventPhotos.sortOrder), asc(eventPhotos.id));
}

/** Production columns added after launch (deploys don't run drizzle push). */
export async function ensureEventColumns(): Promise<void> {
  await db.execute(sql`ALTER TABLE events ADD COLUMN IF NOT EXISTS co_host_ids jsonb NOT NULL DEFAULT '[]'::jsonb`);
}

/**
 * The host makes someone going a co-host (at most MAX_COHOSTS). They can
 * then edit the event, run the door and decide seat requests.
 */
export async function addCoHost(eventId: number, hostUserId: string, userId: string): Promise<string[]> {
  const ids = await db.transaction(async (tx) => {
    const [e] = await tx.select().from(events).where(eq(events.id, eventId)).for("update");
    if (!e) throw new EventNotFoundError();
    if (e.hostUserId !== hostUserId) throw new NotEventHostError();
    if (e.status === "cancelled") throw new EventEditError("This event was called off.");
    if (userId === hostUserId) throw new EventEditError("You're the host already.");
    const now = e.coHostIds ?? [];
    if (now.includes(userId)) return null;
    if (now.length >= MAX_COHOSTS) throw new EventEditError(`An event can have ${MAX_COHOSTS} co-hosts.`);
    const [att] = await tx.select({ status: eventAttendees.status }).from(eventAttendees)
      .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.userId, userId)));
    if (att?.status !== "going") throw new EventEditError("Pick someone who's going.");
    const next = [...now, userId];
    await tx.update(events).set({ coHostIds: next }).where(eq(events.id, eventId));
    return { next, title: e.title };
  });
  if (!ids) return (await db.select({ c: events.coHostIds }).from(events).where(eq(events.id, eventId)))[0]?.c ?? [];
  const { notify } = await import("./push");
  notify(userId, "events", {
    type: "event_cohost", title: `You're co-hosting "${ids.title}"`,
    body: "You can edit the event, check people in at the door and answer seat requests.", url: `/events/${eventId}`, tag: `cohost-${eventId}`,
  }).catch(() => {});
  return ids.next;
}

/** The host takes a co-host off, or a co-host steps down. */
export async function removeCoHost(eventId: number, actorId: string, userId: string): Promise<string[]> {
  const [e] = await db.select().from(events).where(eq(events.id, eventId));
  if (!e) throw new EventNotFoundError();
  if (e.hostUserId !== actorId && actorId !== userId) throw new NotEventHostError();
  const next = (e.coHostIds ?? []).filter((id) => id !== userId);
  await db.update(events).set({ coHostIds: next }).where(eq(events.id, eventId));
  return next;
}

async function requireHost(eventId: number, hostUserId: string): Promise<Event> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw new EventNotFoundError();
  if (event.hostUserId !== hostUserId) throw new NotEventHostError();
  return event;
}

// Idempotent: the first call creates the room (host + every current 'going'
// attendee), a later call just hands back the same group id. Marked
// isEventChat so it never shows up in the public Lounge tab/search — it's
// scoped to this one event, not browsable.
export async function ensureEventChatGroup(eventId: number, hostUserId: string): Promise<number> {
  const event = await requireHost(eventId, hostUserId);
  if (event.chatGroupId != null) return event.chatGroupId;

  const group = await storage.createGroupFull({
    name: `${event.title} — Event Chat`,
    description: `Private chat for attendees of "${event.title}"`,
    type: "event",
    ownerId: hostUserId,
    privacyMode: "invite-only",
    isEventChat: true,
  });

  const going = await db
    .select({ userId: eventAttendees.userId })
    .from(eventAttendees)
    .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.status, "going")));
  const memberIds = new Set([hostUserId, ...going.map((a) => a.userId)]);

  for (const userId of memberIds) {
    const profile = await storage.getProfile(userId);
    const nickname = profile?.groupNickname || profile?.displayName || "Guest";
    await storage.joinGroup(group.id, userId, nickname);
  }
  await storage.updateGroupMemberRole(group.id, hostUserId, "owner");

  await db.update(events).set({ chatGroupId: group.id }).where(eq(events.id, eventId));
  return group.id;
}

export async function addEventPhoto(
  eventId: number,
  hostUserId: string,
  photo: { url: string; width?: number | null; height?: number | null; caption?: string | null },
): Promise<EventPhoto> {
  await requireHost(eventId, hostUserId);
  const [{ c }] = await db.select({ c: count() }).from(eventPhotos).where(eq(eventPhotos.eventId, eventId));
  if (Number(c) >= 6) throw new PhotoLimitError();
  const [row] = await db
    .insert(eventPhotos)
    .values({
      eventId,
      url: photo.url,
      width: photo.width ?? null,
      height: photo.height ?? null,
      caption: photo.caption ? photo.caption.slice(0, 80) : null,
      sortOrder: Number(c),
    })
    .returning();
  // The first photo becomes the cover, so member events don't show a blank card.
  await db.update(events).set({ coverImageUrl: row.url })
    .where(and(eq(events.id, eventId), isNull(events.coverImageUrl)));
  return row;
}

/** Makes one of the event's own photos its cover. */
export async function setEventCover(eventId: number, photoId: number, hostUserId: string): Promise<Event> {
  await requireHost(eventId, hostUserId);
  const [photo] = await db.select().from(eventPhotos).where(and(eq(eventPhotos.id, photoId), eq(eventPhotos.eventId, eventId)));
  if (!photo) throw new EventNotFoundError();
  const [updated] = await db.update(events).set({ coverImageUrl: photo.url }).where(eq(events.id, eventId)).returning();
  return updated;
}

export async function deleteEventPhoto(eventId: number, photoId: number, hostUserId: string): Promise<EventPhoto | undefined> {
  await requireHost(eventId, hostUserId);
  const [deleted] = await db
    .delete(eventPhotos)
    .where(and(eq(eventPhotos.id, photoId), eq(eventPhotos.eventId, eventId)))
    .returning();
  // A deleted cover falls back to the next photo, or none.
  if (deleted) {
    const [e] = await db.select({ cover: events.coverImageUrl }).from(events).where(eq(events.id, eventId));
    if (e?.cover === deleted.url) {
      const [next] = await listEventPhotos(eventId);
      await db.update(events).set({ coverImageUrl: next?.url ?? null }).where(eq(events.id, eventId));
    }
  }
  return deleted;
}

export class NotGoingError extends Error {
  constructor() { super("You need to be going to this event to bring something to it"); }
}
export class ResourcePledgeLimitError extends Error {
  constructor() { super("That's plenty pledged already — 10 per person, per event."); }
}

export async function listEventResources(eventId: number): Promise<Array<{
  id: number; userId: string; description: string; createdAt: Date | null;
  displayName: string | null; coverPhotoUrl: string | null;
}>> {
  return db
    .select({
      id: eventResourcePledges.id,
      userId: eventResourcePledges.userId,
      description: eventResourcePledges.description,
      createdAt: eventResourcePledges.createdAt,
      displayName: profiles.displayName,
      coverPhotoUrl: profiles.coverPhotoUrl,
    })
    .from(eventResourcePledges)
    .leftJoin(profiles, eq(profiles.userId, eventResourcePledges.userId))
    .where(eq(eventResourcePledges.eventId, eventId))
    .orderBy(asc(eventResourcePledges.createdAt));
}

export async function addEventResource(eventId: number, userId: string, description: string): Promise<EventResourcePledge> {
  const [attendee] = await db.select().from(eventAttendees).where(
    and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.userId, userId)),
  );
  if (!attendee || attendee.status !== "going") throw new NotGoingError();
  const [{ c }] = await db.select({ c: count() }).from(eventResourcePledges).where(
    and(eq(eventResourcePledges.eventId, eventId), eq(eventResourcePledges.userId, userId)),
  );
  if (Number(c) >= 10) throw new ResourcePledgeLimitError();
  const [row] = await db
    .insert(eventResourcePledges)
    .values({ eventId, userId, description: description.trim().slice(0, 140) })
    .returning();
  return row;
}

export async function deleteEventResource(eventId: number, pledgeId: number, userId: string): Promise<EventResourcePledge | undefined> {
  const [deleted] = await db
    .delete(eventResourcePledges)
    .where(and(eq(eventResourcePledges.id, pledgeId), eq(eventResourcePledges.eventId, eventId), eq(eventResourcePledges.userId, userId)))
    .returning();
  return deleted;
}

// The host video is RECORDED IN-APP only — there is no file-upload path. The
// client posts the recorded blob + a captured poster frame; we store both and
// queue for review. No server transcode (no ffmpeg): the .webm is served as-is.
export async function setHostVideo(
  eventId: number,
  hostUserId: string,
  v: { url: string; posterUrl: string; durationSec: number },
): Promise<Event> {
  await requireHost(eventId, hostUserId);
  const [updated] = await db
    .update(events)
    .set({
      hostVideoUrl: v.url,
      hostVideoPosterUrl: v.posterUrl,
      hostVideoDurationSec: Math.round(v.durationSec),
      hostVideoStatus: "processing",
      hostVideoRejectReason: null,
    })
    .where(eq(events.id, eventId))
    .returning();
  return updated;
}

export async function reviewHostVideo(
  eventId: number,
  moderatorId: string,
  decision: "approve" | "reject",
  reason?: string,
): Promise<Event> {
  if (!isEventModerator(moderatorId)) throw new ModeratorOnlyError();
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw new EventNotFoundError();
  const approved = decision === "approve";
  const [updated] = await db
    .update(events)
    .set({
      hostVideoStatus: approved ? "approved" : "rejected",
      hostVideoRejectReason: approved ? null : reason || "It didn't meet the guidelines",
    })
    .where(eq(events.id, eventId))
    .returning();
  await db.insert(twinNotifications).values({
    userId: event.hostUserId,
    type: approved ? "host_video_approved" : "host_video_rejected",
    url: `/events/${event.id}`,
    title: approved
      ? `Your video for "${event.title}" is live`
      : `Your video for "${event.title}" wasn't approved`,
    body: approved
      ? "It now shows on the event page."
      : reason || "Record another one, or host with photos only.",
  });
  return updated;
}

// Released only to a 'going' attendee, and only within 24h before start (to 6h
// after). Every access is logged. The host always sees their own numbers.
export async function getEventContact(
  eventId: number,
  viewerId: string,
): Promise<{ phone: string | null; whatsapp: string | null }> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw new EventNotFoundError();
  if (event.hostUserId === viewerId) {
    return { phone: event.contactPhone, whatsapp: event.contactWhatsapp };
  }
  const [att] = await db
    .select({ status: eventAttendees.status })
    .from(eventAttendees)
    .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.userId, viewerId)));
  if (att?.status !== "going") throw new ContactNotReleasedError();
  const now = Date.now();
  const opensAt = event.startsAt.getTime() - 24 * 60 * 60 * 1000;
  const closesAt = event.startsAt.getTime() + 6 * 60 * 60 * 1000;
  if (now < opensAt || now > closesAt) throw new ContactNotReleasedError();
  await db.insert(eventContactViews).values({ eventId, viewerUserId: viewerId });
  return { phone: event.contactPhone, whatsapp: event.contactWhatsapp };
}

export async function listContactViews(
  eventId: number,
  hostUserId: string,
): Promise<Array<{ firstName: string; viewedAt: Date | null }>> {
  await requireHost(eventId, hostUserId);
  const rows = await db
    .select({ viewedAt: eventContactViews.viewedAt, name: profiles.displayName })
    .from(eventContactViews)
    .leftJoin(profiles, eq(profiles.userId, eventContactViews.viewerUserId))
    .where(eq(eventContactViews.eventId, eventId))
    .orderBy(desc(eventContactViews.viewedAt));
  return rows.map((r) => ({ firstName: (r.name || "Someone").split(" ")[0], viewedAt: r.viewedAt }));
}

// Real Harare + Bulawayo venues — a host matching one of these gets the
// frictionless (venue_verified) path. Upserted by name (see upsertPlace) so a
// radius/coordinate tweak here also reaches a database that already ran this
// seed once — not just fresh installs.
const REAL_PLACES: Array<{
  name: string; addressLine: string; suburb: string; city: string;
  lat: string; lng: string; verified: boolean;
}> = [
  { name: "Corner Table", addressLine: "5 Aberdeen Rd, Avondale", suburb: "Avondale", city: "Harare", lat: "-17.796900", lng: "31.038900", verified: true },
  { name: "The Reading Room", addressLine: "12 King George Rd, Avondale", suburb: "Avondale", city: "Harare", lat: "-17.798000", lng: "31.040000", verified: true },
  { name: "Bottega Cafe", addressLine: "Sam Levy's Village, Borrowdale", suburb: "Borrowdale", city: "Harare", lat: "-17.750000", lng: "31.083300", verified: true },
  { name: "Amanzi Restaurant", addressLine: "158 Enterprise Rd, Highlands", suburb: "Highlands", city: "Harare", lat: "-17.790000", lng: "31.090000", verified: true },
  { name: "The Coffee Studio", addressLine: "Doon Estate, Msasa", suburb: "Msasa", city: "Harare", lat: "-17.840000", lng: "31.120000", verified: true },
  { name: "Cafe Nush", addressLine: "Sam Levy's Village, Borrowdale", suburb: "Borrowdale", city: "Harare", lat: "-17.750500", lng: "31.083800", verified: true },
  { name: "Alliance Francaise", addressLine: "328 Herbert Chitepo Ave, Milton Park", suburb: "Milton Park", city: "Harare", lat: "-17.820000", lng: "31.030000", verified: true },
  { name: "Mannenberg Jazz Club", addressLine: "Fife Ave Shopping Centre", suburb: "Belgravia", city: "Harare", lat: "-17.810000", lng: "31.045000", verified: true },
  { name: "Harare Sports Club", addressLine: "Josiah Tongogara Ave", suburb: "Belgravia", city: "Harare", lat: "-17.808000", lng: "31.047000", verified: true },
  { name: "Book Cafe (Alliance)", addressLine: "Josiah Tongogara Ave", suburb: "Belgravia", city: "Harare", lat: "-17.809000", lng: "31.046000", verified: true },
  { name: "The Bulawayo Club", addressLine: "Cnr 8th Ave & Fort St", suburb: "CBD", city: "Bulawayo", lat: "-20.150000", lng: "28.583000", verified: true },
  { name: "Indaba Book Cafe", addressLine: "Cnr Joshua Nkomo & 12th Ave", suburb: "CBD", city: "Bulawayo", lat: "-20.152000", lng: "28.585000", verified: true },
  { name: "The Cornerstone", addressLine: "Hillside Rd, Hillside", suburb: "Hillside", city: "Bulawayo", lat: "-20.170000", lng: "28.610000", verified: true },
  { name: "Kelvin's Restaurant", addressLine: "Kumalo Shopping Centre", suburb: "Kumalo", city: "Bulawayo", lat: "-20.150000", lng: "28.600000", verified: true },
];

// Small real venues (cafes, clubs) — a slightly generous radius over the
// building footprint so "resolved" doesn't miss someone at the next table
// because their GPS fix drifted 100m, without being so wide it swallows the
// block next door.
const REAL_PLACE_RADIUS_M = 180;

// Insert a place the first time it's seen; on every later run, update its
// coordinates/radius/type/name to match the current seed data instead of
// leaving old rows stuck at whatever was seeded originally. Matched by name,
// since `places` has no unique constraint to upsert against in SQL.
async function upsertPlace(p: {
  name: string; addressLine: string; suburb: string; city: string;
  lat: string; lng: string; placeType?: string; radiusM: number; verified: boolean;
}): Promise<void> {
  const [existing] = await db.select({ id: places.id }).from(places).where(eq(places.name, p.name)).limit(1);
  const values = {
    addressLine: p.addressLine,
    suburb: p.suburb,
    city: p.city,
    lat: p.lat,
    lng: p.lng,
    placeType: p.placeType ?? "venue",
    radiusM: p.radiusM,
    verifiedAt: p.verified ? new Date() : null,
  };
  if (existing) {
    await db.update(places).set(values).where(eq(places.id, existing.id));
  } else {
    await db.insert(places).values({ name: p.name, ...values });
  }
}

export async function seedPlaces(): Promise<void> {
  for (const p of REAL_PLACES) {
    await upsertPlace({ ...p, radiusM: REAL_PLACE_RADIUS_M });
  }
}

// Proximity gazetteer: campuses, malls, office parks, transit ranks. Curated on
// purpose — "someone at UZ" is only uncanny if it's a real named place, not a
// reverse-geocoded road. Grows via user-declared "I'm at…" places.
//
// Radii here are deliberately generous relative to the footprint of each
// place type — the original 80–400m band meant a real user in Harare rarely
// actually landed inside one, so proximity alerts almost never fired even
// for people genuinely nearby. Widening trades a little precision (someone
// across the road from a mall may register as "at" it) for the feature
// actually doing its job. Upserted by name — see upsertPlace — so widening a
// radius here also reaches a database that already ran this seed.
const PROXIMITY_PLACES: Array<{
  name: string; addressLine: string; suburb: string; city: string;
  lat: string; lng: string; placeType: string; radiusM: number;
}> = [
  { name: "University of Zimbabwe", addressLine: "630 Churchill Ave, Mount Pleasant", suburb: "Mount Pleasant", city: "Harare", lat: "-17.784200", lng: "31.052900", placeType: "campus", radiusM: 600 },
  { name: "Harare Institute of Technology", addressLine: "Ganges Rd, Belvedere", suburb: "Belvedere", city: "Harare", lat: "-17.848000", lng: "31.010000", placeType: "campus", radiusM: 500 },
  { name: "Africa University", addressLine: "Old Mutare Rd", suburb: "Mutare", city: "Mutare", lat: "-18.878000", lng: "32.640000", placeType: "campus", radiusM: 600 },
  { name: "National University of Science & Technology", addressLine: "Cnr Gwanda Rd & Cecil Ave", suburb: "Ascot", city: "Bulawayo", lat: "-20.176000", lng: "28.635000", placeType: "campus", radiusM: 600 },
  { name: "Midlands State University", addressLine: "Senga Rd", suburb: "Senga", city: "Gweru", lat: "-19.520000", lng: "29.830000", placeType: "campus", radiusM: 600 },
  { name: "Sam Levy's Village", addressLine: "Borrowdale Rd", suburb: "Borrowdale", city: "Harare", lat: "-17.749800", lng: "31.083500", placeType: "mall", radiusM: 250 },
  { name: "Westgate Shopping Centre", addressLine: "Bulawayo Rd", suburb: "Westgate", city: "Harare", lat: "-17.777000", lng: "30.973000", placeType: "mall", radiusM: 250 },
  { name: "Eastgate Mall", addressLine: "Robert Mugabe Rd", suburb: "CBD", city: "Harare", lat: "-17.829000", lng: "31.052000", placeType: "mall", radiusM: 200 },
  { name: "Joina City", addressLine: "Cnr Jason Moyo Ave & Julius Nyerere Way", suburb: "CBD", city: "Harare", lat: "-17.831000", lng: "31.047000", placeType: "mall", radiusM: 180 },
  { name: "Avondale Shopping Centre", addressLine: "King George Rd", suburb: "Avondale", city: "Harare", lat: "-17.797500", lng: "31.038500", placeType: "mall", radiusM: 200 },
  { name: "Arundel Village", addressLine: "Quorn Ave", suburb: "Mount Pleasant", city: "Harare", lat: "-17.773000", lng: "31.058000", placeType: "mall", radiusM: 200 },
  { name: "Bradfield Shopping Centre", addressLine: "Percy Ibbotson Ave", suburb: "Bradfield", city: "Bulawayo", lat: "-20.170000", lng: "28.600000", placeType: "mall", radiusM: 200 },
  { name: "Msasa Industrial Park", addressLine: "Mutare Rd", suburb: "Msasa", city: "Harare", lat: "-17.845000", lng: "31.115000", placeType: "office", radiusM: 350 },
  { name: "Newlands Office Park", addressLine: "Enterprise Rd", suburb: "Newlands", city: "Harare", lat: "-17.796000", lng: "31.075000", placeType: "office", radiusM: 250 },
  { name: "Eastgate / Rezende St taxi rank", addressLine: "Rezende St", suburb: "CBD", city: "Harare", lat: "-17.830500", lng: "31.051000", placeType: "transit", radiusM: 200 },
  { name: "Fourth Street Bus Terminus", addressLine: "Fourth St", suburb: "CBD", city: "Harare", lat: "-17.826000", lng: "31.049000", placeType: "transit", radiusM: 200 },
  { name: "Mbare Musika", addressLine: "Chaminuka Rd", suburb: "Mbare", city: "Harare", lat: "-17.855000", lng: "31.033000", placeType: "transit", radiusM: 300 },
  { name: "Renkini Bus Terminus", addressLine: "6th Ave Extension", suburb: "CBD", city: "Bulawayo", lat: "-20.163000", lng: "28.585000", placeType: "transit", radiusM: 250 },
];

export async function seedProximityPlaces(): Promise<void> {
  for (const p of PROXIMITY_PLACES) {
    await upsertPlace({ ...p, verified: true });
  }
}

// Neighborhood-level coverage. The gazetteer above skews heavily toward the
// affluent northern suburbs and a handful of CBD landmarks — it has zero
// points anywhere near Chitungwiza or Harare's high-density southwestern
// suburbs, despite those holding a huge share of the population. These are
// suburb-centroid accuracy (not a single building), so the radius is large
// on purpose: this is "someone's in this neighborhood right now," a coarser
// claim than "someone's at this specific mall." Coordinates from public
// gazetteer sources (Wikipedia / GPS lookup sites), verified before adding —
// see the PR description for sources.
const NEIGHBORHOOD_PLACES: Array<{
  name: string; addressLine: string; suburb: string; city: string;
  lat: string; lng: string;
}> = [
  { name: "Chitungwiza Town Centre", addressLine: "Chitungwiza", suburb: "Chitungwiza", city: "Chitungwiza", lat: "-17.993890", lng: "31.048060" },
  { name: "Highfield", addressLine: "Highfield", suburb: "Highfield", city: "Harare", lat: "-17.895300", lng: "30.990800" },
  { name: "Glen View", addressLine: "Glen View", suburb: "Glen View", city: "Harare", lat: "-17.902700", lng: "30.944200" },
  { name: "Kuwadzana", addressLine: "Kuwadzana", suburb: "Kuwadzana", city: "Harare", lat: "-17.833300", lng: "30.933300" },
  { name: "Epworth", addressLine: "Epworth", suburb: "Epworth", city: "Harare", lat: "-17.890000", lng: "31.147500" },
  { name: "Nkulumane", addressLine: "Nkulumane", suburb: "Nkulumane", city: "Bulawayo", lat: "-20.186700", lng: "28.510400" },
  { name: "Sakubva", addressLine: "Sakubva", suburb: "Sakubva", city: "Mutare", lat: "-18.983300", lng: "32.650000" },
  { name: "Gweru CBD", addressLine: "Gweru CBD", suburb: "CBD", city: "Gweru", lat: "-19.450000", lng: "29.816700" },
];
const NEIGHBORHOOD_RADIUS_M = 800;

export async function seedNeighborhoodPlaces(): Promise<void> {
  for (const p of NEIGHBORHOOD_PLACES) {
    await upsertPlace({ ...p, placeType: "suburb", radiusM: NEIGHBORHOOD_RADIUS_M, verified: true });
  }
}

// Idempotent, mirrors storage.seedDemoData()'s "if any exist, skip" pattern.
// One event per seat model, each hosted by a demo user and attached to a
// real seeded group, a few days out from whenever the server boots.
export async function seedEvents(): Promise<void> {
  const existing = await db.select({ id: events.id }).from(events).limit(1);
  if (existing.length > 0) return;

  const wantedGroups = ["Adventure Seekers", "Book Club", "Foodies Unite"];
  const groupRows = await db.select({ id: groups.id, name: groups.name }).from(groups).where(
    inArray(groups.name, wantedGroups)
  );
  const groupIdByName = new Map(groupRows.map((g) => [g.name, g.id]));

  const inDays = (n: number, hour: number) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    d.setHours(hour, 0, 0, 0);
    return d;
  };

  const seeds: InsertEvent[] = [
    {
      groupId: groupIdByName.get("Adventure Seekers") ?? null,
      title: "Sunrise trail run, then breakfast",
      description: "Easy 5k out, coffee and eggs after. Bring layers — it's cold before the sun's up.",
      venueName: "Trailhead Cafe",
      suburb: "Borrowdale",
      city: "Harare",
      startsAt: inDays(3, 6),
      endsAt: inDays(3, 8),
      seatModel: "open",
      seatCount: null,
      genderPolicy: "mixed",
      emberFirstPick: false,
      status: "published",
      kind: "outdoors",
      vibes: ["active", "early", "outdoors"],
      placeType: "outdoors",
      visibility: "public",
    },
    {
      groupId: groupIdByName.get("Book Club") ?? null,
      title: "This month's pick — small room, real conversation",
      description: "8 seats, no more. If you haven't finished the book, come anyway.",
      venueName: "The Reading Room",
      suburb: "Avondale",
      city: "Harare",
      startsAt: inDays(5, 19),
      endsAt: inDays(5, 21),
      seatModel: "capped",
      seatCount: 8,
      genderPolicy: "mixed",
      emberFirstPick: false,
      status: "published",
      kind: "books",
      vibes: ["quiet", "seated"],
      placeType: "venue",
      visibility: "public",
    },
    {
      groupId: groupIdByName.get("Foodies Unite") ?? null,
      title: "Table for six — long dinner",
      description: "Seats picked for conversation, not first-come. Tell us a bit about yourself when you request.",
      venueName: "Corner Table",
      suburb: "Milton Park",
      city: "Harare",
      startsAt: inDays(8, 19),
      endsAt: inDays(8, 22),
      seatModel: "curated",
      seatCount: 6,
      genderPolicy: "mixed",
      emberFirstPick: true,
      status: "published",
      kind: "food",
      vibes: ["seated", "late"],
      placeType: "restaurant",
      visibility: "public",
    },
  ];

  const hosts = ["demo_sarah_001", "demo_james_002", "demo_elena_003"];
  for (let i = 0; i < seeds.length; i++) {
    const [row] = await db.insert(events).values({ ...seeds[i], hostUserId: hosts[i] }).returning();
    // Host attends their own event so the resonance block has at least one
    // real 'going' row to show once other seeded users RSVP later.
    await db.insert(eventAttendees).values({
      eventId: row.id,
      userId: hosts[i],
      status: seeds[i].seatModel === "curated" ? "requested" : "going",
      decidedAt: seeds[i].seatModel === "curated" ? null : new Date(),
    });
  }
}

// Suburb centroids for distance math when an event has no explicit lat/lng.
// Approximate; good enough for dev.
const SUBURB_CENTROIDS: Array<{ suburb: string; city: string; lat: number; lng: number }> = [
  // Harare
  { suburb: "Avondale", city: "Harare", lat: -17.7969, lng: 31.0389 },
  { suburb: "Avondale West", city: "Harare", lat: -17.79, lng: 31.028 },
  { suburb: "Belgravia", city: "Harare", lat: -17.81, lng: 31.045 },
  { suburb: "Borrowdale", city: "Harare", lat: -17.75, lng: 31.0833 },
  { suburb: "Borrowdale Brooke", city: "Harare", lat: -17.706, lng: 31.106 },
  { suburb: "Chisipite", city: "Harare", lat: -17.772, lng: 31.121 },
  { suburb: "Greendale", city: "Harare", lat: -17.807, lng: 31.13 },
  { suburb: "Greystone Park", city: "Harare", lat: -17.735, lng: 31.11 },
  { suburb: "Harare CBD", city: "Harare", lat: -17.8292, lng: 31.0522 },
  { suburb: "Highlands", city: "Harare", lat: -17.79, lng: 31.09 },
  { suburb: "Hatfield", city: "Harare", lat: -17.87, lng: 31.09 },
  { suburb: "Kamfinsa", city: "Harare", lat: -17.795, lng: 31.13 },
  { suburb: "Marlborough", city: "Harare", lat: -17.74, lng: 31.0 },
  { suburb: "Mabelreign", city: "Harare", lat: -17.77, lng: 30.98 },
  { suburb: "Milton Park", city: "Harare", lat: -17.82, lng: 31.03 },
  { suburb: "Mount Pleasant", city: "Harare", lat: -17.7667, lng: 31.05 },
  { suburb: "Msasa", city: "Harare", lat: -17.84, lng: 31.12 },
  { suburb: "Newlands", city: "Harare", lat: -17.8, lng: 31.0667 },
  { suburb: "Eastlea", city: "Harare", lat: -17.83, lng: 31.08 },
  { suburb: "Braeside", city: "Harare", lat: -17.845, lng: 31.07 },
  { suburb: "Mbare", city: "Harare", lat: -17.858, lng: 31.03 },
  { suburb: "Highfield", city: "Harare", lat: -17.88, lng: 30.98 },
  { suburb: "Glen View", city: "Harare", lat: -17.92, lng: 30.95 },
  { suburb: "Budiriro", city: "Harare", lat: -17.9, lng: 30.9 },
  { suburb: "Kuwadzana", city: "Harare", lat: -17.84, lng: 30.9 },
  { suburb: "Warren Park", city: "Harare", lat: -17.82, lng: 30.95 },
  { suburb: "Westgate", city: "Harare", lat: -17.76, lng: 30.96 },
  { suburb: "Ashdown Park", city: "Harare", lat: -17.775, lng: 30.985 },
  { suburb: "Mufakose", city: "Harare", lat: -17.87, lng: 30.94 },
  { suburb: "Waterfalls", city: "Harare", lat: -17.9, lng: 31.02 },
  { suburb: "Hatcliffe", city: "Harare", lat: -17.68, lng: 31.08 },
  { suburb: "Ruwa", city: "Harare", lat: -17.89, lng: 31.24 },
  { suburb: "Chitungwiza", city: "Harare", lat: -18.0128, lng: 31.0756 },
  { suburb: "Norton", city: "Harare", lat: -17.883, lng: 30.7 },
  { suburb: "Epworth", city: "Harare", lat: -17.89, lng: 31.15 },
  // Bulawayo
  { suburb: "Bulawayo CBD", city: "Bulawayo", lat: -20.1594, lng: 28.5886 },
  { suburb: "Hillside", city: "Bulawayo", lat: -20.17, lng: 28.61 },
  { suburb: "Suburbs", city: "Bulawayo", lat: -20.16, lng: 28.58 },
  { suburb: "Kumalo", city: "Bulawayo", lat: -20.15, lng: 28.6 },
  { suburb: "Famona", city: "Bulawayo", lat: -20.155, lng: 28.59 },
  { suburb: "Bradfield", city: "Bulawayo", lat: -20.18, lng: 28.6 },
  { suburb: "Hillside South", city: "Bulawayo", lat: -20.19, lng: 28.62 },
  { suburb: "Northend", city: "Bulawayo", lat: -20.14, lng: 28.58 },
  { suburb: "Pumula", city: "Bulawayo", lat: -20.22, lng: 28.55 },
  { suburb: "Nkulumane", city: "Bulawayo", lat: -20.21, lng: 28.53 },
  { suburb: "Luveve", city: "Bulawayo", lat: -20.12, lng: 28.53 },
  { suburb: "Entumbane", city: "Bulawayo", lat: -20.19, lng: 28.52 },
  // Other cities
  { suburb: "Mutare CBD", city: "Mutare", lat: -18.9707, lng: 32.6709 },
  { suburb: "Murambi", city: "Mutare", lat: -18.95, lng: 32.64 },
  { suburb: "Dangamvura", city: "Mutare", lat: -19.0, lng: 32.68 },
  { suburb: "Gweru CBD", city: "Gweru", lat: -19.4614, lng: 29.8022 },
  { suburb: "Kwekwe CBD", city: "Kwekwe", lat: -18.9281, lng: 29.8149 },
  { suburb: "Masvingo CBD", city: "Masvingo", lat: -20.0637, lng: 30.8277 },
  { suburb: "Kadoma CBD", city: "Kadoma", lat: -18.335, lng: 29.9155 },
  { suburb: "Chinhoyi CBD", city: "Chinhoyi", lat: -17.3667, lng: 30.2 },
  { suburb: "Victoria Falls", city: "Victoria Falls", lat: -17.9243, lng: 25.8572 },
];

export async function seedSuburbCentroids(): Promise<void> {
  for (const c of SUBURB_CENTROIDS) {
    await db
      .insert(suburbCentroids)
      .values({ suburb: c.suburb, city: c.city, lat: String(c.lat), lng: String(c.lng) })
      .onConflictDoNothing();
  }
}

// One-time backfill for pre-v2 seed events (columns added by drizzle-kit push
// land as null on existing rows). Idempotent — only touches rows where kind IS
// NULL and the title matches a known seed.
export async function backfillSeedEventsV2(): Promise<void> {
  const v2 = [
    { title: "Sunrise trail run, then breakfast", kind: "outdoors", vibes: ["active", "early", "outdoors"], placeType: "outdoors" },
    { title: "This month's pick — small room, real conversation", kind: "books", vibes: ["quiet", "seated"], placeType: "venue" },
    { title: "Table for six — long dinner", kind: "food", vibes: ["seated", "late"], placeType: "restaurant" },
  ];
  for (const e of v2) {
    await db
      .update(events)
      .set({ kind: e.kind, vibes: e.vibes, placeType: e.placeType, visibility: "public" })
      .where(and(eq(events.title, e.title), isNull(events.kind)));
  }
}
