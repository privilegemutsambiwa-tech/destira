// Lounge rooms list extras (docs/destira-upgrade-prompt.md §7.13): who's in a
// room (a few faces for the avatar stack) and whether a game is live right
// now. Two batched queries for the whole list, never one per room.
//
// Faces follow the same rule as an event's "who's going": only members with
// a public profile and a photo, never anyone the viewer blocked or who
// blocked the viewer.
import { db } from "./db";
import { and, count, desc, eq, gt, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { blockedUsers, groupGameParticipants, groupGames, groupMembers, groupMessages, profiles } from "@shared/schema";

export interface RoomFace {
  id: string;
  name: string;
  avatarUrl: string;
}

export interface LiveGame {
  id: number;
  kind: string;
  playing: number;
}

export async function withRoomExtras<T extends { id: number }>(
  viewerId: string,
  rooms: T[],
): Promise<Array<T & { faces: RoomFace[]; liveGame: LiveGame | null }>> {
  if (rooms.length === 0) return [];
  const ids = rooms.map((r) => r.id);

  const [faceRows, blockedByViewer, blockedOfViewer, gameRows] = await Promise.all([
    db
      .select({ groupId: groupMembers.groupId, userId: groupMembers.userId, name: profiles.displayName, photo: profiles.coverPhotoUrl })
      .from(groupMembers)
      .innerJoin(profiles, eq(profiles.userId, groupMembers.userId))
      .where(and(inArray(groupMembers.groupId, ids), eq(profiles.isPublic, true), isNotNull(profiles.coverPhotoUrl))),
    db.select({ id: blockedUsers.blockedId }).from(blockedUsers).where(eq(blockedUsers.blockerId, viewerId)),
    db.select({ id: blockedUsers.blockerId }).from(blockedUsers).where(eq(blockedUsers.blockedId, viewerId)),
    db
      .select({ id: groupGames.id, groupId: groupGames.groupId, kind: groupGames.kind })
      .from(groupGames)
      .where(and(inArray(groupGames.groupId, ids), eq(groupGames.status, "active"))),
  ]);

  const hidden = new Set([...blockedByViewer, ...blockedOfViewer].map((r) => r.id));
  const faces = new Map<number, RoomFace[]>();
  for (const r of faceRows) {
    if (r.userId === viewerId || hidden.has(r.userId) || !r.photo) continue;
    const list = faces.get(r.groupId) ?? [];
    if (list.length < 4) list.push({ id: r.userId, name: r.name || "Someone", avatarUrl: r.photo });
    faces.set(r.groupId, list);
  }

  const playing = new Map<number, number>();
  if (gameRows.length > 0) {
    const parts = await db
      .select({ gameId: groupGameParticipants.gameId })
      .from(groupGameParticipants)
      .where(inArray(groupGameParticipants.gameId, gameRows.map((g) => g.id)));
    for (const p of parts) playing.set(p.gameId, (playing.get(p.gameId) ?? 0) + 1);
  }
  // The newest active game per room is the one to show.
  const live = new Map<number, LiveGame>();
  for (const g of [...gameRows].sort((a, b) => a.id - b.id)) {
    live.set(g.groupId, { id: g.id, kind: g.kind, playing: playing.get(g.id) ?? 0 });
  }

  return rooms.map((r) => ({ ...r, faces: faces.get(r.id) ?? [], liveGame: live.get(r.id) ?? null }));
}

/**
 * The Lounge list's per-room facts, for every room in a few batched queries
 * (it used to load each room's whole member list and run two more queries
 * per room): member count, your membership, the newest message you can see
 * there and how many you haven't read. Previews and unread counts start from
 * when you joined, even in open rooms whose chat shows older history.
 */
export async function loungeRoomRows<T extends { id: number; createdAt: Date | null }>(viewerId: string, rooms: T[]) {
  if (rooms.length === 0) return [];
  const ids = rooms.map((r) => r.id);
  const [counts, mine] = await Promise.all([
    db.select({ groupId: groupMembers.groupId, n: count() }).from(groupMembers)
      .where(inArray(groupMembers.groupId, ids)).groupBy(groupMembers.groupId),
    db.select().from(groupMembers)
      .where(and(eq(groupMembers.userId, viewerId), inArray(groupMembers.groupId, ids))),
  ]);
  const memberCount = new Map(counts.map((c) => [c.groupId, Number(c.n)]));
  const me = new Map(mine.map((m) => [m.groupId, m]));
  const myIds = mine.map((m) => m.groupId);

  const visibleToMe = and(
    eq(groupMembers.groupId, groupMessages.groupId),
    eq(groupMembers.userId, viewerId),
  );
  // "Tendai joined" lines aren't conversation: not a preview, not unread.
  const sinceJoined = and(
    sql`${groupMessages.createdAt} >= coalesce(${groupMembers.joinedAt}, '-infinity'::timestamp)`,
    ne(groupMessages.contentType, "system"),
  );
  const [latest, unread] = myIds.length
    ? await Promise.all([
        db.selectDistinctOn([groupMessages.groupId], {
          groupId: groupMessages.groupId, userId: groupMessages.userId, nickname: groupMessages.nickname,
          content: groupMessages.content, createdAt: groupMessages.createdAt,
        })
          .from(groupMessages)
          .innerJoin(groupMembers, visibleToMe)
          .where(and(inArray(groupMessages.groupId, myIds), sinceJoined))
          .orderBy(groupMessages.groupId, desc(groupMessages.createdAt), desc(groupMessages.id)),
        db.select({ groupId: groupMessages.groupId, n: count() })
          .from(groupMessages)
          .innerJoin(groupMembers, visibleToMe)
          .where(and(
            inArray(groupMessages.groupId, myIds),
            sinceJoined,
            or(isNull(groupMembers.lastSeenMessageId), gt(groupMessages.id, groupMembers.lastSeenMessageId)),
          ))
          .groupBy(groupMessages.groupId),
      ])
    : [[], []];
  const last = new Map(latest.map((m) => [m.groupId, m]));
  const unreadBy = new Map(unread.map((u) => [u.groupId, Number(u.n)]));

  // Unread messages meant for you: an @mention of your room name, or a reply
  // to something you said. These rooms get an "@" on the Lounge tab.
  const forMe = myIds.length && unread.length
    ? await db.select({ groupId: groupMessages.groupId, n: count() })
        .from(groupMessages)
        .innerJoin(groupMembers, visibleToMe)
        .where(and(
          inArray(groupMessages.groupId, unread.map((u) => u.groupId)),
          sinceJoined,
          ne(groupMessages.userId, viewerId),
          or(isNull(groupMembers.lastSeenMessageId), gt(groupMessages.id, groupMembers.lastSeenMessageId)),
          or(
            sql`(length(replace(coalesce(${groupMembers.nickname}, ''), ' ', '')) > 0 and ${groupMessages.content} ilike '%@' || replace(${groupMembers.nickname}, ' ', '') || '%')`,
            sql`${groupMessages.replyToMessageId} in (select id from group_messages mine where mine.group_id = ${groupMessages.groupId} and mine.user_id = ${viewerId})`,
          ),
        ))
        .groupBy(groupMessages.groupId)
    : [];
  const forMeBy = new Map(forMe.map((u) => [u.groupId, Number(u.n)]));

  // The sender's CURRENT room nickname, not the snapshot on the message row:
  // a preview of who's active shouldn't lag behind a nickname change.
  const senders = Array.from(new Set(latest.map((m) => m.userId)));
  const nickRows = senders.length
    ? await db.select({ groupId: groupMembers.groupId, userId: groupMembers.userId, nickname: groupMembers.nickname })
        .from(groupMembers)
        .where(and(inArray(groupMembers.groupId, myIds), inArray(groupMembers.userId, senders)))
    : [];
  const nick = new Map(nickRows.map((r) => [`${r.groupId}:${r.userId}`, r.nickname]));

  return rooms.map((g) => {
    const m = me.get(g.id);
    const msg = last.get(g.id);
    return {
      ...g,
      memberCount: memberCount.get(g.id) ?? 0,
      isMember: !!m,
      myRole: m?.role,
      isMuted: m?.isMuted ?? false,
      lastMessage: msg?.content || null,
      lastMessageNickname: (msg && (nick.get(`${g.id}:${msg.userId}`) || msg.nickname)) || null,
      lastMessageAt: msg?.createdAt || g.createdAt,
      unreadCount: m ? unreadBy.get(g.id) ?? 0 : 0,
      mentionsUnread: m ? forMeBy.get(g.id) ?? 0 : 0,
    };
  });
}
