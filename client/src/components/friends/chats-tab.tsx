// Friends, Chats: everyone you talk to here in one list. Friends, circles
// and plans together, a line for waves waiting, and now and then one friend
// worth writing to again.
import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Archive, ArchiveRestore, ArrowLeft, Bell, BellOff, ChevronRight, X } from "lucide-react";
import { EmptyState, IconButton, SearchField, SegmentedControl, VfAvatar, VfButton } from "@/components/ui-vf";
import { ThreadRowsSkeleton } from "@/components/thread-row";
import { useChats, useHiLater, useSetChat } from "@/hooks/use-chats";
import { useSwipeOpen } from "@/hooks/use-swipe-open";
import type { ChatsView, FriendChat, HiAgain } from "@shared/chats";
import type { FriendPerson } from "@shared/friends-feed";
import { namesList } from "@shared/plans";
import { ago } from "./bits";
import { Faces } from "./plan-bits";

/** Long enough that finding someone by eye gets slow. */
const SEARCH_FROM = 8;
const ACTIONS_W = 152;
type Show = "all" | "friends" | "groups";
const SHOW: { value: Show; label: string }[] = [{ value: "all", label: "All" }, { value: "friends", label: "Friends" }, { value: "groups", label: "Groups" }];
const shows = (c: FriendChat, show: Show) => show === "all" || (c.kind === "friend") === (show === "friends");

/** A group is the people in it: two or three faces, overlapping, in the space of one. */
function GroupFace({ people, name, seed }: { people: FriendPerson[]; name: string; seed: string }) {
  const ring = "absolute rounded-full ring-2 ring-[hsl(var(--vf-ink))]";
  if (people.length < 2) return <VfAvatar size={52} name={people[0]?.name ?? name} seed={people[0]?.userId ?? seed} src={people[0]?.photoUrl} />;
  const at = people.length === 2 ? [["top-0 left-0", 34], ["bottom-0 right-0", 34]] as const : [["top-0 left-1/2 -translate-x-1/2", 28], ["bottom-0 left-0", 28], ["bottom-0 right-0", 28]] as const;
  return (
    <span className="relative block w-[52px] h-[52px]" aria-hidden="true">
      {at.map(([where, size], i) => <span key={people[i].userId} className={`${ring} ${where}`}><VfAvatar size={size} name={people[i].name} seed={people[i].userId} src={people[i].photoUrl} /></span>)}
    </span>
  );
}

function ChatRow({ chat, open, onOpen }: { chat: FriendChat; open: boolean; onOpen: (key: string | null) => void }) {
  const set = useSetChat();
  const swipe = useSwipeOpen(ACTIONS_W, open, (o) => onOpen(o ? chat.key : null));
  const unread = chat.unread > 0 && !chat.muted;
  const act = (to: { muted?: boolean; archived?: boolean }) => { set.mutate({ key: chat.key, ...to }); onOpen(null); };
  const action = "flex-1 h-full flex flex-col items-center justify-center gap-1 text-[12.5px] text-vf-text";
  return (
    <li className="relative overflow-hidden" data-testid={`chat-${chat.key}`}>
      {/* Behind the row. Reaching a button by keyboard or screen reader opens it too. */}
      <div className="absolute inset-y-0 right-0 flex bg-vf-surface2" style={{ width: ACTIONS_W }}
        onFocus={() => onOpen(chat.key)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) onOpen(null); }}>
        <button type="button" className={action} onClick={() => act({ muted: !chat.muted })} aria-label={`${chat.muted ? "Unmute" : "Mute"} ${chat.name}`} data-testid={`mute-${chat.key}`}>
          {chat.muted ? <Bell className="w-5 h-5" aria-hidden="true" /> : <BellOff className="w-5 h-5" aria-hidden="true" />}{chat.muted ? "Unmute" : "Mute"}
        </button>
        <button type="button" className={action} onClick={() => act({ archived: !chat.archived })} aria-label={`${chat.archived ? "Move back" : "Archive"} ${chat.name}`} data-testid={`archive-${chat.key}`}>
          {chat.archived ? <ArchiveRestore className="w-5 h-5" aria-hidden="true" /> : <Archive className="w-5 h-5" aria-hidden="true" />}{chat.archived ? "Move back" : "Archive"}
        </button>
      </div>
      <div {...swipe.handlers} className="relative bg-vf-ink" style={{ touchAction: "pan-y", transform: `translateX(${swipe.offset}px)`, transition: swipe.dragging ? undefined : "transform 180ms ease-out" }}>
        <Link href={`${chat.href}?from=/friends/chats`} draggable={false} className="flex items-center gap-3.5 px-4 py-3 active:bg-vf-surface"
          onClick={(e) => { if (swipe.wasPulled() || open) { e.preventDefault(); if (open) onOpen(null); } }}>
          {chat.kind === "friend" ? <VfAvatar size={52} name={chat.name} seed={chat.faces[0]?.userId} src={chat.faces[0]?.photoUrl} /> : <GroupFace people={chat.faces} name={chat.name} seed={chat.key} />}
          <span className="flex-1 min-w-0">
            <span className="flex items-center gap-1.5">
              <span className={`truncate text-[16.5px] text-vf-text ${unread ? "font-semibold" : "font-medium"}`}>{chat.name}</span>
              {chat.muted && <BellOff className="w-3.5 h-3.5 shrink-0 text-vf-faint" aria-label="Muted" />}
            </span>
            <span className={`block truncate text-[14.5px] ${unread ? "text-vf-text" : "text-vf-muted"}`}>
              {chat.last ? `${chat.last.who ? `${chat.last.who}: ` : ""}${chat.last.text}` : "Say the first hello"}
            </span>
          </span>
          <span className="shrink-0 self-stretch flex flex-col items-end justify-between py-1">
            <span className="text-[12.5px] text-vf-faint">{ago(chat.at)}</span>
            {unread && <span className="w-2.5 h-2.5 mb-1.5 rounded-full bg-vf-ember" role="img" aria-label={`${chat.unread} new`} data-testid={`unread-${chat.key}`} />}
          </span>
        </Link>
      </div>
    </li>
  );
}

function Waves({ waves }: { waves: ChatsView["waves"] }) {
  if (!waves.count) return null;
  const names = waves.people.map((p) => p.name);
  const more = waves.count - Math.min(names.length, 2);
  const who = names.length <= 2 && more <= 0 ? namesList(names) : `${names.slice(0, 2).join(", ")} and ${more} ${more === 1 ? "other" : "others"}`;
  return (
    <Link href="/friends/people" className="mb-3 flex items-center gap-3 min-h-[52px] border-y border-vf-line" data-testid="waves-waiting">
      <Faces people={waves.people} size={26} max={3} />
      <span className="flex-1 min-w-0 truncate text-[15px] text-vf-text">{who} waved at you</span>
      <ChevronRight className="w-4 h-4 text-vf-faint shrink-0" aria-hidden="true" />
    </Link>
  );
}

function SayHi({ hi }: { hi: HiAgain }) {
  const [, go] = useLocation();
  const later = useHiLater();
  return (
    <section className="mb-5 rounded-[20px] border border-vf-line p-4" aria-label={`Say hi to ${hi.person.name} again`} data-testid="say-hi">
      <div className="flex items-start gap-3.5">
        <VfAvatar size={52} name={hi.person.name} seed={hi.person.userId} src={hi.person.photoUrl} />
        <div className="flex-1 min-w-0 pt-0.5">
          <h2 className="text-[16.5px] font-medium text-vf-text">It's been a while since {hi.person.name}</h2>
          <p className="text-[14.5px] text-vf-muted">{hi.reason}</p>
        </div>
        <IconButton label="Not now" className="-mt-2 -mr-2" onClick={() => later.mutate(hi.person.userId)} data-testid="button-hi-later"><X className="w-5 h-5" /></IconButton>
      </div>
      <VfButton variant="secondary" fullWidth className="mt-3.5" onClick={() => go(`/chat/${hi.matchId}?hi=1&from=/friends/chats`)} data-testid="button-say-hi">Say hi</VfButton>
    </section>
  );
}

export function ChatsTab() {
  const [, go] = useLocation();
  const { data, isLoading, isError, refetch } = useChats();
  const [show, setShow] = useState<Show>("all");
  const [q, setQ] = useState("");
  const [archive, setArchive] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const chats = data?.chats ?? [];
  const away = chats.filter((c) => c.archived);
  // The last one moved back: there's no archive left to stand in.
  const inArchive = archive && away.length > 0;
  const here = inArchive ? away : chats.filter((c) => !c.archived);
  const both = !inArchive && here.some((c) => c.kind === "friend") && here.some((c) => c.kind !== "friend");
  const find = q.trim().toLowerCase();
  const shown = here.filter((c) => shows(c, both ? show : "all") && (!find || c.name.toLowerCase().includes(find) || c.faces.some((f) => f.name.toLowerCase().includes(find))));

  return (
    <div>
      {inArchive ? (
        <div className="mb-4 flex items-center gap-1 -ml-2">
          <IconButton label="Back to chats" onClick={() => setArchive(false)} data-testid="button-leave-archive"><ArrowLeft className="w-5 h-5" /></IconButton>
          <h1 className="vf-h1 text-vf-text">Archived</h1>
        </div>
      ) : <h1 className="vf-h1 text-vf-text mb-5">Chats</h1>}

      {isLoading ? <ThreadRowsSkeleton /> : isError || !data ? (
        <EmptyState title="Chats didn't load" body="Check your connection and try again." action={<VfButton variant="secondary" onClick={() => refetch()}>Try again</VfButton>} />
      ) : (
        <>
          {!inArchive && <Waves waves={data.waves} />}
          {!inArchive && data.hi && <SayHi hi={data.hi} />}
          {!chats.length ? (
            <EmptyState testId="friends-chats-empty" title="No chats yet" body="Wave at someone you'd get on with. When they wave back, your chat opens here."
              action={<VfButton onClick={() => go("/friends/people")}>Meet people</VfButton>} />
          ) : (
            <>
              {here.length >= SEARCH_FROM && <SearchField className="mb-3" label="Search chats" value={q} onChange={setQ} data-testid="input-search-chats" />}
              {both && <SegmentedControl className="mb-3" label="Show" options={SHOW} value={show} onChange={(v) => { setShow(v); setOpen(null); }} />}
              <ul className="-mx-4" aria-label={inArchive ? "Archived chats" : "Chats"}>
                {shown.map((c) => <ChatRow key={c.key} chat={c} open={open === c.key} onOpen={setOpen} />)}
              </ul>
              {!shown.length && <p className="py-6 text-center vf-small text-vf-muted">{find ? "Nobody by that name." : "Nothing new. Everything is in Archived."}</p>}
              {!inArchive && away.length > 0 && (
                <button type="button" onClick={() => { setArchive(true); setQ(""); setOpen(null); }} className="mt-2 w-full min-h-[48px] flex items-center gap-3 text-[15px] text-vf-muted" data-testid="button-archived">
                  <Archive className="w-5 h-5" aria-hidden="true" /> Archived <span className="ml-auto vf-figure">{away.length}</span>
                </button>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
