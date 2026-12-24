// The Friends feed: posts, reactions, replies, polls, the question of the day
// and Friends pages. Rules and shapes shared by the server
// (server/friends/feed.ts, question.ts, pages.ts) and the screens.
//
// Friends is never romantic: no hearts, no ages, no dating details here.
import type { PostPlan } from "./plans";
import { PHONE_NUMBER } from "./safety";

export const POST_MAX = 500;
export const COMMENT_MAX = 300;
export const POST_PHOTOS_MAX = 4;
export const POLL_OPTIONS_MIN = 2;
export const POLL_OPTIONS_MAX = 4;
export const POLL_OPTION_MAX = 60;
export const POSTS_PER_DAY = 10;
export const VOICE_POST_MAX_MS = 30_000;
/** Bars in a voice post's waveform, each 0 to 100. */
export const VOICE_BARS = 40;
/** A post can be changed this long after it goes up. */
export const POST_EDIT_MINUTES = 15;
export const FEED_PAGE = 15;
export const LINE_MAX = 80;
/** This many different people reporting a post or reply hides it until the team looks. */
export const REPORTS_TO_HIDE = 3;
/** Below this many answers a split is shown as counts; a percentage of 3 people says nothing. */
export const PERCENT_FROM = 10;

export const REACTIONS = [
  { value: "haha", label: "Haha" },
  { value: "same", label: "Same" },
  { value: "bigup", label: "Big up" },
] as const;
export type Reaction = (typeof REACTIONS)[number]["value"];
export const isReaction = (v: unknown): v is Reaction => REACTIONS.some((r) => r.value === v);

export const AUDIENCES = [
  { value: "everyone", label: "Everyone in Friends" },
  { value: "friends", label: "My friends" },
] as const;
export type Audience = (typeof AUDIENCES)[number]["value"];

/** Two taps: Report, then one of these. Categories from shared/admin.ts. */
export const POST_REPORT_REASONS = [
  { value: "harassment", label: "Harassment or hate" },
  { value: "inappropriate_content", label: "Nudity or something disturbing" },
  { value: "scam_or_financial", label: "Asking for money" },
  { value: "safety_escalation", label: "Someone may be in danger" },
  { value: "spam", label: "Spam or advertising" },
  { value: "other", label: "Something else" },
] as const;

export const WAVE_MAX = 140;
export const WAVES_PER_DAY = 20;
/** A wave nobody answered can be sent again after this long. */
export const WAVE_AGAIN_DAYS = 30;

/** Things to finish on your own Friends page. Pick up to PROMPTS_MAX. */
export const PAGE_PROMPTS = [
  { key: "ask", label: "Ask me about", example: "The time I got lost in Nyanga" },
  { key: "saturday", label: "My Saturday usually looks like", example: "Market early, football late" },
  { key: "always", label: "I'm always up for", example: "A road trip with no plan" },
  { key: "area", label: "The best thing about my area", example: "The lady who sells roasted mealies" },
  { key: "argue", label: "I'll argue all day about", example: "Which school had the best sports days" },
  { key: "learning", label: "I'm trying to get better at", example: "Making sadza without lumps" },
  { key: "group", label: "In my group of friends, I'm the one who", example: "Books the place and is still late" },
] as const;
export const PROMPTS_MAX = 3;
export const PROMPT_MAX = 140;
export const promptLabel = (key: string) => PAGE_PROMPTS.find((p) => p.key === key)?.label ?? "";

/** What you'd say yes to. Plain things people here do together. */
export const UP_FOR = [
  { value: "coffee", label: "Coffee" },
  { value: "braai", label: "A braai" },
  { value: "food", label: "Trying new food" },
  { value: "walks", label: "Walks and hikes" },
  { value: "football", label: "Watching football" },
  { value: "sport", label: "Playing sport" },
  { value: "gym", label: "Gym or running" },
  { value: "music", label: "Live music" },
  { value: "movies", label: "Movies" },
  { value: "games", label: "Games night" },
  { value: "church", label: "Church things" },
  { value: "trips", label: "Road trips" },
  { value: "business", label: "Talking business" },
] as const;
export const UP_FOR_MAX = 5;
export const upForLabel = (value: string) => UP_FOR.find((u) => u.value === value)?.label ?? "";

/** What a wave can answer. The server looks the words up itself. */
export const WAVE_KINDS = ["line", "prompt", "answer", "post", "photo", "up_for"] as const;
export type WaveKind = (typeof WAVE_KINDS)[number];
/** `id`: the prompt's key, the question's day, the post's number or the up-for value. */
export interface WaveAbout { kind: WaveKind; id?: string | number }
/** Something of theirs, as the wave sheet shows it. */
export interface WaveTopic extends WaveAbout { label: string; text: string; photo?: string }

/** A wave as the person who got it reads it. */
export interface WaveNote { id: number; body: string | null; about: string | null; at: string }

const QUICK: Record<WaveKind | "none", readonly string[]> = {
  line: ["Same here", "I need to hear more", "We'd get on"],
  prompt: ["Okay, tell me everything", "Count me in", "I have questions"],
  answer: ["Finally, someone who gets it", "Knew it wasn't just me", "Come and tell my friends"],
  post: ["This made me laugh", "Too true", "I need the full story"],
  photo: ["Where is this?", "Looks like a good day", "Take me next time"],
  up_for: ["I'm in, when?", "I know a good spot", "Me too, let's plan it"],
  none: ["Hey, how's your week?", "What are you up to this weekend?"],
};
export const quickReplies = (kind: WaveKind | null) => QUICK[kind ?? "none"];
export const WAVE_BACK_REPLIES = ["Hey, good to meet you", "Ha, let's talk", "What are you up to this weekend?"] as const;

export interface FriendPerson {
  userId: string;
  name: string;
  area: string | null;
  photoUrl: string | null;
  isVerified: boolean;
}

export type Relation = "self" | "none" | "waved" | "waved_at_you" | "friends";

export interface PostPhoto {
  url: string;
  thumb: string;
  width: number;
  height: number;
}

export interface FriendPostView {
  id: number;
  author: FriendPerson;
  /** Where the reader stands with the writer: decides if there's a Wave button. */
  relation: Relation;
  body: string;
  photos: PostPhoto[];
  audience: Audience;
  /** The daily question this post answers, as it read that day. */
  question: { text: string; answer: string } | null;
  poll: { options: string[]; mine: number | null; /** null until you vote (or it's yours). */ counts: number[] | null } | null;
  reactions: Record<Reaction, number>;
  myReaction: Reaction | null;
  comments: number;
  /** One reply to show under it: the latest from a friend, or else the first. */
  topReply: FriendCommentView | null;
  voice: { url: string; durationMs: number; peaks: number[] } | null;
  /** The photo theme it was posted for, as it's shown. */
  theme: string | null;
  /** The plan someone made from it, if you can see that plan. */
  plan: PostPlan | null;
  /** Mine or a friend's, with no plan yet: "Make it a plan". */
  canPlan: boolean;
  /** Their first post, while it's new. */
  isFirst: boolean;
  edited: boolean;
  /** Mine only: when it locks. */
  editableUntil: string | null;
  createdAt: string;
  isMine: boolean;
  /** Only the writer is ever sent a hidden post: it's waiting for the team. */
  hidden: boolean;
}

export interface FriendCommentView {
  id: number;
  author: FriendPerson;
  body: string;
  /** Who it answers, when that isn't simply the post. */
  to: { userId: string; name: string } | null;
  createdAt: string;
  isMine: boolean;
  /** Mine, or on my post. */
  canRemove: boolean;
}

export interface FeedPage {
  posts: FriendPostView[];
  /** Ask for posts before this id, or null when that's all of them. */
  next: number | null;
}

export interface ReactorView { person: FriendPerson; kind: Reaction }

/** Something true right now, worth a tap. */
export interface TodayTile {
  key: string;
  kind: "fireside" | "plan" | "event" | "room" | "game" | "free";
  title: string;
  /** Plans and events. */
  startsAt: string | null;
  /** Rooms: how many people wrote in the last hour. Games: how many are playing. */
  people: number | null;
  /** Words of its own, when the time or a count wouldn't say it. */
  note?: string;
  href: string;
}
export interface TodayView {
  tiles: TodayTile[];
  theme: { key: string; title: string; ask: string; posted: boolean; photos: { postId: number; thumb: string; name: string }[] } | null;
}

export interface QuestionView {
  day: string;
  text: string;
  choices: string[];
  mine: number | null;
  /** Everyone's answers, only once you've answered. */
  counts: number[] | null;
  same: FriendPerson[];
  yesterday: { text: string; top: string; count: number; total: number } | null;
}

export interface FriendPageView {
  person: FriendPerson;
  line: string | null;
  taken: boolean;
  interests: string[];
  shared: string[];
  sameAnswers: { day: string; text: string; answer: string }[];
  mutuals: { people: FriendPerson[]; total: number };
  relation: Relation;
  matchId: number | null;
  cover: PostPhoto | null;
  prompts: { key: string; text: string }[];
  upFor: string[];
  sharedUpFor: string[];
  /** Circles and rooms you're both in. */
  together: string[];
  /** From their posts you're allowed to see, newest first. */
  photos: (PostPhoto & { postId: number })[];
  latestPost: { id: number; text: string } | null;
  vouches: { id: number; from: { userId: string; name: string; photoUrl: string | null }; body: string; metLabel: string }[];
  met: { tables: number; plans: number; circles: number };
  /** Their wave to you, when it's still waiting for an answer. */
  wave: WaveNote | null;
}

/** Everything of theirs a wave could answer, best first. */
export function waveTopics(p: FriendPageView): WaveTopic[] {
  const out: WaveTopic[] = [];
  const same = p.sameAnswers[0];
  if (same) out.push({ kind: "answer", id: same.day, label: "You both said", text: same.answer });
  for (const x of p.prompts) out.push({ kind: "prompt", id: x.key, label: promptLabel(x.key), text: x.text });
  if (p.line) out.push({ kind: "line", label: "Their line", text: p.line });
  if (p.latestPost) out.push({ kind: "post", id: p.latestPost.id, label: "Their post", text: p.latestPost.text });
  if (p.photos[0]) out.push({ kind: "photo", id: p.photos[0].postId, label: "Their photo", text: "", photo: p.photos[0].thumb });
  const up = p.sharedUpFor[0] ?? p.upFor[0];
  if (up) out.push({ kind: "up_for", id: up, label: p.sharedUpFor.length ? "You're both up for" : "Up for", text: upForLabel(up) });
  return out;
}

/** One person on People, and the one reason they're there. */
export interface PersonCard extends FriendPerson {
  relation: Relation;
  reason: string | null;
  wave: WaveNote | null;
}
export interface PeopleRow { key: string; title: string; people: PersonCard[] }
export interface PeopleView {
  rows: PeopleRow[];
  /** Areas with someone in them right now. */
  areas: string[];
  /** Has given others something to wave at. */
  pageReady: boolean;
}

/** Tidy what someone typed: no runs of blank lines, no stray spaces. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
}

const CONTACT_ASK = /\b(my number is|call me on|text me on|inbox me on|add me on|whats ?app me|app me on|wa\.me|t\.me)\b/i;
const MONEY_ASK =
  /\b(send|lend|loan|eco ?cash|top up|top) me\b[^.!?\n]{0,40}(\$\s?\d+|\b(money|cash|airtime|bundles|usd|dollars|bucks|rand|mari)\b)|\b(nditumire(i|wo)?|ndikweretese(i|wo)?)\b[^.!?\n]{0,30}\b(mari|money|airtime|ecocash|bundles)\b/i;

/** A phone number (or asking for one), or asking for money. */
export const unsafeText = (text: string): "contact" | "money" | null =>
  PHONE_NUMBER.test(text) || CONTACT_ASK.test(text) ? "contact" : MONEY_ASK.test(text) ? "money" : null;

/**
 * Why this can't be posted where everyone can read it, or null if it can.
 * Narrow on purpose: joking about being broke or about WhatsApp is fine.
 */
export function publicTextProblem(text: string): string | null {
  const why = unsafeText(text);
  return why === "contact" ? "Keep numbers out of public posts. Wave at each other, then share it in your chat."
    : why ? "Asking for money isn't allowed on Destira." : null;
}

/** A voice post's waveform as sent by the phone, made safe to draw. */
export function cleanPeaks(raw: unknown): number[] {
  const list = Array.isArray(raw) ? raw.slice(0, VOICE_BARS) : [];
  return Array.from({ length: VOICE_BARS }, (_, i) => {
    const n = Math.round(Number(list[i]));
    return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
  });
}

/** "12" or "34%": counts while a question is young, percentages after. */
export function splitLabel(n: number, total: number): string {
  if (total < PERCENT_FROM) return String(n);
  return `${Math.round((n / total) * 100)}%`;
}
