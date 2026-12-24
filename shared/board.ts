// Plans members make (docs/destira-3-upgrade-prompt.md Part O4). Casual, small
// and soon: something in the next 7 days with a few seats. Faster than an
// event; no hosting plan needed. A plan strangers can see is always at a
// public place; between friends it can be anywhere they say.
import type { FriendPerson } from "./friends-feed";

export const BOARD_DAYS = 7;
export const BOARD_SEATS_MAX = 8;
export const BOARD_TITLE_MAX = 80;
export const BOARD_PLACE_MAX = 80;
/** Plans open to everyone that one person can host at a time, and plans of any kind. */
export const BOARD_HOSTING_MAX = 3;
export const PLANS_HOSTING_MAX = 10;
/** "On my way" shows from this long before a plan until this long after it starts. */
export const ON_WAY_BEFORE_MS = 2 * 3600_000;
export const ON_WAY_AFTER_MS = 2 * 3600_000;
export const onWayOpen = (startsAt: string | Date, now = Date.now()) => {
  const t = new Date(startsAt).getTime();
  return now >= t - ON_WAY_BEFORE_MS && now <= t + ON_WAY_AFTER_MS;
};
/** At least this far ahead, so people have time to ask and hear back. */
export const BOARD_MIN_LEAD_MIN = 30;
/** Only these kinds of `places` count as public enough to meet at. */
export const BOARD_PLACE_TYPES = ["mall", "cafe", "venue", "campus"] as const;

export const BOARD_WHO = [
  { value: "anyone", label: "Anyone" },
  { value: "women", label: "Women only" },
  { value: "men", label: "Men only" },
] as const;
export type BoardWho = (typeof BOARD_WHO)[number]["value"];
export const BOARD_WHO_VALUES = BOARD_WHO.map((w) => w.value) as readonly string[];

export const BOARD_AUDIENCES = [
  { value: "invited", label: "Only who I invite" },
  { value: "friends", label: "My friends" },
  { value: "everyone", label: "Everyone in Friends" },
] as const;
export type BoardAudience = (typeof BOARD_AUDIENCES)[number]["value"];
export const isBoardAudience = (v: unknown): v is BoardAudience => BOARD_AUDIENCES.some((a) => a.value === v);

export type BoardPerson = FriendPerson;

export interface BoardPlace {
  /** null: words the host typed, or nowhere yet. */
  id: number | null;
  name: string;
  detail: string;
}

/** passed: they were asked along and can't make it. */
export type BoardRequestStatus = "pending" | "approved" | "declined" | "invited" | "passed";

export interface BoardPlanView {
  id: number;
  title: string;
  startsAt: string;
  place: BoardPlace;
  seats: number;
  taken: number;
  who: BoardWho;
  audience: BoardAudience;
  host: BoardPerson;
  isMine: boolean;
  myStatus: BoardRequestStatus | null;
  /** Host and approved people only. */
  chatGroupId: number | null;
  /** Everyone coming, for the host and the people coming. Anyone else sees only their own friends here. */
  going: BoardPerson[];
  /** Asked along and still to answer. Host and people coming only. */
  invited: BoardPerson[];
  /** Who has tapped "On my way". Host and people coming only. */
  onWay: string[];
  /** Host only. */
  requests: { person: BoardPerson; status: BoardRequestStatus }[];
}

export interface BoardMe {
  mine: BoardPlanView[];
  asked: BoardPlanView[];
  open: BoardPlanView[];
  canHost: boolean;
}
