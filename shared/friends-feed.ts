// The Friends feed: posts, reactions, replies, polls, the question of the day
// and Friends pages. Rules and shapes shared by the server
// (server/friends/feed.ts, question.ts, pages.ts) and the screens.
//
// Friends is never romantic: no hearts, no ages, no dating details here.
import { PHONE_NUMBER } from "./safety";

export const POST_MAX = 500;
export const COMMENT_MAX = 300;
export const POST_PHOTOS_MAX = 4;
export const POLL_OPTIONS_MIN = 2;
export const POLL_OPTIONS_MAX = 4;
export const POLL_OPTION_MAX = 60;
export const POSTS_PER_DAY = 10;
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
  createdAt: string;
  isMine: boolean;
  /** Only the writer is ever sent a hidden post: it's waiting for the team. */
  hidden: boolean;
}

export interface FriendCommentView {
  id: number;
  author: FriendPerson;
  body: string;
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
  sameAnswers: { text: string; answer: string }[];
  mutuals: { people: FriendPerson[]; total: number };
  relation: Relation;
  matchId: number | null;
}

/** Tidy what someone typed: no runs of blank lines, no stray spaces. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
}

const CONTACT_ASK = /\b(my number is|call me on|text me on|inbox me on|add me on|whats ?app me|app me on|wa\.me|t\.me)\b/i;
const MONEY_ASK =
  /\b(send|lend|loan|eco ?cash|top up|top) me\b[^.!?\n]{0,40}(\$\s?\d+|\b(money|cash|airtime|bundles|usd|dollars|bucks|rand|mari)\b)|\b(nditumire(i|wo)?|ndikweretese(i|wo)?)\b[^.!?\n]{0,30}\b(mari|money|airtime|ecocash|bundles)\b/i;

/**
 * Why this can't be posted where everyone can read it, or null if it can.
 * Narrow on purpose: joking about being broke or about WhatsApp is fine.
 */
export function publicTextProblem(text: string): string | null {
  if (PHONE_NUMBER.test(text) || CONTACT_ASK.test(text)) {
    return "Keep numbers out of public posts. Wave at each other, then share it in your chat.";
  }
  if (MONEY_ASK.test(text)) return "Asking for money isn't allowed on Destira.";
  return null;
}

/** "12" or "34%": counts while a question is young, percentages after. */
export function splitLabel(n: number, total: number): string {
  if (total < PERCENT_FROM) return String(n);
  return `${Math.round((n / total) * 100)}%`;
}
