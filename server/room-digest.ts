// The weekly Lounge digest: one push on Sunday evening (Harare time) for
// people whose rooms moved on without them. It says what they missed
// (the busiest room, mentions, hangouts coming up), and goes only when
// there is something worth coming back for: at least DIGEST_MIN_UNREAD
// unread messages, a mention, or a hangout this week. Rooms they muted and
// event rooms don't count. Once a week at most (push dedupe key).
import { sql } from "drizzle-orm";
import { db } from "./db";
import { notify } from "./push";

export const DIGEST_MIN_UNREAD = 5;
/** Sunday, from 17:00 Harare time, for the rest of the evening's sweeps. */
const DIGEST_DAY = 0;
const DIGEST_HOUR = 17;
const WEEK_MS = 7 * 24 * 3600e3;

export interface RoomDigestRoom { groupId: number; name: string; unread: number; mentions: number; hangouts: number; nextHangout: string | null }
export interface RoomDigest { userId: string; title: string; body: string; url: string }

const harare = (d: Date) => new Date(d.getTime() + 2 * 3600e3); // UTC+2, no daylight saving
/** The Sunday (Harare date) this week's digest belongs to, e.g. "2026-12-20". */
export const digestWeek = (now: Date) => {
  const h = harare(now);
  const sunday = new Date(h.getTime() - h.getUTCDay() * 86400e3);
  return sunday.toISOString().slice(0, 10);
};
export const isDigestTime = (now: Date) => {
  const h = harare(now);
  return h.getUTCDay() === DIGEST_DAY && h.getUTCHours() >= DIGEST_HOUR && h.getUTCHours() < 21;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Turns one member's rooms into the push, or null when there's nothing worth it. */
export function composeDigest(userId: string, rooms: RoomDigestRoom[]): RoomDigest | null {
  const unread = rooms.reduce((a, r) => a + r.unread, 0);
  const mentions = rooms.reduce((a, r) => a + r.mentions, 0);
  const hangouts = rooms.reduce((a, r) => a + r.hangouts, 0);
  if (unread < DIGEST_MIN_UNREAD && !mentions && !hangouts) return null;
  // The room to open: where you were mentioned, else a hangout, else the busiest.
  const top = [...rooms].sort((a, b) => b.mentions - a.mentions || b.hangouts - a.hangouts || b.unread - a.unread)[0];
  const parts: string[] = [];
  if (mentions) parts.push(`You were mentioned ${mentions === 1 ? "once" : mentions === 2 ? "twice" : `${mentions} times`}.`);
  const busiest = [...rooms].sort((a, b) => b.unread - a.unread)[0];
  if (busiest.unread) {
    const others = rooms.filter((r) => r.unread && r.groupId !== busiest.groupId).length;
    parts.push(`${busiest.name}: ${plural(busiest.unread, "new message")}${others ? `, and ${plural(others, "more room")}` : ""}.`);
  }
  const withHangout = rooms.find((r) => r.nextHangout);
  if (withHangout) parts.push(`${hangouts === 1 ? "A hangout" : plural(hangouts, "hangout")} coming up: ${withHangout.nextHangout}.`);
  return {
    userId,
    title: mentions ? "People asked for you in the Lounge" : "This week in your rooms",
    body: parts.join(" "),
    url: rooms.length === 1 || mentions || hangouts ? `/lounge/group/${top.groupId}` : "/lounge",
  };
}

/** Every member's digest for the week ending now. */
export async function buildDigests(now = new Date()): Promise<RoomDigest[]> {
  const since = new Date(now.getTime() - WEEK_MS);
  const until = new Date(now.getTime() + WEEK_MS);
  const rows = (await db.execute(sql`
    select gm.user_id as "userId", g.id as "groupId", g.name as name,
      count(m.id)::int as unread,
      count(m.id) filter (where
        (length(replace(coalesce(gm.nickname, ''), ' ', '')) > 0 and m.content ilike '%@' || replace(gm.nickname, ' ', '') || '%')
        or m.reply_to_message_id in (select id from group_messages mine where mine.group_id = g.id and mine.user_id = gm.user_id)
      )::int as mentions,
      (select count(*)::int from room_hangouts h where h.group_id = g.id and h.status = 'planned' and h.starts_at > ${now} and h.starts_at < ${until}) as hangouts,
      (select h.place || ', ' || to_char(h.starts_at + interval '2 hours', 'Dy HH24:MI') from room_hangouts h
        where h.group_id = g.id and h.status = 'planned' and h.starts_at > ${now} and h.starts_at < ${until}
        order by h.starts_at limit 1) as "nextHangout"
    from group_members gm
    join groups g on g.id = gm.group_id and coalesce(g.is_event_chat, false) = false
    left join group_messages m on m.group_id = gm.group_id
      and m.created_at > ${since} and m.user_id <> gm.user_id
      and m.created_at >= coalesce(gm.joined_at, '-infinity'::timestamp)
      and m.content_type <> 'system'
      and coalesce(m.is_deleted_by_admin, false) = false and coalesce(m.deleted_for_everyone, false) = false
      and (gm.last_seen_message_id is null or m.id > gm.last_seen_message_id)
    where coalesce(gm.is_muted, false) = false
    group by gm.user_id, g.id, g.name, gm.nickname
  `)) as any;
  const list: any[] = Array.isArray(rows) ? rows : rows.rows ?? [];
  const byUser = new Map<string, RoomDigestRoom[]>();
  for (const r of list) {
    const room: RoomDigestRoom = {
      groupId: Number(r.groupId), name: r.name, unread: Number(r.unread) || 0, mentions: Number(r.mentions) || 0,
      hangouts: Number(r.hangouts) || 0, nextHangout: r.nextHangout ?? null,
    };
    byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), room]);
  }
  const out: RoomDigest[] = [];
  for (const [userId, rooms] of Array.from(byUser.entries())) {
    const d = composeDigest(userId, rooms);
    if (d) out.push(d);
  }
  return out;
}

/** Sends this week's digests, once each. Returns how many were handed to push. */
export async function runRoomDigest(now = new Date(), force = false): Promise<number> {
  if (!force && !isDigestTime(now)) return 0;
  const week = digestWeek(now);
  const digests = await buildDigests(now);
  for (const d of digests) {
    await notify(d.userId, "lounge", { type: "lounge_digest", title: d.title, body: d.body, url: d.url, tag: "lounge-digest" }, { dedupeKey: `lounge-digest-${week}`, now })
      .catch((e) => console.error("[room-digest] push failed:", e));
  }
  return digests.length;
}

let timer: NodeJS.Timeout | null = null;
export function startRoomDigest(): void {
  if (timer) return;
  const tick = () => runRoomDigest().catch((e) => console.error("[room-digest] sweep failed:", e));
  setTimeout(tick, 90_000);
  timer = setInterval(tick, 30 * 60_000);
}
