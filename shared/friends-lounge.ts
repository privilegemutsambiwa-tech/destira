// The Lounge as Friends sees it (server/friends/lounge.ts): what's alive
// first, then where your friends are, then what starts later today.
import type { FriendPerson } from "./friends-feed";

export interface LiveRoom {
  groupId: number;
  /** People with the room open right now. */
  here: number;
  /** People who wrote in the last hour. */
  talking: number;
  game: { id: number; kind: string; playing: number } | null;
  faces: FriendPerson[];
}
export interface FriendsRoom { groupId: number; friends: string[]; faces: FriendPerson[] }
export interface LaterItem {
  key: string;
  kind: "game" | "hangout";
  groupId: number;
  title: string;
  startsAt: string;
  going: number;
}
export interface FriendsLoungeView { live: LiveRoom[]; friends: FriendsRoom[]; later: LaterItem[] }

/** Two people make a room live; one is only waiting. */
export const LIVE_FROM = 2;
export const LATER_HOURS = 8;

/** The one true count worth saying: players first, then who's here, then who's been talking. */
export const liveLine = (r: Pick<LiveRoom, "here" | "talking" | "game">, game: (kind: string) => string): string =>
  r.game ? `${game(r.game.kind)}, ${r.game.playing} playing` : r.here >= LIVE_FROM ? `${r.here} here now` : `${r.talking} people talking`;
