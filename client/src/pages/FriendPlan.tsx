// One plan: when, where, who's coming, and the one thing to do next.
import { useState, type ReactNode } from "react";
import { Link, useLocation, useParams } from "wouter";
import { CalendarDays, MapPin, MoreHorizontal, Navigation } from "lucide-react";
import { BackButton } from "@/components/back-button";
import { PersonName, WaveButton } from "@/components/friends/bits";
import { FriendsShell } from "@/components/friends/friends-shell";
import { MakePlan } from "@/components/friends/make-plan";
import { MoreSheet } from "@/components/friends/more-sheet";
import { againStart } from "@/components/friends/plans-tab";
import { JoinButton, planWhen } from "@/components/friends/plan-bits";
import { EmptyState, IconButton, VfAvatar, VfButton, VfSheet } from "@/components/ui-vf";
import { CardsSkeleton } from "@/components/ui-vf/skeletons";
import { useMyFriends, usePlan, usePlanAction } from "@/hooks/use-plans";
import { BOARD_WHO, onWayOpen, type BoardPerson, type BoardPlanView } from "@shared/board";

const mapFor = (p: BoardPlanView["place"]) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([p.name, p.detail].filter(Boolean).join(", "))}`;

function Person({ p, note, children }: { p: BoardPerson; note?: string; children?: ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-2" data-testid={`going-${p.userId}`}>
      <Link href={`/friends/u/${p.userId}`} className="flex-1 min-w-0 min-h-[44px] flex items-center gap-3">
        <VfAvatar size={40} src={p.photoUrl} name={p.name} seed={p.userId} />
        <span className="min-w-0">
          <PersonName person={p} className="text-[15px] text-vf-text max-w-full" />
          {note && <span className="block text-[13px] text-vf-muted">{note}</span>}
        </span>
      </Link>
      {children}
    </li>
  );
}

function Plan({ p, me }: { p: BoardPlanView; me: string }) {
  const [, go] = useLocation();
  const act = usePlanAction(p.id);
  const { data: friends } = useMyFriends();
  const [more, setMore] = useState(false);
  const [again, setAgain] = useState(false);
  const [off, setOff] = useState(false);
  const over = new Date(p.startsAt).getTime() < Date.now() - 2 * 3600_000;
  const started = new Date(p.startsAt) <= new Date();
  const inside = p.isMine || p.myStatus === "approved";
  const left = Math.max(0, p.seats - p.taken);
  const asking = p.requests.filter((r) => r.status === "pending");
  const onWay = (id: string) => (over ? undefined : p.onWay.includes(id) ? "On the way" : undefined);
  const isFriend = (id: string) => id === me || !friends || friends.some((f) => f.userId === id);
  const join = !inside && left > 0 && p.myStatus !== "declined" && p.myStatus !== "pending"
    ? (p.myStatus || p.audience !== "everyone" ? "in" as const : "ask" as const) : null;
  const alone = p.isMine && !p.taken && !asking.length && !p.invited.length;
  const canGoNow = inside && !over && onWayOpen(p.startsAt) && !p.onWay.includes(me) && p.taken > 0;
  const chat = inside && p.chatGroupId;

  return (
    <div data-testid={`friend-plan-${p.id}`}>
      <div className="mt-1 flex items-start gap-3">
        <h1 className="flex-1 vf-h1 text-vf-text break-words text-balance">{p.title}</h1>
        {!p.isMine && <IconButton label="More about this plan" onClick={() => setMore(true)} className="-mr-2.5 shrink-0" data-testid="plan-more"><MoreHorizontal className="w-5 h-5" /></IconButton>}
      </div>
      <dl className="mt-4 flex flex-col gap-3 text-[16px] leading-[22px] text-vf-text">
        <div className="flex gap-3"><dt className="shrink-0 pt-0.5"><CalendarDays className="w-[18px] h-[18px] text-vf-muted" aria-hidden="true" /><span className="sr-only">When</span></dt><dd>{planWhen(p.startsAt, true)}</dd></div>
        <div className="flex gap-3">
          <dt className="shrink-0 pt-0.5"><MapPin className="w-[18px] h-[18px] text-vf-muted" aria-hidden="true" /><span className="sr-only">Where</span></dt>
          <dd className="flex-1 min-w-0">{p.place.name}{p.place.detail && <span className="block text-[14px] text-vf-muted">{p.place.detail}</span>}</dd>
          {p.place.id != null && !over && (
            <a href={mapFor(p.place)} target="_blank" rel="noopener noreferrer" className="shrink-0 -my-2.5 min-h-[44px] inline-flex items-center gap-1.5 text-[14px] text-vf-muted hover:text-vf-text" data-testid="link-directions"><Navigation className="w-4 h-4" aria-hidden="true" />Directions</a>
          )}
        </div>
      </dl>

      <div className="mt-6 flex flex-col gap-2.5">
        {canGoNow && <VfButton size="lg" fullWidth loading={act.isPending} onClick={() => act.mutate({ do: "onWay" })} data-testid="button-on-way">On my way</VfButton>}
        {chat && <VfButton size="lg" fullWidth variant={canGoNow || over ? "secondary" : "primary"} onClick={() => go(`/lounge/group/${chat}`)} data-testid="button-plan-chat">Open the chat</VfButton>}
        {over && inside && p.taken > 0 && <VfButton size="lg" fullWidth onClick={() => setAgain(true)} data-testid="button-plan-again">Do it again</VfButton>}
        {join && !started && (
          <div className="[&>button]:w-full [&>button]:h-[52px] [&>button]:text-[16px]"><JoinButton primary item={{ kind: "plan", id: p.id, title: p.title, join, state: null, left }} /></div>
        )}
        {p.myStatus === "pending" && <p className="text-[15px] text-vf-muted" data-testid="plan-asked">You've asked to come. {p.host.name} will say yes or no.</p>}
        {p.myStatus === "declined" && <p className="text-[15px] text-vf-muted">Not this time.</p>}
        {!inside && !p.myStatus && !left && <p className="text-[15px] text-vf-muted">It's full.</p>}
        {!p.isMine && ["pending", "approved", "invited"].includes(p.myStatus ?? "") && !started && (
          <button type="button" disabled={act.isPending} onClick={() => act.mutate({ do: "out" }, { onSuccess: () => { if (p.audience === "everyone" && p.myStatus !== "invited") return; go("/friends/plans"); } })} className="min-h-[44px] text-[14.5px] text-vf-muted hover:text-vf-text" data-testid="button-cant-make-it">I can't make it</button>
        )}
      </div>

      {asking.length > 0 && !started && (
        <section className="mt-7" aria-labelledby="plan-asking">
          <h2 id="plan-asking" className="text-[15px] font-medium text-vf-muted">Would like to come</h2>
          <ul className="mt-1">
            {asking.map(({ person }) => (
              <Person key={person.userId} p={person} note={person.area ?? undefined}>
                <VfButton size="sm" variant="quiet" disabled={act.isPending} onClick={() => act.mutate({ do: "decide", userId: person.userId, approve: false })} aria-label={`No to ${person.name}`} data-testid={`plan-no-${person.userId}`}>No</VfButton>
                <VfButton size="sm" variant="secondary" disabled={act.isPending || !left} onClick={() => act.mutate({ do: "decide", userId: person.userId, approve: true })} aria-label={`Yes to ${person.name}`} data-testid={`plan-yes-${person.userId}`}>Yes</VfButton>
              </Person>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-7" aria-labelledby="plan-going">
        <h2 id="plan-going" className="text-[15px] font-medium text-vf-muted">{over ? "Who went" : `${p.taken + 1} going`}{!over && left > 0 && `, ${left} ${left === 1 ? "seat" : "seats"} left`}</h2>
        <ul className="mt-1">
          {[p.host, ...p.going].map((x) => (
            <Person key={x.userId} p={x} note={onWay(x.userId) ?? (x.userId === p.host.userId ? (p.isMine ? "You, hosting" : "Hosting") : x.userId === me ? "You" : undefined)}>
              {over && !isFriend(x.userId) && <WaveButton person={x} relation="none" />}
            </Person>
          ))}
          {!over && p.invited.map((x) => <Person key={x.userId} p={x} note={x.userId === me ? "You're asked along" : "Asked, no answer yet"} />)}
        </ul>
        {!inside && p.taken > p.going.length && <p className="mt-1 text-[13.5px] text-vf-muted">You'll see everyone who's coming once you're in.</p>}
        {alone && <p className="mt-1 text-[14.5px] text-vf-muted">It's up. You'll hear as soon as someone says they're in.</p>}
        {p.who !== "anyone" && <p className="mt-2 text-[13.5px] text-vf-muted">{BOARD_WHO.find((w) => w.value === p.who)?.label}</p>}
      </section>

      {p.isMine && !started && (
        <button type="button" onClick={() => setOff(true)} className="mt-6 min-h-[44px] text-[14.5px] text-vf-muted hover:text-vf-text" data-testid="button-call-off">Call it off</button>
      )}
      <VfSheet open={off} onOpenChange={setOff} title="Call it off?" data-testid="sheet-call-off">
        <p className="mb-4 text-[15px] leading-[22px] text-vf-muted">{p.taken || p.invited.length ? "Everyone coming will be told." : "Nobody has said yes yet, so nobody will notice."}</p>
        <VfButton variant="destructive" fullWidth loading={act.isPending} onClick={() => act.mutate({ do: "cancel" }, { onSuccess: () => go("/friends/plans", { replace: true }) })} data-testid="button-confirm-off">Call it off</VfButton>
      </VfSheet>
      <MakePlan open={again} onOpenChange={setAgain} start={againStart({ ...p, people: [p.host, ...p.going].filter((x) => x.userId !== me && isFriend(x.userId)) })} />
      <MoreSheet open={more} onOpenChange={setMore} subject={{ type: "board_plan", id: p.id, isMine: false, person: p.host }} onGone={() => go("/friends/plans", { replace: true })} />
    </div>
  );
}

function Body({ id, me }: { id: number; me: string }) {
  const [, go] = useLocation();
  const { data, isLoading, error, refetch } = usePlan(id);
  if (isLoading) return <CardsSkeleton />;
  if (data) return <Plan p={data} me={me} />;
  const gone = (error as any)?.status === 404;
  return (
    <EmptyState title={gone ? "This plan isn't on any more" : "This plan didn't load"} body={gone ? "It was called off, it has passed, or it was only for some people." : error?.message ?? "Try again."}
      action={gone ? <VfButton variant="secondary" onClick={() => go("/friends/plans")}>See your plans</VfButton> : <VfButton variant="secondary" onClick={() => refetch()}>Try again</VfButton>} />
  );
}

export default function FriendPlanPage() {
  const id = Number(useParams<{ id: string }>().id);
  return (
    <FriendsShell testId="page-friend-plan">
      {(me) => <><BackButton fallback="/friends/plans" /><Body id={id} me={me} /></>}
    </FriendsShell>
  );
}
