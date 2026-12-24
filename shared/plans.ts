// Friends, Plans: one timeline of the next seven days, and "I'm free".
// Shapes and rules shared by server/friends/{plans,free}.ts and the screens.
import type { BoardPlace } from "./board";
import type { CircleSummary } from "./circles";
import type { Audience, FriendPerson } from "./friends-feed";

export const PLAN_DAYS = 7;
const DAY_MS = 86_400_000;
const HARARE_MS = 2 * 3600_000;

export const DAY_PARTS = [
  { value: "am", label: "Morning", from: 6, until: 12 },
  { value: "pm", label: "Afternoon", from: 12, until: 17 },
  { value: "eve", label: "Evening", from: 17, until: 24 },
] as const;
export type DayPart = (typeof DAY_PARTS)[number]["value"];
/** "2026-12-26:pm" */
export type Slot = `${string}:${DayPart}`;

const midnight = (day: string) => Date.parse(`${day}T00:00:00Z`) - HARARE_MS;
export const harareDayOf = (at: Date | string | number) => new Date(new Date(at).getTime() + HARARE_MS).toISOString().slice(0, 10);

/** Today and the six days after it, in Harare. */
export function planDays(now: number = Date.now()): string[] {
  const start = midnight(harareDayOf(now));
  return Array.from({ length: PLAN_DAYS }, (_, i) => harareDayOf(start + i * DAY_MS));
}

function parts(slot: string) {
  const [day, value] = slot.split(":");
  const part = DAY_PARTS.find((p) => p.value === value);
  return part && /^\d{4}-\d{2}-\d{2}$/.test(day) ? { day, part } : null;
}
/** Still worth saying: in the next seven days, and not over. */
export function slotOpen(slot: string, now: number = Date.now()): boolean {
  const p = parts(slot);
  return !!p && planDays(now).includes(p.day) && midnight(p.day) + p.part.until * 3600_000 > now;
}
/** Only real, open slots, once each, in order. */
export function cleanSlots(raw: unknown, now: number = Date.now()): Slot[] {
  if (!Array.isArray(raw)) return [];
  const have = new Set(raw.filter((s): s is string => typeof s === "string"));
  return planDays(now).flatMap((d) => DAY_PARTS.map((p) => `${d}:${p.value}` as Slot)).filter((s) => have.has(s) && slotOpen(s, now));
}

/** "Today", "Tomorrow", "Saturday". */
export function dayName(day: string, now: number = Date.now()): string {
  const days = planDays(now);
  if (day === days[0]) return "Today";
  if (day === days[1]) return "Tomorrow";
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
}
/** "this evening", "tomorrow morning", "Saturday afternoon". */
export function slotName(slot: string, now: number = Date.now()): string {
  const p = parts(slot);
  if (!p) return "";
  const day = dayName(p.day, now);
  return `${day === "Today" ? "this" : day === "Tomorrow" ? "tomorrow" : day} ${p.part.label.toLowerCase()}`;
}

/** "Kuda", "Kuda and Rudo", "Kuda, Rudo and 2 others". */
export function namesList(names: string[], max = 2): string {
  if (names.length <= max) return names.join(" and ");
  const rest = names.length - max;
  return `${names.slice(0, max).join(", ")} and ${rest} ${rest === 1 ? "other" : "others"}`;
}

export interface FreeMatch {
  slot: Slot;
  people: (FriendPerson & { isFriend: boolean })[];
}
export interface FreeView {
  slots: Slot[];
  audience: Audience;
  upFor: string[];
  /** Who else is free when you are, friends first. */
  matches: FreeMatch[];
}

export type PlanKind = "plan" | "circle" | "hangout" | "event" | "table";
export type PlanState = "mine" | "going" | "asked" | "invited" | null;

/** One thing on the timeline, wherever it was made. */
export interface PlanItem {
  key: string;
  kind: PlanKind;
  id: number;
  title: string;
  startsAt: string;
  place: string | null;
  /** Where it comes from: a circle, a room, or who's hosting. */
  from: string | null;
  /** Some of the people going, friends first. */
  faces: FriendPerson[];
  going: number;
  /** Open seats, where there's a limit. */
  left: number | null;
  state: PlanState;
  /** What one tap does: you're in, or you've asked. null: open it, there's nothing to tap here. */
  join: "in" | "ask" | null;
  /** People waiting for the host's answer. */
  waiting: number;
  href: string;
}

/** Something you went to this past week, ready to do again. */
export interface PastPlan {
  id: number;
  title: string;
  startsAt: string;
  place: BoardPlace;
  people: FriendPerson[];
  chatGroupId: number | null;
}

export interface PlansView {
  /** The next seven days, then anything further off you've said yes to. */
  items: PlanItem[];
  free: FreeView;
  circles: CircleSummary[];
  circleInvites: number;
  past: PastPlan[];
}

/** A plan as it shows on the post it came from. */
export interface PostPlan {
  id: number;
  title: string;
  startsAt: string;
  place: string;
  left: number;
  state: PlanState;
  join: PlanItem["join"];
}
