// Who may see, join and edit an event. Pure rules, shared by the server (which
// enforces them) and the client (which hides buttons that would only fail).
import { eventEnd } from "./event-door";

type EventLike = {
  status: string;
  visibility?: string | null;
  hostUserId: string;
  leadUserId?: string | null;
  coHostIds?: string[] | null;
  groupId?: number | null;
  startsAt: Date | string;
  endsAt?: Date | string | null;
};

export interface ViewerFacts {
  viewerId: string;
  /** The viewer has an attendee row on this event (any status but cancelled). */
  onList: boolean;
  /** The viewer belongs to the event's group (only asked for group events). */
  inGroup: boolean;
}

/**
 * Can this viewer open the event at all? The host and the people already on
 * it always can. Everyone else needs it published (or called off, so people
 * who saw it can read why) and visible to them: public for everyone, a group
 * event for the group, invite-only for nobody else.
 */
export function canSeeEvent(e: EventLike, v: ViewerFacts): boolean {
  if (runsEvent(e, v.viewerId) || (!!e.leadUserId && e.leadUserId === v.viewerId)) return true;
  if (v.onList) return true;
  if (e.status !== "published" && e.status !== "cancelled") return false;
  if (e.visibility === "invite") return false;
  if (e.visibility === "group") return e.groupId != null && v.inGroup;
  return true;
}

export type JoinRefusal = "cancelled" | "not_open" | "over";

/** Why a seat can't be saved right now, or null when it can. */
export function joinRefusal(e: EventLike, now = new Date()): JoinRefusal | null {
  if (e.status === "cancelled") return "cancelled";
  if (e.status !== "published") return "not_open";
  if (eventEnd(e).getTime() <= now.getTime()) return "over";
  return null;
}

export const JOIN_REFUSAL_COPY: Record<JoinRefusal, string> = {
  cancelled: "This event was called off.",
  not_open: "This event isn't open for seats yet.",
  over: "This event is over.",
};

/**
 * The only fields a host may change after creating an event. Anything that
 * decides who gets in, where people are sent, what is charged or which chat
 * people are added to is fixed at creation (or owned by the server).
 */
// The cover is not here: it is always one of the event's own uploaded photos
// (server/events.ts setEventCover), never a URL a host types in.
export const HOST_EDITABLE_FIELDS = ["title", "description", "startsAt", "endsAt", "seatCount"] as const;
export type HostEditableField = (typeof HOST_EDITABLE_FIELDS)[number];

export function pickHostEdit(data: Record<string, unknown>): Partial<Record<HostEditableField, unknown>> {
  const out: Partial<Record<HostEditableField, unknown>> = {};
  for (const k of HOST_EDITABLE_FIELDS) if (k in data && data[k] !== undefined) out[k] = data[k];
  return out;
}

// Co-hosts: picked by the host from the people going, at most MAX_COHOSTS.
export const MAX_COHOSTS = 3;

export const isCoHost = (e: { coHostIds?: string[] | null }, userId: string | null | undefined) =>
  !!userId && (e.coHostIds ?? []).includes(userId);

/** The host or a co-host: may edit, run the door and decide seat requests. */
export const runsEvent = (e: { hostUserId: string; coHostIds?: string[] | null }, userId: string | null | undefined) =>
  !!userId && (e.hostUserId === userId || isCoHost(e, userId));
