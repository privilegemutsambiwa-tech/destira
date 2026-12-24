// The Lounge on the Friends side: a room that's alive comes first, then where
// your friends are, what starts later today, your rooms, and rooms to try.
// Love keeps its own page (Lounge.tsx); the rooms themselves are the same.
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Plus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { FriendsShell } from "@/components/friends/friends-shell";
import { Chip } from "@/components/friends/bits";
import { Faces, clock } from "@/components/friends/plan-bits";
import { CreateRoomSheet, JoinCta, RoomCover, coverOf } from "@/components/lounge/room-bits";
import { EmptyState, SearchField, VfButton, VfSkeleton } from "@/components/ui-vf";
import { useMarkSeen } from "@/hooks/use-activity";
import { useFriendsLounge } from "@/hooks/use-chats";
import { useGroups } from "@/hooks/use-interactions";
import { liveLine, type LiveRoom } from "@shared/friends-lounge";
import { LOUNGE_TOPICS, type LoungeDiscover } from "@shared/lounge";
import { namesList } from "@shared/plans";
import { gameName } from "@shared/room-games";

const MINE_FIRST = 5;
const FIND_FIRST = 8;
const PAGE = 12;

function Section({ title, testId, children }: { title: string; testId: string; children: ReactNode }) {
  return (
    <section className="mt-9 first:mt-0" aria-label={title} data-testid={testId}>
      <h2 className="mb-2 text-[17px] font-medium text-vf-text">{title}</h2>
      {children}
    </section>
  );
}

/** One room as a line: its cover, its name, one true thing about it. */
function RoomLine({ room, note, strong = false, right, testId }: { room: any; note: ReactNode; strong?: boolean; right?: ReactNode; testId: string }) {
  return (
    <li className="flex items-center gap-3" data-testid={testId}>
      <Link href={`/lounge/group/${room.id}`} className="flex-1 min-w-0 flex items-center gap-3.5 py-2.5">
        <RoomCover room={room} className="w-14 h-14 shrink-0 rounded-[14px]" initialSize={22} />
        <span className="min-w-0">
          <span className={`block truncate text-[16px] text-vf-text ${strong ? "font-semibold" : "font-medium"}`}>{room.name}</span>
          <span className={`block truncate text-[14px] ${strong ? "text-vf-text" : "text-vf-muted"}`}>{note}</span>
        </span>
      </Link>
      {right}
    </li>
  );
}

/** A room with people in it right now. The picture is the button. */
function LiveCard({ live, room, alone }: { live: LiveRoom; room: any; alone: boolean }) {
  return (
    <li className={`snap-start shrink-0 ${alone ? "w-full" : "w-[82%] max-w-[360px]"}`}>
      <Link href={`/lounge/group/${room.id}`} className={`vf-press relative block overflow-hidden rounded-[22px] ${coverOf(room) ? "aspect-[4/3]" : "aspect-[2/1]"}`} data-testid={`live-room-${room.id}`}>
        <RoomCover room={room} className="absolute inset-0 w-full h-full" initialSize={0} />
        <span className="absolute inset-0 bg-gradient-to-t from-[rgba(12,9,16,.88)] via-[rgba(12,9,16,.25)] to-transparent" aria-hidden="true" />
        <span className="absolute inset-x-4 bottom-4 flex items-end justify-between gap-3">
          <span className="min-w-0">
            <span className="block truncate text-[21px] leading-[27px] font-medium text-white">{room.name}</span>
            <span className="mt-0.5 flex items-center gap-2 text-[14.5px] text-white/90">
              <span className="w-2 h-2 rounded-full bg-vf-ember" aria-hidden="true" />{liveLine(live, gameName)}
            </span>
          </span>
          <Faces people={live.faces} size={32} max={3} />
        </span>
      </Link>
    </li>
  );
}

const lineOf = (r: any) => (r.lastMessage ? `${r.lastMessageNickname || "Someone"}: ${r.lastMessage}` : r.description || "Say the first hello");
const sizeOf = (r: any) => (r.memberCount ? `${r.memberCount} ${r.memberCount === 1 ? "member" : "members"}` : "New room");
const laterTitle = () => (Number(new Date().toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Africa/Harare" })) >= 15 ? "Tonight" : "Later today");

function FindRoom({ discover, skip }: { discover: LoungeDiscover | undefined; skip: Set<number> }) {
  const [q, setQ] = useState("");
  const [topic, setTopic] = useState<string | null>(null);
  const [max, setMax] = useState(FIND_FIRST);
  const searching = !!q.trim();
  const { data, isLoading } = useGroups(q || undefined, "all");
  const found = ((data ?? []) as any[])
    .filter((g) => (searching ? true : !g.isMember && (topic ? true : !skip.has(g.id))) && (!topic || (discover?.topics[g.id] as string[] | undefined)?.includes(topic)))
    .sort((a, b) => Number(!!b.isOfficial) - Number(!!a.isOfficial) || (b.memberCount || 0) - (a.memberCount || 0));
  const topics = LOUNGE_TOPICS.filter((t) => Object.values(discover?.topics ?? {}).some((list) => (list as string[]).includes(t.key)));
  return (
    <Section title="Find a room" testId="lounge-find">
      <SearchField className="mt-1 mb-3" label="Search rooms" value={q} onChange={(v) => { setQ(v); setMax(FIND_FIRST); }} data-testid="input-search-groups" />
      {topics.length > 1 && (
        <div className="-mx-4 px-4 mb-2 flex gap-2 overflow-x-auto scrollbar-hide">
          {topics.map((t) => <Chip key={t.key} on={topic === t.key} testId={`topic-${t.key}`} onClick={() => { setTopic(topic === t.key ? null : t.key); setMax(FIND_FIRST); }}>{t.label}</Chip>)}
        </div>
      )}
      {isLoading ? <LinesSkeleton /> : (
        <ul>
          {found.slice(0, max).map((r) => <RoomLine key={r.id} room={r} note={r.description || sizeOf(r)} testId={`find-${r.id}`} right={r.isMember ? <span className="shrink-0 text-[13.5px] text-vf-faint">Joined</span> : <JoinCta quiet room={r} />} />)}
        </ul>
      )}
      {!isLoading && !found.length && <p className="py-5 text-[15px] text-vf-muted" data-testid="text-no-groups">{searching || topic ? "No rooms like that yet. You could start it." : "You've seen them all. You could start one."}</p>}
      {found.length > max && <VfButton variant="secondary" fullWidth className="mt-3" onClick={() => setMax(max + PAGE)} data-testid="button-more-rooms">Show more rooms</VfButton>}
    </Section>
  );
}

function LinesSkeleton() {
  return (
    <div className="flex flex-col gap-5 py-2" aria-busy="true" aria-label="Loading rooms">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center gap-3.5"><VfSkeleton className="w-14 h-14 rounded-[14px]" /><div className="flex-1 space-y-2"><VfSkeleton className="h-4 w-1/2" /><VfSkeleton className="h-3 w-3/4" /></div></div>
      ))}
    </div>
  );
}

function Rooms() {
  useMarkSeen("lounge");
  const [making, setMaking] = useState(false);
  const [allMine, setAllMine] = useState(false);
  const { data: rooms, isPending: roomsPending } = useGroups(undefined, "all");
  const { data: now, isPending: nowPending, isError, refetch } = useFriendsLounge();
  const { data: discover, isPending: discoverPending } = useQuery<LoungeDiscover>({ queryKey: ["/api/lounge/discover"], staleTime: 60_000 });
  const byId = useMemo(() => new Map<number, any>(((rooms ?? []) as any[]).map((g) => [g.id, g])), [rooms]);
  const mine = useMemo(() => ((rooms ?? []) as any[]).filter((g) => g.isMember).sort((a, b) =>
    Number(!b.isMuted && b.mentionsUnread > 0) - Number(!a.isMuted && a.mentionsUnread > 0) || new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime()), [rooms]);

  const known = <T extends { groupId: number }>(list: T[] | undefined) => (list ?? []).flatMap((x) => (byId.has(x.groupId) ? [{ x, room: byId.get(x.groupId) }] : []));
  const live = known(now?.live);
  const friends = known(now?.friends);
  const later = known(now?.later);
  // Already named above: no need to offer it again.
  const named = new Set(friends.map((f) => f.room.id as number));
  const forYou = (discover?.forYou ?? []).map((id) => byId.get(id)).filter((r) => r && !r.isMember && !named.has(r.id));
  const skip = new Set([...Array.from(named), ...forYou.map((r) => r.id as number)]);

  return (
    <>
      <div className="mb-5 flex items-center justify-between gap-3">
        <h1 className="vf-h1 text-vf-text" data-testid="text-lounge-title">Lounge</h1>
        <VfButton variant="secondary" size="sm" leading={<Plus className="w-4 h-4" />} onClick={() => setMaking(true)} data-testid="button-create-group">New room</VfButton>
      </div>
      {roomsPending || nowPending || discoverPending ? (
        <><VfSkeleton className="aspect-[4/3] rounded-[22px] mb-8" /><LinesSkeleton /></>
      ) : isError || !rooms ? (
        <EmptyState title="The Lounge didn't load" body="Check your connection and try again." action={<VfButton variant="secondary" onClick={() => refetch()}>Try again</VfButton>} />
      ) : (
        <>
          {live.length > 0 && (
            <Section title="Live now" testId="lounge-live">
              <ul className="-mx-4 px-4 scroll-px-4 mt-3 flex gap-3 overflow-x-auto items-end scrollbar-hide snap-x snap-mandatory">
                {live.map(({ x, room }) => <LiveCard key={room.id} live={x} room={room} alone={live.length === 1} />)}
              </ul>
            </Section>
          )}
          {friends.length > 0 && (
            <Section title="Your friends are here" testId="lounge-friends">
              <ul>
                {friends.map(({ x, room }) => (
                  <RoomLine key={room.id} room={room} testId={`friends-room-${room.id}`} right={room.isMember ? <Faces people={x.faces} size={28} max={3} /> : <JoinCta quiet room={room} />}
                    note={x.friends.length === 1 ? `${x.friends[0]} is in this room` : `With ${namesList(x.friends, 1)}`} />
                ))}
              </ul>
            </Section>
          )}
          {later.length > 0 && (
            <Section title={laterTitle()} testId="lounge-later">
              <ul className="divide-y divide-vf-line border-y border-vf-line">
                {later.map(({ x }) => (
                  <li key={x.key}>
                    <Link href={`/lounge/group/${x.groupId}`} className="flex items-center gap-4 min-h-[56px] py-2.5" data-testid={`later-${x.key}`}>
                      <span className="vf-figure text-[15px] text-vf-text">{clock(x.startsAt)}</span>
                      <span className="flex-1 min-w-0 truncate text-[15.5px] text-vf-text">{x.title}</span>
                      {x.going > 0 && <span className="shrink-0 text-[13.5px] text-vf-muted">{x.going} going</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {mine.length > 0 && (
            <Section title="Your rooms" testId="lounge-mine">
              <ul>
                {(allMine ? mine : mine.slice(0, MINE_FIRST)).map((r) => {
                  const unread = r.unreadCount > 0 && !r.isMuted;
                  return (
                    <RoomLine key={r.id} room={r} note={lineOf(r)} strong={unread} testId={`my-room-${r.id}`} right={unread ? (
                      r.mentionsUnread > 0
                        ? <span className="shrink-0 text-[13px] font-medium text-vf-ember">For you</span>
                        : <span className="shrink-0 w-2.5 h-2.5 rounded-full bg-vf-ember" role="img" aria-label={`${r.unreadCount} new`} />
                    ) : undefined} />
                  );
                })}
              </ul>
              {mine.length > MINE_FIRST && !allMine && <VfButton variant="secondary" fullWidth className="mt-3" onClick={() => setAllMine(true)} data-testid="button-all-my-rooms">All {mine.length} rooms</VfButton>}
            </Section>
          )}
          {forYou.length > 0 && (
            <Section title="Rooms for you" testId="section-rooms-for-you">
              <ul>{forYou.map((r) => <RoomLine key={r.id} room={r} note={r.description || sizeOf(r)} testId={`for-you-${r.id}`} right={<JoinCta quiet room={r} />} />)}</ul>
            </Section>
          )}
          <FindRoom discover={discover} skip={skip} />
        </>
      )}
      <CreateRoomSheet open={making} onOpenChange={setMaking} />
    </>
  );
}

export default function FriendsLounge() {
  return <FriendsShell testId="page-friends-lounge">{() => <Rooms />}</FriendsShell>;
}
