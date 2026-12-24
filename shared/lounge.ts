// Lounge discovery and mentions (docs/destira-3-upgrade-prompt.md Part J).
// Topics a room can be about, how "@Name" handles are made, and what the
// discover endpoint returns. Shared so the server and the composer agree.

export const LOUNGE_TOPICS = [
  { key: "faith", label: "Faith", words: ["faith", "church", "christian", "muslim", "prayer", "bible", "gospel", "worship"] },
  { key: "fitness", label: "Fitness", words: ["fitness", "gym", "running", "run club", "workout", "hiking", "yoga", "football", "soccer"] },
  { key: "food", label: "Food", words: ["food", "braai", "cooking", "foodie", "restaurant", "baking", "coffee"] },
  { key: "music", label: "Music", words: ["music", "amapiano", "gospel music", "jazz", "dj", "concert", "sungura", "hip hop"] },
  { key: "business", label: "Business", words: ["business", "entrepreneur", "startup", "career", "money", "investing", "hustle"] },
  { key: "diaspora", label: "Diaspora", words: ["diaspora", "abroad", "uk", "south africa", "joburg", "johannesburg", "london", "usa", "canada", "australia"] },
] as const;
export type LoungeTopic = (typeof LOUNGE_TOPICS)[number]["key"];
export const LOUNGE_TOPIC_KEYS: readonly string[] = LOUNGE_TOPICS.map((t) => t.key);

/** A room's topics: the ones its owner picked (tags), or what its name and description plainly say. */
export function roomTopics(room: { categoryTags?: string[] | null; name?: string | null; description?: string | null }): LoungeTopic[] {
  const tags = (room.categoryTags ?? []).map((t) => t.toLowerCase());
  const picked = LOUNGE_TOPICS.filter((t) => tags.includes(t.key)).map((t) => t.key);
  if (picked.length) return picked;
  const text = ` ${(room.name ?? "")} ${(room.description ?? "")} `.toLowerCase();
  return LOUNGE_TOPICS.filter((t) => t.words.some((w) => new RegExp(`[^a-z]${w}[^a-z]`).test(text))).map((t) => t.key);
}

/** Same characters the chat renders in ember: "@Farai", "@CuriousPhoenix". */
export const MENTION_RE = /@([\p{L}\p{N}_.-]+)/gu;
/** A member's handle is their room name without spaces. */
export const mentionHandle = (nickname: string | null | undefined) => (nickname || "").replace(/\s+/g, "");
export function mentionedHandles(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of (text || "").matchAll(MENTION_RE)) out.add(m[1].replace(/[.-]+$/, "").toLowerCase());
  return out;
}
/** At most this many people are told about one message. */
export const MENTION_NOTIFY_MAX = 8;

/** Messages a room chat loads at a time: the newest page, then older pages as you scroll up. */
export const ROOM_PAGE_SIZE = 50;

/** A room message can be edited by its sender for this long. */
export const ROOM_EDIT_MINUTES = 15;
/** Pinned messages a room keeps; pinning another drops the oldest. */
export const ROOM_PIN_MAX = 3;
/** Presence: you count as "here" this long after the room last heard from you. */
export const PRESENCE_HERE_MS = 30_000;
/** How long one "I'm typing" lasts unless it's repeated. */
export const PRESENCE_TYPING_MS = 6_000;

export interface RoomPresence {
  /** People with the room open right now, you included. */
  here: number;
  /** Room names of the others typing right now. */
  typing: string[];
}
/** Messages shown to someone looking into an open room before joining. */
export const ROOM_PEEK_SIZE = 8;
export interface RoomPeekMessage {
  id: number;
  nickname: string | null;
  contentType: string;
  /** The words, or "Photo", "Voice note" and so on. */
  content: string;
  createdAt: string;
}
export interface RoomPin {
  messageId: number;
  content: string;
  contentType: string;
  nickname: string | null;
  pinnedAt: string;
}

/** A quiet room gets a question from Destira after this long with nobody talking... */
export const STARTER_QUIET_HOURS = 24;
/** ...but never more often than this. */
export const STARTER_GAP_HOURS = 48;
/** Rooms smaller than this are left alone (two people don't need prompting). */
export const STARTER_MIN_MEMBERS = 3;
/** Questions Destira asks quiet rooms, local ones first. */
export const ROOM_STARTERS: string[] = [
  "What's the best braai spot you know in your area?",
  "Sadza with what? Settle it once and for all.",
  "What song is on repeat for you this week?",
  "Best place in town for a first date, and why?",
  "What's one thing you'd show a visitor in your city?",
  "Weekend plans? Big, small or none at all?",
  "What's a local spot more people should know about?",
  "What's the best advice an elder ever gave you?",
  "Kombi, car or walking: how do you get around, and any stories?",
  "What are you looking forward to this month?",
];
/** Lines a new member can start with, so the first message is one tap away. */
export const FIRST_LINES = ["Hi everyone 👋", "Hey! I'm new here 🙂", "What's everyone up to today?"];
/** "Wave" at someone who just joined, for this long after they did. */
export const WAVE_WINDOW_DAYS = 3;
/** Message kinds that aren't people talking: they don't count as unread or as a room's latest message. */
export const NOTICE_KINDS = ["system"] as const;

/** "Farai is typing", "Farai and Tino are typing", "Several people are typing". */
export function typingLine(names: string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return "Several people are typing…";
}

export const TRENDING_DAYS = 7;
/** A room needs at least this many messages in the week to be "trending". */
export const TRENDING_MIN = 5;

export interface LoungeMatchRoom {
  groupId: number;
  people: { userId: string; name: string }[];
}
export interface LoungeTrending {
  groupId: number;
  messages: number;
}
export interface LoungeDiscover {
  trending: LoungeTrending[];
  matchRooms: LoungeMatchRoom[];
  /** groupId → topics, for every room in the list. */
  topics: Record<number, LoungeTopic[]>;
  /** The viewer's own area, first word of their location ("Borrowdale"), if any. */
  myArea: string | null;
  /** Up to 3 open rooms to join first, best first (not ones you're in). */
  forYou?: number[];
}

// Moderator tools (Part J, chunk 2).
export const SLOW_MODE_OPTIONS = [
  { seconds: 0, label: "Off" },
  { seconds: 10, label: "10 seconds" },
  { seconds: 30, label: "30 seconds" },
  { seconds: 60, label: "1 minute" },
  { seconds: 300, label: "5 minutes" },
  { seconds: 900, label: "15 minutes" },
] as const;
export const slowModeLabel = (s: number) => SLOW_MODE_OPTIONS.find((o) => o.seconds === s)?.label ?? `${s} seconds`;

export const MEMBER_MUTE_OPTIONS = [
  { minutes: 60, label: "1 hour" },
  { minutes: 24 * 60, label: "1 day" },
  { minutes: 7 * 24 * 60, label: "1 week" },
] as const;

export const REMOVE_REASONS = ["Off topic", "Rude or hurtful", "Spam or selling", "Someone's private information", "Against the room rules"] as const;
export const REMOVE_REASON_MAX = 120;

/** What the composer needs to know about posting in a room. */
export interface RoomPostingState {
  role: string;
  slowModeSeconds: number;
  /** Seconds until this member may send again under slow mode (0 = now). */
  waitSeconds: number;
  /** A moderator paused this member's posting until then. */
  mutedUntil: string | null;
  rulesText: string | null;
  /** False when the room has rules this member hasn't agreed to yet. */
  rulesAccepted: boolean;
  /** Whether they've ever said anything here (new members get suggested first lines). */
  hasPosted?: boolean;
}

// Game nights and voice notes (Part J, chunk 3).
export const GAME_NIGHT_MIN_LEAD_MS = 10 * 60_000;
export const GAME_NIGHT_MAX_AHEAD_MS = 30 * 24 * 3600e3;
export const GAME_NIGHT_REMIND_MS = 30 * 60_000;
export const GAME_NIGHT_UPCOMING_MAX = 3;
export const GAME_NIGHT_NOTE_MAX = 140;
/** A started game night stays "on now" in the room this long. */
export const GAME_NIGHT_ON_MS = 2 * 3600e3;

export interface GameNightView {
  id: number;
  kind: string;
  label: string;
  note: string | null;
  startsAt: string;
  status: "scheduled" | "starting" | "started" | "cancelled";
  gameId: number | null;
  hostName: string;
  going: number;
  imIn: boolean;
  canCancel: boolean;
}
export interface GameNightsForRoom {
  nights: GameNightView[];
  canSchedule: boolean;
  /** Games a night can be (the ones that need no setup). */
  kinds: { kind: string; label: string }[];
}

// Hangouts planned in a room (Phase 3: from room to real life).
export const HANGOUT_PLACE_MAX = 80;
export const HANGOUT_NOTE_MAX = 140;
/** At least an hour's notice, up to 30 days ahead. */
export const HANGOUT_MIN_LEAD_MS = 60 * 60_000;
export const HANGOUT_MAX_AHEAD_MS = 30 * 24 * 3600e3;
/** Planned hangouts a room can have coming up at once. */
export const HANGOUT_UPCOMING_MAX = 3;
/** Everyone who said "I'm in" gets a reminder this long before. */
export const HANGOUT_REMIND_MS = 2 * 3600e3;
/** After it starts, it stays at the top of the room as "on now" this long. */
export const HANGOUT_ON_MS = 3 * 3600e3;
/** A member is "new" in a room for this long after joining. */
export const ROOM_NEW_MEMBER_DAYS = 7;
/** "Who did you click with?" opens this long after a hangout starts, and stays open a week. */
export const HANGOUT_CLICKS_AFTER_MS = 2 * 3600e3;
export const HANGOUT_CLICKS_OPEN_MS = 7 * 24 * 3600e3;

export interface RoomHangout {
  id: number;
  /** The card in the chat that announced it. */
  messageId: number | null;
  place: string;
  area: string | null;
  note: string | null;
  startsAt: string;
  status: "planned" | "cancelled";
  hostName: string;
  isHost: boolean;
  going: number;
  /** Up to five of the names going, host first. */
  goingNames: string[];
  imIn: boolean;
  /** It has started and is still within HANGOUT_ON_MS. */
  onNow: boolean;
  /** Over (past HANGOUT_ON_MS): shown only on its chat card. */
  past: boolean;
  /** You were in, and "Who did you click with?" is open. */
  clicksOpen: boolean;
  canCancel: boolean;
}
export interface RoomHangoutsView {
  /** Upcoming and on now, soonest first, plus recent past and called-off ones (for their chat cards). */
  hangouts: RoomHangout[];
  canPlan: boolean;
  /** Why this member can't plan one right now, in their words. */
  cantPlanBecause: string | null;
}

/** "Host", "Admin" or "New" beside a name in the chat. */
export function memberBadge(role: string | null | undefined, joinedAt: string | Date | null | undefined, roomCreatedAt: string | Date | null | undefined, now = Date.now()): "Host" | "Admin" | "New" | null {
  if (role === "owner") return "Host";
  if (role === "admin") return "Admin";
  if (!joinedAt) return null;
  const joined = new Date(joinedAt).getTime();
  const week = ROOM_NEW_MEMBER_DAYS * 86400e3;
  // In a room that's itself new, everyone is new: say nothing.
  if (roomCreatedAt && joined - new Date(roomCreatedAt).getTime() < 86400e3) return null;
  return now - joined < week ? "New" : null;
}

// Room safety (server/room-safety.ts): filters admins set, and reports.
export const ROOM_BLOCKED_WORDS_MAX = 50;
export const ROOM_BLOCKED_WORD_MAX = 40;
/** New members can't post outside links for this long after joining (when the room has it on). */
export const ROOM_NEW_LINK_HOURS = 24;
/** Reports from this many different members hide a message until an admin decides. */
export const ROOM_AUTO_HIDE_REPORTS = 3;
export const ROOM_AUTO_HIDE_REASON = "Hidden after reports from members. A moderator will look at it.";

export interface RoomSafetySettings {
  /** New members (first day) can't post links to other sites. */
  linksFromNew: boolean;
  /** Words or phrases the room doesn't allow, lower case. */
  words: string[];
}
export interface RoomReport {
  messageId: number;
  authorId: string;
  authorName: string;
  /** What it said, even when it's hidden (admins only). */
  content: string;
  contentType: string;
  sentAt: string | null;
  firstReportedAt: string;
  /** How many members reported it. */
  reports: number;
  reasons: string[];
  /** Hidden from the room right now. */
  hidden: boolean;
}

/** Circles, Sunday Tables, plan chats and event chats exist only for the
 *  people in them: to anyone else they aren't there at all. */
export const isPeopleOnly = (g: { type: string; isEventChat: boolean | null }) =>
  !!g.isEventChat || g.type === "circle" || g.type === "table" || g.type === "plan";
