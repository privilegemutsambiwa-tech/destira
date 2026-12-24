// Games in Lounge rooms: what the server (server/room-games/) and the
// screens (client/src/components/games/) agree on. A room has one "table".
// It keeps its link and its chat card while people play game after game.

export const ROOM_GAME_KINDS = ["quiz", "would_you_rather", "most_likely_to", "same_mind", "emoji_guess", "two_truths"] as const;
export type RoomGameKind = (typeof ROOM_GAME_KINDS)[number];
export const isRoomGameKind = (k: unknown): k is RoomGameKind => ROOM_GAME_KINDS.includes(k as RoomGameKind);

export interface RoomGameInfo {
  kind: RoomGameKind;
  name: string;
  /** What you do, in one line. The whole rulebook. */
  how: string;
  /** How it's won, shown while waiting. */
  win: string;
  minPlayers: number;
  rounds: number;
  /** How long a question is open. */
  askMs: number;
  /** How long its answer stays up. */
  showMs: number;
  /** Rough length, for the list. */
  length: string;
  /** Points decide it (the others end on something you learned instead). */
  scored: boolean;
}

export const ROOM_GAMES: Record<RoomGameKind, RoomGameInfo> = {
  quiz: {
    kind: "quiz", name: "Quiz", how: "Seven questions, twelve seconds each.",
    win: "100 points for a right answer, up to 50 more for a fast one. The last question counts double.",
    minPlayers: 1, rounds: 7, askMs: 12_000, showMs: 4_500, length: "2 min", scored: true,
  },
  would_you_rather: {
    kind: "would_you_rather", name: "Would You Rather", how: "Pick a side, then see who picked what.",
    win: "Nobody wins. At the end you see who here is most like you.",
    minPlayers: 2, rounds: 8, askMs: 10_000, showMs: 5_000, length: "2 min", scored: false,
  },
  most_likely_to: {
    kind: "most_likely_to", name: "Most Likely To", how: "Vote for the person here who fits best.",
    win: "The most votes takes the title. Nobody sees who voted for whom.",
    minPlayers: 3, rounds: 6, askMs: 15_000, showMs: 5_000, length: "2 min", scored: false,
  },
  same_mind: {
    kind: "same_mind", name: "Same Mind", how: "Type the first thing you think of. Match the others.",
    win: "50 points for each person who wrote the same as you, up to 200.",
    minPlayers: 2, rounds: 6, askMs: 20_000, showMs: 6_000, length: "3 min", scored: true,
  },
  emoji_guess: {
    kind: "emoji_guess", name: "Emoji Guess", how: "Work out the film, song or place. Guess as often as you like.",
    win: "100 points for getting it, up to 50 more for getting it fast.",
    minPlayers: 1, rounds: 6, askMs: 25_000, showMs: 4_500, length: "3 min", scored: true,
  },
  two_truths: {
    kind: "two_truths", name: "Two Truths and a Lie", how: "Write two truths and a lie, then spot everyone else's lie.",
    win: "100 points for each lie you spot, 50 for each person you fool.",
    minPlayers: 2, rounds: 8, askMs: 20_000, showMs: 6_500, length: "4 min", scored: true,
  },
};

/** Games scheduled before December 2026 were saved under the old names. */
export const OLD_GAME_KINDS: Record<string, RoomGameKind> = {
  trivia_round: "quiz", this_or_that: "would_you_rather", hot_take: "would_you_rather", never_have_i_ever: "would_you_rather",
  icebreaker_roulette: "would_you_rather", category_sprint: "same_mind", emoji_charades: "emoji_guess", two_truths_one_lie: "two_truths",
};
export const currentGameKind = (kind: string): RoomGameKind | null => (isRoomGameKind(kind) ? kind : OLD_GAME_KINDS[kind] ?? null);
export const gameName = (kind: string | null | undefined): string => {
  const k = kind ? currentGameKind(kind) : null;
  return k ? ROOM_GAMES[k].name : "Game";
};

export const TABLE_SEATS = 40;
export const COUNT_MS = 3_000;
/** Playing again: a little longer, so nobody is pulled off the results. */
export const REMATCH_COUNT_MS = 5_000;
export const WRITE_MS = 90_000;
export const STATEMENT_MAX = 100;
export const WORD_MAX = 40;
export const GUESS_MAX = 60;
export const QUIZ_POINTS = 100;
export const SPEED_POINTS = 50;
export const TABLE_REACTIONS = ["😂", "👏", "😮", "🔥", "❤️"] as const;

// lobby: waiting to start. write: Two Truths only. count: 3, 2, 1.
// ask: a question is open. show: its answer. end: the result. closed: over.
export type TablePhase = "lobby" | "write" | "count" | "ask" | "show" | "end" | "closed";

export interface TablePlayer {
  id: string;
  name: string;
  score: number;
  /** Looking at the table right now. */
  here: boolean;
  /** Has answered this question (or handed in their statements). */
  done: boolean;
}

/** The open question, with nothing in it that gives the answer away. */
export type TableQuestion =
  | { type: "choice"; text: string; options: string[]; double: boolean }
  | { type: "sides"; a: string; b: string }
  | { type: "people"; text: string; candidates: { id: string; name: string }[] }
  | { type: "word"; text: string }
  | { type: "emoji"; emoji: string; hint: string; category: string }
  | { type: "statements"; authorId: string; authorName: string; statements: string[] };

/** The answer, once it's time. `picks` are player ids. */
export type TableResult =
  | { type: "choice"; correct: number; picks: string[][]; gained: Record<string, number> }
  | { type: "sides"; a: string[]; b: string[] }
  | { type: "people"; votes: { id: string; name: string; n: number }[] }
  | { type: "word"; groups: { word: string; ids: string[] }[]; gained: Record<string, number> }
  | { type: "emoji"; answer: string; got: string[]; gained: Record<string, number> }
  | { type: "statements"; lie: number; picks: string[][]; gained: Record<string, number> };

export interface TableEnd {
  /** Scored games: everyone, best first. Ties share a place. */
  ranking: { id: string; name: string; score: number; place: number }[];
  /** Would You Rather: the person who picked most like you. */
  alike: { id: string; name: string; same: number; of: number } | null;
  /** Most Likely To: who took each title. */
  titles: { text: string; names: string[] }[];
}

export interface TableView {
  id: number;
  groupId: number;
  kind: RoomGameKind;
  phase: TablePhase;
  /** Pass back as ?since= to hear about the next change. */
  token: string;
  /** Server clock now, and when this phase began and ends (ms). */
  now: number;
  startsAt: number;
  endsAt: number | null;
  round: number;
  rounds: number;
  players: TablePlayer[];
  startedBy: string;
  /** Stopped for now, and by whom. */
  paused: { by: string } | null;
  me: { id: string; seated: boolean; full: boolean; answer: any; correct: boolean | null; score: number; wrote: boolean; canRun: boolean; canResume: boolean };
  question: TableQuestion | null;
  result: TableResult | null;
  end: TableEnd | null;
  /** Said in the lobby when a game couldn't go ahead, and when someone ended it. */
  notice: string | null;
  reactions: { key: string; name: string; r: string }[];
}

/** A table as the chat card, the room list and the games page show it. */
export interface TableCard {
  id: number | null;
  kind: RoomGameKind | null;
  open: boolean;
  playing: number;
  startedByName: string | null;
  /** "Question 3 of 7", "Waiting to start". */
  status: string;
  /** "Rudo won the Quiz with 640." */
  last: string | null;
  /** The viewer started it, or runs the room. */
  canEnd: boolean;
}

export interface DailyBoardRow { id: string; name: string; points: number; place: number }
export interface DailyQuizView {
  day: string;
  total: number;
  answered: number;
  done: boolean;
  points: number;
  streak: number;
  /** Right or wrong, per question answered so far. */
  marks: boolean[];
  /** Members of this room who have finished today, best first. */
  board: DailyBoardRow[];
}
export interface DailyQuestion { index: number; total: number; text: string; options: string[]; now: number; startsAt: number; endsAt: number }
export interface DailyAnswer { correct: number; points: number; total: number; done: boolean }

export interface GamesHub {
  table: TableCard | null;
  /** People in the room's chat or at its table right now, you included. */
  hereNow: number;
  daily: DailyQuizView;
  week: DailyBoardRow[];
  /** Why you can't open a table here, or null. */
  cantPlay: string | null;
}
export const DAILY_QUESTIONS = 5;
export const DAILY_ASK_MS = 15_000;
