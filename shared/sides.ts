// Destira has two sides, Love and Friends. They have their own tabs, look and
// chats, and you stay on one until you cross over yourself.
//
// Some screens belong to a side (Discover is Love, the feed is Friends) and
// opening one puts you there. The rest (rooms, events, settings, a chat) are
// shared: they open on whichever side you came from.
import { lookingForOf } from "./friends";

export type Side = "love" | "friends";
export const isSide = (v: unknown): v is Side => v === "love" || v === "friends";

export const SIDE_HOME: Record<Side, string> = { love: "/discover", friends: "/friends" };

/** Keep in step with the boot script in client/index.html. */
const FRIENDS_PATHS = ["/friends", "/circles", "/tables", "/plans-board", "/vouches"];
const LOVE_PATHS = ["/discover", "/matches", "/chats", "/interviews", "/u", "/first-people", "/wingman", "/introductions", "/crown"];
const under = (path: string, roots: string[]) => roots.some((r) => path === r || path.startsWith(`${r}/`));

/** The side a screen belongs to, or null for a shared one. */
export function sideOfPath(path: string): Side | null {
  if (under(path, FRIENDS_PATHS)) return "friends";
  if (under(path, LOVE_PATHS)) return "love";
  return null;
}

/**
 * Which side someone is on. `lookingFor` is undefined while their profile
 * loads. Members here for one side only don't get left on the other.
 */
export function sideFor(path: string, remembered: Side, lookingFor: string | null | undefined): Side {
  const mode = lookingFor === undefined ? null : lookingForOf(lookingFor);
  if (mode === "friends") return "friends";
  return sideOfPath(path) ?? (mode === "love" ? "love" : remembered);
}
