// The night keeps going (Events Phase 4, Dec 2026): host updates to the
// people going, a photo roll from guests, following a host, and first pick
// of seats for Ember and Crown. server/event-live.ts.

import { clicksWindow, doorWindow } from "./event-door";

export const UPDATE_MAX_CHARS = 500;
/** Photos one person can add to an event's roll. */
export const ROLL_PHOTOS_EACH = 12;
/** Ember and Crown members have seats to themselves this long after an event goes up. */
export const FIRST_PICK_HOURS = 24;

/** The roll is open from when the door opens until "who did you click with" closes. */
export function rollWindow(e: { startsAt: Date | string; endsAt?: Date | string | null }) {
  return { opensAt: doorWindow(e).opensAt, closesAt: clicksWindow(e).closesAt };
}

/** When a first-pick event opens to everyone, or null if it isn't one. */
export function firstPickUntil(e: { emberFirstPick?: boolean | null; createdAt?: Date | string | null }): Date | null {
  if (!e.emberFirstPick || !e.createdAt) return null;
  return new Date(new Date(e.createdAt).getTime() + FIRST_PICK_HOURS * 3600e3);
}

export interface EventUpdate {
  id: number;
  body: string;
  authorName: string;
  createdAt: string;
  mine: boolean;
}

export interface RollPhoto {
  id: number;
  url: string;
  width: number | null;
  height: number | null;
  byName: string;
  mine: boolean;
  createdAt: string;
}

export interface EventLive {
  updates: EventUpdate[];
  roll: RollPhoto[];
  /** The viewer may post updates (host or co-host). */
  canPost: boolean;
  /** The viewer may add to the roll now. */
  canAddPhotos: boolean;
  rollOpensAt: string;
  rollClosesAt: string;
  following: boolean;
  /** Only the host sees how many follow them. */
  followers: number | null;
}
