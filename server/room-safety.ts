// Keeping rooms safe without a moderator watching every minute.
//
// Filters, set by a room's admins (owners and admins are never filtered):
//   - links from new members: someone in the room less than a day can't
//     post links (Destira's own links are fine). On by default.
//   - blocked words: up to ROOM_BLOCKED_WORDS_MAX words or phrases the room
//     doesn't allow, matched as whole words, ignoring case.
// Reports: when a member reports a room message (POST /api/users/:id/report
// with group_message evidence) the room's admins get it in their queue as
// well as the console. Reports from ROOM_AUTO_HIDE_REPORTS different people
// hide the message until an admin keeps or removes it.
//   GET  /api/groups/:id/safety                 the filters (admins)
//   PUT  /api/groups/:id/safety                 { linksFromNew?, words? } admins
//   GET  /api/groups/:id/reports                open reports (admins)
//   POST /api/groups/:id/reports/:messageId     { action: "remove" | "keep" } admins
import type { Express, Request, Response } from "express";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "./db";
import { groupMembers, groupMessages, groupModerationLogs, groups, roomReports, roomSafety, type Group, type GroupMember } from "@shared/schema";
import {
  ROOM_AUTO_HIDE_REASON, ROOM_AUTO_HIDE_REPORTS, ROOM_BLOCKED_WORD_MAX, ROOM_BLOCKED_WORDS_MAX, ROOM_NEW_LINK_HOURS,
  type RoomReport, type RoomSafetySettings,
} from "@shared/lounge";
import { notify } from "./push";

const isMod = (role: string | null | undefined) => role === "owner" || role === "admin";

export async function ensureRoomSafetySchema(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS room_safety (
    group_id integer PRIMARY KEY REFERENCES groups(id),
    links_from_new boolean NOT NULL DEFAULT true,
    blocked_words text[] NOT NULL DEFAULT '{}',
    updated_at timestamp DEFAULT now()
  )`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS room_reports (
    id serial PRIMARY KEY,
    group_id integer NOT NULL REFERENCES groups(id),
    message_id integer NOT NULL REFERENCES group_messages(id),
    reporter_id varchar NOT NULL REFERENCES users(id),
    subject_id varchar NOT NULL REFERENCES users(id),
    reason text,
    status text NOT NULL DEFAULT 'open',
    hidden_content text,
    resolved_by varchar,
    resolved_at timestamp,
    created_at timestamp NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS room_reports_pair_idx ON room_reports (message_id, reporter_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS room_reports_group_status_idx ON room_reports (group_id, status)`);
}

// ── filters ────────────────────────────────────────────────────────────

const LINK_RE = /(https?:\/\/|www\.|\bwa\.me\/|\bt\.me\/|chat\.whatsapp\.com|\b[a-z0-9-]{2,}\.(com|co\.zw|co\.za|net|org|io|me|ly|link|xyz|app|info|biz|site|online|shop)\b)/i;
const OWN_LINK_RE = /(^|[\s(])(https?:\/\/)?(www\.)?destira\.date(\/\S*)?/gi;
/** A link to anywhere but Destira itself. */
export const hasOutsideLink = (text: string) => LINK_RE.test(text.replace(OWN_LINK_RE, " "));

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The first blocked word or phrase the text contains, as a whole word. */
export function blockedWordIn(text: string, words: string[]): string | null {
  const t = text.normalize("NFKC");
  for (const w of words) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escape(w).replace(/\s+/g, "\\s+")}($|[^\\p{L}\\p{N}])`, "iu");
    if (re.test(t)) return w;
  }
  return null;
}

export function cleanWords(input: unknown): string[] {
  const list = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[,\n]/) : [];
  const out: string[] = [];
  for (const raw of list) {
    const w = String(raw ?? "").replace(/\s+/g, " ").trim().toLowerCase().slice(0, ROOM_BLOCKED_WORD_MAX);
    if (w.length >= 2 && !out.includes(w)) out.push(w);
    if (out.length >= ROOM_BLOCKED_WORDS_MAX) break;
  }
  return out;
}

export async function roomSafetyFor(groupId: number): Promise<RoomSafetySettings> {
  const [row] = await db.select().from(roomSafety).where(eq(roomSafety.groupId, groupId));
  return { linksFromNew: row?.linksFromNew ?? true, words: row?.blockedWords ?? [] };
}

/**
 * Why this text can't go into the room, or null. Owners and admins pass.
 * Used for messages, edits and hangout plans.
 */
export async function filterReason(groupId: number, m: GroupMember, text: string | null | undefined, now = Date.now()): Promise<string | null> {
  if (isMod(m.role) || !text || !text.trim()) return null;
  const s = await roomSafetyFor(groupId);
  if (s.words.length && blockedWordIn(text, s.words)) return "That has a word this room doesn't allow. Try saying it another way.";
  if (s.linksFromNew && hasOutsideLink(text)) {
    const joined = m.joinedAt ? new Date(m.joinedAt).getTime() : 0;
    if (now - joined < ROOM_NEW_LINK_HOURS * 3600e3) return "New members can share links after their first day in the room.";
  }
  return null;
}

/** In a route: true when it answered with a 422 because a filter caught the text. */
export async function denyIfFiltered(res: Response, groupId: number, m: GroupMember, text: unknown): Promise<boolean> {
  const why = await filterReason(groupId, m, typeof text === "string" ? text : null);
  if (!why) return false;
  res.status(422).json({ code: "filtered", message: why });
  return true;
}

// ── reports ────────────────────────────────────────────────────────────

/**
 * A member reported a room message: it goes in that room's queue. The first
 * report tells the room's admins; enough different reporters hide it.
 */
export async function recordRoomReport(reporterId: string, messageId: number, reason: string | null): Promise<"recorded" | "hidden" | "skipped"> {
  if (!Number.isFinite(messageId)) return "skipped";
  const [msg] = await db.select().from(groupMessages).where(eq(groupMessages.id, messageId));
  if (!msg || msg.userId === reporterId || msg.deletedForEveryone) return "skipped";
  const [reporter] = await db.select({ id: groupMembers.id }).from(groupMembers)
    .where(and(eq(groupMembers.groupId, msg.groupId), eq(groupMembers.userId, reporterId)));
  if (!reporter) return "skipped";
  const added = await db.insert(roomReports).values({ groupId: msg.groupId, messageId, reporterId, subjectId: msg.userId, reason: reason?.slice(0, 300) || null })
    .onConflictDoNothing().returning({ id: roomReports.id });
  if (!added.length) return "skipped";

  const open = await db.select({ id: roomReports.id }).from(roomReports)
    .where(and(eq(roomReports.messageId, messageId), eq(roomReports.status, "open")));
  const [room] = await db.select().from(groups).where(eq(groups.id, msg.groupId));
  if (open.length === 1 && room) {
    const mods = await db.select({ userId: groupMembers.userId }).from(groupMembers)
      .where(and(eq(groupMembers.groupId, msg.groupId), inArray(groupMembers.role, ["owner", "admin"])));
    for (const mod of mods.filter((x) => x.userId !== msg.userId)) {
      notify(mod.userId, "lounge", {
        type: "room_report",
        title: `A message in ${room.name} was reported`,
        body: "Have a look and keep it or remove it.",
        url: `/lounge/group/${msg.groupId}/settings#reports`,
        tag: `room-reports-${msg.groupId}`,
      }).catch(() => {});
    }
  }
  if (open.length >= ROOM_AUTO_HIDE_REPORTS && !msg.isDeletedByAdmin) {
    const [author] = await db.select({ role: groupMembers.role }).from(groupMembers)
      .where(and(eq(groupMembers.groupId, msg.groupId), eq(groupMembers.userId, msg.userId)));
    if (isMod(author?.role)) return "recorded"; // an admin's message waits for the owner or the console
    const hid = await db.update(groupMessages)
      .set({ isDeletedByAdmin: true, content: "[Message deleted by admin]", removedReason: ROOM_AUTO_HIDE_REASON })
      .where(and(eq(groupMessages.id, messageId), eq(groupMessages.isDeletedByAdmin, false))).returning({ id: groupMessages.id });
    if (hid.length) {
      await db.update(roomReports).set({ hiddenContent: msg.content }).where(eq(roomReports.messageId, messageId));
      await db.insert(groupModerationLogs).values({ groupId: msg.groupId, messageId, userId: msg.userId, action: "message_hidden_by_reports", reason: `${open.length} reports` });
      return "hidden";
    }
  }
  return "recorded";
}

export async function openRoomReports(groupId: number): Promise<RoomReport[]> {
  const rows = await db.select({
    messageId: roomReports.messageId, reason: roomReports.reason, createdAt: roomReports.createdAt, hiddenContent: roomReports.hiddenContent,
    content: groupMessages.content, contentType: groupMessages.contentType, nickname: groupMessages.nickname, authorId: groupMessages.userId,
    hidden: groupMessages.isDeletedByAdmin, sentAt: groupMessages.createdAt,
  }).from(roomReports)
    .innerJoin(groupMessages, eq(groupMessages.id, roomReports.messageId))
    .where(and(eq(roomReports.groupId, groupId), eq(roomReports.status, "open")))
    .orderBy(asc(roomReports.createdAt));
  const by = new Map<number, RoomReport>();
  for (const r of rows) {
    const cur = by.get(r.messageId);
    if (cur) {
      cur.reports++;
      if (r.reason && cur.reasons.length < 5 && !cur.reasons.includes(r.reason)) cur.reasons.push(r.reason);
      continue;
    }
    by.set(r.messageId, {
      messageId: r.messageId,
      authorId: r.authorId,
      authorName: r.nickname || "A member",
      content: r.hidden ? r.hiddenContent ?? "(removed)" : r.content,
      contentType: r.contentType,
      sentAt: r.sentAt ? new Date(r.sentAt).toISOString() : null,
      firstReportedAt: new Date(r.createdAt).toISOString(),
      reports: 1,
      reasons: r.reason ? [r.reason] : [],
      hidden: !!r.hidden,
    });
  }
  return Array.from(by.values());
}

type Fail = { error: number; message: string };

export async function resolveRoomReport(group: Group, me: GroupMember, messageId: number, action: "remove" | "keep"): Promise<{ ok: true } | Fail> {
  const reports = await db.select().from(roomReports)
    .where(and(eq(roomReports.groupId, group.id), eq(roomReports.messageId, messageId), eq(roomReports.status, "open")));
  if (!reports.length) return { error: 404, message: "Nothing open for that message" };
  const [msg] = await db.select().from(groupMessages).where(eq(groupMessages.id, messageId));
  if (!msg) return { error: 404, message: "Message not found" };
  const [author] = await db.select({ role: groupMembers.role }).from(groupMembers)
    .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, msg.userId)));
  if (isMod(author?.role) && me.role !== "owner") return { error: 403, message: "Only the owner can decide on an admin's message" };
  const autoHidden = msg.isDeletedByAdmin && msg.removedReason === ROOM_AUTO_HIDE_REASON;
  const hiddenContent = reports.find((r) => r.hiddenContent)?.hiddenContent ?? null;

  if (action === "keep") {
    if (autoHidden && hiddenContent != null) {
      await db.update(groupMessages).set({ isDeletedByAdmin: false, content: hiddenContent, removedReason: null }).where(eq(groupMessages.id, messageId));
    }
  } else if (!msg.isDeletedByAdmin || autoHidden) {
    await db.update(groupMessages).set({
      isDeletedByAdmin: true, content: "[Message deleted by admin]", removedReason: "Removed after a report",
      originalContent: msg.originalContent ?? hiddenContent ?? msg.content,
    }).where(eq(groupMessages.id, messageId));
    if (msg.userId !== me.userId) {
      notify(msg.userId, "lounge", {
        type: "lounge_removed",
        title: `A moderator removed your message in ${group.name}`,
        body: "Reason: removed after a report",
        url: `/lounge/group/${group.id}`,
        tag: `lounge-${group.id}`,
      }).catch(() => {});
    }
  }
  await db.update(roomReports).set({ status: action === "keep" ? "kept" : "removed", resolvedBy: me.userId, resolvedAt: new Date() })
    .where(and(eq(roomReports.messageId, messageId), eq(roomReports.status, "open")));
  await db.insert(groupModerationLogs).values({
    groupId: group.id, messageId, userId: msg.userId, action: action === "keep" ? "report_kept" : "report_removed", moderatedBy: me.userId,
  });
  return { ok: true };
}

// ── routes ─────────────────────────────────────────────────────────────

export function registerRoomSafetyRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  ensureRoomSafetySchema().catch((e) => console.error("[room-safety] schema check failed:", e));
  const asMod = async (req: Request, res: Response) => {
    const userId = getUserId(req);
    if (!userId) { res.sendStatus(401); return null; }
    const groupId = Number.parseInt(String(req.params.id), 10);
    const [group] = await db.select().from(groups).where(eq(groups.id, groupId));
    const [me] = group ? await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId))) : [];
    if (!group || !me) { res.sendStatus(404); return null; }
    if (!isMod(me.role)) { res.status(403).json({ message: "Only the room's admins can do that" }); return null; }
    return { group, me };
  };
  const guard = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try { await fn(req, res); } catch (e) { console.error("[room-safety]", e); if (!res.headersSent) res.status(500).json({ message: "Something went wrong" }); }
  };

  app.get("/api/groups/:id/safety", guard(async (req, res) => {
    const r = await asMod(req, res);
    if (r) res.json(await roomSafetyFor(r.group.id));
  }));

  app.put("/api/groups/:id/safety", guard(async (req, res) => {
    const r = await asMod(req, res);
    if (!r) return;
    const cur = await roomSafetyFor(r.group.id);
    const next: RoomSafetySettings = {
      linksFromNew: typeof req.body?.linksFromNew === "boolean" ? req.body.linksFromNew : cur.linksFromNew,
      words: req.body?.words !== undefined ? cleanWords(req.body.words) : cur.words,
    };
    await db.insert(roomSafety).values({ groupId: r.group.id, linksFromNew: next.linksFromNew, blockedWords: next.words, updatedAt: new Date() })
      .onConflictDoUpdate({ target: roomSafety.groupId, set: { linksFromNew: next.linksFromNew, blockedWords: next.words, updatedAt: new Date() } });
    await db.insert(groupModerationLogs).values({
      groupId: r.group.id, userId: r.me.userId, action: "filters_changed",
      reason: `links from new members ${next.linksFromNew ? "blocked" : "allowed"}; ${next.words.length} blocked words`, moderatedBy: r.me.userId,
    });
    res.json(next);
  }));

  app.get("/api/groups/:id/reports", guard(async (req, res) => {
    const r = await asMod(req, res);
    if (r) res.set("Cache-Control", "no-store").json(await openRoomReports(r.group.id));
  }));

  app.post("/api/groups/:id/reports/:messageId", guard(async (req, res) => {
    const r = await asMod(req, res);
    if (!r) return;
    const action = req.body?.action;
    if (action !== "remove" && action !== "keep") return res.status(400).json({ message: "Keep it or remove it" });
    const out = await resolveRoomReport(r.group, r.me, Number.parseInt(String(req.params.messageId), 10), action);
    if ("error" in out) return res.status(out.error).json({ message: out.message });
    res.json(out);
  }));
}
