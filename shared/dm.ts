// Direct-message extras shared by the server (server/dm-extras.ts) and the
// chat screen: reactions, edit and unsend, photos and voice notes.
import type { ChatGameView } from "./chats";
import type { DatePlanView } from "./date-plan";
import type { PostPlan } from "./plans";

/** Edit or unsend: only the sender, only this long after sending. */
export const DM_EDIT_WINDOW_MS = 10 * 60 * 1000;

/** The quick reactions, in the order the picker shows them. */
export const DM_REACTIONS = ["❤️", "😂", "😮", "😢", "🔥", "👍"] as const;

/** Voice notes stop recording here. */
export const VOICE_MAX_MS = 60 * 1000;
/** Opus at this rate is ~180 KB a minute: fine on a slow connection. */
export const VOICE_BITS_PER_SECOND = 24_000;
/** Upload caps (bytes). A voice note is well under this at the rate above. */
export const VOICE_MAX_BYTES = 1.5 * 1024 * 1024;
export const PHOTO_MAX_BYTES = 8 * 1024 * 1024;

export const DM_TEXT_MAX = 4000;

export type DmContentType = "text" | "photo" | "voice" | "date" | "invite" | "game";

/** What the chat gets for each message (never the stored key or original). */
export interface DmMessageView {
  id: number;
  matchId: number;
  senderId: string;
  content: string;
  contentType: DmContentType;
  createdAt: string;
  editedAt: string | null;
  unsentAt: string | null;
  clientId: string | null;
  isDeletedByAdmin: boolean | null;
  /** Photo or voice: can this viewer still load it from /api/dm/media/:id? */
  mediaAvailable: boolean;
  viewOnce: boolean;
  /** A view-once photo the recipient has opened. */
  viewed: boolean;
  durationMs: number | null;
  reactions: { userId: string; emoji: string }[];
  /** A "Let's meet" card (contentType date). */
  plan: DatePlanView | null;
  /** A plan they made together (contentType invite); null once it's over or called off. */
  invite: PostPlan | null;
  /** Five questions for two (contentType game). */
  game: ChatGameView | null;
  /** The message this one answers, as a short quote. */
  replyTo: DmReplyQuote | null;
}

/** What a reply shows of the message it answers. */
export interface DmReplyQuote {
  id: number;
  senderId: string;
  /** Text, or a label for a photo or voice note; empty once unsent. */
  preview: string;
  contentType: DmContentType;
  unsent: boolean;
}

/** The quote's line: what a reply shows of the message it answers. */
export function replyPreview(m: { content?: string | null; contentType?: string | null; unsent?: boolean }): string {
  if (m.unsent) return "Message unsent";
  if (m.contentType === "photo") return "Photo";
  if (m.contentType === "voice") return "Voice note";
  if (m.contentType === "date") return "Let's meet";
  const t = (m.content ?? "").trim().replace(/\s+/g, " ");
  return t.length > 140 ? `${t.slice(0, 139)}…` : t;
}

export function canStillChange(createdAt: string | Date | null | undefined, now = Date.now()): boolean {
  if (!createdAt) return false;
  return now - new Date(createdAt).getTime() < DM_EDIT_WINDOW_MS;
}
