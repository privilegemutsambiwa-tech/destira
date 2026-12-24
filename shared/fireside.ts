// Fireside: every evening, groups of four meet in a live chat for 45 minutes.
// Everyone saves a seat, groups are made ten minutes before, and at the end
// each person privately picks who to stay in touch with. Times are Harare
// (UTC+2 all year).
import { DAILY_QUESTIONS, harareDay, questionFor } from "./friend-questions";
import type { FriendPerson } from "./friends-feed";

/** The name and the hour, in one place each: both may change. */
export const FIRESIDE_NAME = "Fireside";
export const FIRESIDE_HOUR = 20;

export const FIRESIDE_SIZE = 4;
export const FIRESIDE_MIN = 3;
/** Years between the oldest and youngest. Never shown to anyone. */
export const FIRESIDE_AGE_SPREAD = 12;
export const FIRESIDE_MINUTES = 45;
/** People who sat together aren't put together again for this long. */
export const FIRESIDE_APART_DAYS = 30;
export const PROMPT_EVERY_MIN = 10;
/** "Another question" waits this long after the last one. */
export const PROMPT_GAP_S = 45;
/** The chat can still be read, and picks made, for this long after it ends. */
export const FIRESIDE_OPEN_H = 24;
/** Then the words are deleted, unless someone reported something. */
export const FIRESIDE_KEEP_DAYS = 7;
export const FIRESIDE_TEXT_MAX = 500;
/** Saving a seat and not coming this often in 30 days pauses it for a week. */
export const NO_SHOWS = 3;
export const NO_SHOW_DAYS = 30;
export const PAUSE_DAYS = 7;

export type FiresideMix = "mixed" | "women";

const MIN = 60_000;
export const DAY_MS = 86_400_000;

/** One evening's moments. */
export function firesideTimes(night: string) {
  const start = Date.parse(`${night}T00:00:00Z`) + (FIRESIDE_HOUR - 2) * 60 * MIN;
  const at = (min: number) => new Date(start + min * MIN);
  return {
    closesAt: at(-15), formsAt: at(-10), remindsAt: at(-5), startsAt: at(0),
    /** Too late to start: whoever is still waiting has no group tonight. */
    lateAt: at(10),
    lastCallAt: at(FIRESIDE_MINUTES - 5), endsAt: at(FIRESIDE_MINUTES), goneAt: at(FIRESIDE_MINUTES + FIRESIDE_OPEN_H * 60),
  };
}

/** The evening a seat saved now is for. */
export function seatNight(now = new Date()): string {
  const today = harareDay(now);
  return now < firesideTimes(today).closesAt ? today : harareDay(new Date(now.getTime() + DAY_MS));
}

export type FireState = "ready" | "live" | "picks";
export function fireState(night: string, now = new Date()): FireState | "gone" {
  const t = firesideTimes(night);
  return now < t.startsAt ? "ready" : now < t.endsAt ? "live" : now < t.goneAt ? "picks" : "gone";
}

const PROMPTS = [
  "What's the best thing that happened to you this week, however small?",
  "What did you believe as a child that turned out to be completely wrong?",
  "Which meal takes you straight back home?",
  "What's a small thing you're quietly good at?",
  "What's the funniest thing you've seen in a kombi?",
  "If tomorrow was a public holiday, what would you do with it?",
  "What's a song you know every word of?",
  "Who taught you something you still use?",
  "What would your friends say you talk about too much?",
  "What's a place in your city that more people should know?",
  "What did you want to be when you were ten?",
  "What's the best advice you've ignored?",
  "What are you looking forward to?",
  "What's something you changed your mind about this year?",
  "What's the bravest thing you've ordered at a restaurant?",
  "What makes a good neighbour?",
  "What would you teach a class on, with no preparation?",
  "What's a job you'd be terrible at?",
  "What's the last thing that made you laugh out loud?",
  "What's one habit you'd keep for life?",
  "What's a film you'll defend to anyone?",
  "What was school like for you?",
  "What do you do when you have an hour to yourself?",
  "What's something you'd like to learn, but keep putting off?",
];
export const LAST_CALL = "Five minutes left. If this group met in person, what should you all do?";

export interface FireAsk { kind: "prompt" | "game"; body: string; choices: string[] | null }
/** What to ask next. The evening opens with the question of the day; after that no group hears the same thing twice. */
export function firesideAsk(night: string, fireId: number, n: number, kind: "prompt" | "game" = n % 2 ? "prompt" : "game"): FireAsk {
  const tonight = questionFor(night);
  if (n === 0) return { kind: "game", body: tonight.text, choices: tonight.choices };
  if (kind === "prompt") return { kind, body: PROMPTS[(fireId * 5 + n) % PROMPTS.length], choices: null };
  const rest = DAILY_QUESTIONS.filter((q) => q !== tonight);
  const q = rest[(fireId * 5 + n) % rest.length];
  return { kind, body: q.text, choices: q.choices };
}

// ── what the app is told ───────────────────────────────────────────────

export interface FiresideView {
  /** The next evening a seat can be saved for. */
  night: string;
  tonight: boolean;
  startsAt: string;
  closesAt: string;
  /** A true count of seats saved for it, yours included. */
  seats: number;
  mine: FiresideMix | null;
  womenOnly: boolean;
  /** After not coming three times. */
  pausedUntil: string | null;
  /** Seats are closed and tonight's groups are being made: you're in. */
  forming: boolean;
  /** No group tonight: how many had a seat. */
  short: { seats: number } | null;
  fire: { id: number; state: FireState; startsAt: string; endsAt: string; size: number } | null;
}

export interface FireLine {
  id: number;
  at: string;
  kind: "text" | "prompt" | "game";
  /** Null for a question from Destira. */
  from: string | null;
  body: string;
  choices: string[] | null;
  mine: number | null;
  /** Who picked what, once you've picked. */
  votes: { userId: string; choice: number }[] | null;
  voted: number;
}

export interface FireView {
  id: number;
  state: FireState;
  startsAt: string;
  endsAt: string;
  goneAt: string;
  /** Everyone else in the group. */
  people: (FriendPerson & { came: boolean; here: boolean; left: boolean })[];
  typing: string[];
  lines: FireLine[];
  /** Who you've picked. Nobody else is ever told. */
  picks: string[];
  /** You picked each other, or you were friends already. */
  friends: { userId: string; matchId: number }[];
  /** Everyone who came is a friend now, and nobody has made the circle yet. */
  canCircle: boolean;
}
