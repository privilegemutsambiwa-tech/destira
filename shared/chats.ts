// Friends, Chats: one inbox for friends, circles and plans, "say hi again",
// starters and the two-person game. Shapes and rules shared by
// server/friends/{chats,chat-game}.ts and the screens.
import type { FriendPerson } from "./friends-feed";

/** Rooms that belong to a few people who already know each other: they live in Chats, never in the Lounge. */
export const SMALL_ROOMS = ["circle", "plan", "table"] as const;
export type SmallRoom = (typeof SMALL_ROOMS)[number];
export const isSmallRoom = (type: unknown): type is SmallRoom => SMALL_ROOMS.includes(type as SmallRoom);

export interface FriendChat {
  /** "dm-12" or "room-40". */
  key: string;
  kind: "friend" | SmallRoom;
  name: string;
  /** One friend, or a few of the people in the group. */
  faces: FriendPerson[];
  /** The latest message. null when nobody has written yet. */
  last: { text: string; /** "You", a first name in a group, or null between two. */ who: string | null } | null;
  at: string;
  unread: number;
  muted: boolean;
  archived: boolean;
  href: string;
}

/** The one friend worth writing to this week. */
export interface HiAgain {
  matchId: number;
  person: FriendPerson;
  reason: string;
}

export interface ChatsView {
  chats: FriendChat[];
  /** Waves waiting for an answer. */
  waves: { count: number; people: FriendPerson[] };
  hi: HiAgain | null;
}

/** A friend goes quiet after this long. */
export const HI_AFTER_DAYS = 14;
/** One suggestion in this long. */
export const HI_EVERY_DAYS = 7;
/** "Not now" keeps that person away for this long. */
export const HI_DISMISSED_DAYS = 30;

/** What an empty chat opens with. */
export interface ChatStarters {
  shares: string[];
  questions: string[];
}

export const GAME_QUESTIONS = 5;
/** Five questions for two. Each side's answers stay hidden until both are in. */
export interface ChatGameView {
  id: number;
  questions: { text: string; choices: string[] }[];
  mine: number[] | null;
  theirsIn: boolean;
  theirs: number[] | null;
}
export const sameAnswers = (a: number[], b: number[]) => a.filter((x, i) => x === b[i]).length;
export const gameVerdict = (same: number): string =>
  same === GAME_QUESTIONS ? "Same person, two phones" : same >= 3 ? "You'd survive a road trip" : same >= 1 ? "Plenty to argue about" : "Complete opposites";
