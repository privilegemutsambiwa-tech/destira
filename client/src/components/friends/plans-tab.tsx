// Plans: what am I doing this week, and with whom? One timeline of
// everything on, wherever it was made, with "I'm free" above it.
import { useEffect, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { CalendarDays, ChevronRight, CircleDot, Plus } from "lucide-react";
import { EmptyState, SegmentedControl, VfAvatar, VfButton } from "@/components/ui-vf";
import { CardsSkeleton } from "@/components/ui-vf/skeletons";
import { usePlans } from "@/hooks/use-plans";
import { haptic } from "@/lib/haptics";
import type { CircleSummary } from "@shared/circles";
import { DAY_PARTS, PLAN_DAYS, dayName, harareDayOf, namesList, planDays, slotName, type FreeMatch, type FreeView, type PastPlan, type PlanItem } from "@shared/plans";
import { GoRow } from "./bits";
import { FreeSheet } from "./free-sheet";
import { MakePlan, type PlanStart } from "./make-plan";
import { Faces, JoinButton, clock, planWhen } from "./plan-bits";

const isMine = (i: PlanItem) => !!i.state && i.state !== "invited";
/** A sensible hour inside a part of the day. */
const HOUR: Record<(typeof DAY_PARTS)[number]["value"], string> = { am: "10:00", pm: "15:00", eve: "18:00" };

function Circles({ circles, invites }: { circles: CircleSummary[]; invites: number }) {
  if (!circles.length && !invites) return null;
  return (
    <ul className="-mx-4 px-4 mb-6 flex gap-4 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Your circles" data-testid="plans-circles">
      {circles.map((c) => (
        <li key={c.id} className="shrink-0 w-[84px]">
          <Link href={`/circles/${c.id}`} className="vf-press flex flex-col items-center text-center" data-testid={`plans-circle-${c.id}`}>
            <span className="relative w-[60px] h-[60px]" aria-hidden="true">
              {c.members.slice(0, 2).map((m, i) => (
                <span key={m.userId} className={`absolute rounded-full ring-2 ring-[hsl(var(--vf-ink))] ${c.members.length === 1 ? "inset-0" : i ? "bottom-0 right-0" : "top-0 left-0"}`}>
                  <VfAvatar size={c.members.length === 1 ? 60 : 40} src={m.photoUrl} name={m.name} seed={m.userId} />
                </span>
              ))}
            </span>
            <span className="mt-1.5 w-full truncate text-[13px] text-vf-text">{c.name}</span>
            {c.nextPlan && <span className="w-full truncate text-[12px] text-vf-muted">{planWhen(c.nextPlan.startsAt).split(",")[0]}</span>}
          </Link>
        </li>
      ))}
      <li className="shrink-0 w-[84px]">
        <Link href="/circles" className="vf-press flex flex-col items-center text-center" data-testid="link-circles">
          <span className="w-[60px] h-[60px] rounded-full border border-vf-line inline-flex items-center justify-center text-vf-muted">{invites ? <span className="vf-figure text-[17px] text-vf-text">{invites}</span> : <Plus className="w-5 h-5" aria-hidden="true" />}</span>
          <span className="mt-1.5 text-[13px] text-vf-muted">{invites ? (invites === 1 ? "Invite" : "Invites") : "Circle"}</span>
        </Link>
      </li>
    </ul>
  );
}

/** Seven days, with a dot where something is on. Tap one to see just that day. */
function Week({ items, day, onDay }: { items: PlanItem[]; day: string | null; onDay: (d: string | null) => void }) {
  const on = new Set(items.map((i) => harareDayOf(i.startsAt)));
  const mine = new Set(items.filter(isMine).map((i) => harareDayOf(i.startsAt)));
  return (
    <div className="grid grid-cols-7 -mx-1" role="group" aria-label="The next seven days" data-testid="plans-week">
      {planDays().map((d) => {
        const at = new Date(`${d}T12:00:00Z`);
        const picked = day === d;
        return (
          <button key={d} type="button" aria-pressed={picked} onClick={() => { haptic.tick(); onDay(picked ? null : d); }} data-testid={`day-${d}`}
            aria-label={`${dayName(d)} ${at.getUTCDate()}${mine.has(d) ? ", you have a plan" : on.has(d) ? ", something is on" : ""}`}
            className="vf-press flex flex-col items-center gap-1 py-1.5">
            <span className="text-[12px] text-vf-muted">{at.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })}</span>
            <span className={`w-10 h-10 rounded-full inline-flex items-center justify-center vf-figure text-[16px] ${picked ? "bg-vf-text text-vf-ink" : "text-vf-text"}`}>{at.getUTCDate()}</span>
            <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full ${mine.has(d) ? "bg-vf-ember" : on.has(d) ? "bg-vf-text/30" : ""}`} />
          </button>
        );
      })}
    </div>
  );
}

function Free({ free, onEdit, onPlan }: { free: FreeView; onEdit: () => void; onPlan: (m: FreeMatch) => void }) {
  const said = free.slots.map((s) => slotName(s)).map((s, i) => (i ? s : s[0].toUpperCase() + s.slice(1)));
  return (
    <section className="mt-4 border-y border-vf-line" aria-label="When you're free">
      <button type="button" onClick={onEdit} className="w-full min-h-[60px] py-3 flex items-center gap-3 text-left" data-testid="button-free">
        <span className="flex-1 min-w-0">
          <span className="block text-[15px] font-medium text-vf-text">{said.length ? "You're free" : "When are you free?"}</span>
          <span className="block text-[14px] leading-[20px] text-vf-muted" data-testid="text-free">{said.length ? namesList(said, 3) : "See which friends are free too"}</span>
        </span>
        {said.length ? <span className="text-[14px] text-vf-muted">Change</span> : <ChevronRight className="w-4 h-4 text-vf-faint" aria-hidden="true" />}
      </button>
      {free.matches.slice(0, 3).map((m) => {
        const friends = m.people.filter((p) => p.isFriend);
        const names = namesList((friends.length ? friends : m.people).map((p) => p.name));
        const n = friends.length || m.people.length;
        return (
          <div key={m.slot} className="flex items-center gap-3 border-t border-vf-line py-3" data-testid={`free-match-${m.slot}`}>
            <Faces people={friends.length ? friends : m.people} size={32} max={2} />
            <p className="flex-1 min-w-0 text-[14.5px] leading-[20px] text-vf-text">{names} {n === 1 ? "is" : "are"} free {slotName(m.slot)} too</p>
            {friends.length
              ? <VfButton size="sm" variant="secondary" onClick={() => onPlan(m)} data-testid={`free-plan-${m.slot}`}>Plan it</VfButton>
              : <Link href={`/friends/u/${m.people[0].userId}`} className="min-h-[44px] inline-flex items-center text-[14px] text-vf-muted hover:text-vf-text">Say hi</Link>}
          </div>
        );
      })}
    </section>
  );
}

function Item({ item }: { item: PlanItem }) {
  const where = [item.from && (item.kind === "plan" ? `With ${item.from}` : item.from), item.place].filter(Boolean).join(" · ");
  return (
    <li className="flex items-center gap-3 py-3.5" data-testid={`plan-${item.kind}-${item.id}`}>
      <Link href={item.href} className="flex-1 min-w-0 flex gap-3.5">
        <span className="w-[44px] shrink-0 pt-px vf-figure text-[14px] leading-[22px] text-vf-muted">{clock(item.startsAt)}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] leading-[22px] font-medium text-vf-text line-clamp-2 break-words">{item.title}</span>
          {where && <span className="block truncate text-[13.5px] leading-[20px] text-vf-muted">{where}</span>}
          {(item.going > 0 || item.waiting > 0 || item.state === "invited") && (
            <span className="mt-1.5 flex items-center gap-2 text-[13px] text-vf-muted">
              <Faces people={item.faces} />
              {item.waiting > 0 ? <span className="font-medium text-vf-ember">{item.waiting} waiting for you</span>
                : item.state === "invited" ? <span className="font-medium text-vf-ember">You're asked along</span>
                  : <span>{item.going} going</span>}
            </span>
          )}
        </span>
      </Link>
      <JoinButton item={item} />
    </li>
  );
}

function Days({ items }: { items: PlanItem[] }) {
  const week = new Set(planDays());
  const groups = new Map<string, PlanItem[]>();
  for (const i of items) {
    const d = harareDayOf(i.startsAt);
    const key = week.has(d) ? d : "later";
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  return (
    <>
      {Array.from(groups, ([d, list]) => (
        <section key={d} className="mt-6" aria-labelledby={`on-${d}`}>
          <h2 id={`on-${d}`} className="text-[15px] font-medium text-vf-muted">{d === "later" ? "Later" : dayName(d)}</h2>
          <ul className="mt-0.5 divide-y divide-vf-line">
            {list.map((i) => <Item key={i.key} item={d === "later" ? { ...i, from: planWhen(i.startsAt).split(",")[0] } : i} />)}
          </ul>
        </section>
      ))}
    </>
  );
}

function Past({ past, onAgain }: { past: PastPlan[]; onAgain: (p: PastPlan) => void }) {
  if (!past.length) return null;
  return (
    <section className="mt-9" aria-labelledby="past-plans" data-testid="past-plans">
      <h2 id="past-plans" className="text-[15px] font-medium text-vf-muted">This past week</h2>
      <ul className="mt-0.5 divide-y divide-vf-line">
        {past.map((p) => (
          <li key={p.id} className="flex items-center gap-3 py-3.5">
            <Link href={`/friends/plan/${p.id}`} className="flex-1 min-w-0 flex items-center gap-3">
              <Faces people={p.people} size={32} max={2} />
              <span className="min-w-0">
                <span className="block truncate text-[15px] text-vf-text">{p.title}</span>
                <span className="block truncate text-[13px] text-vf-muted">With {namesList(p.people.map((x) => x.name))}</span>
              </span>
            </Link>
            <VfButton size="sm" variant="secondary" onClick={() => onAgain(p)} data-testid={`again-${p.id}`}>Do it again</VfButton>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The same day and time next week, when that's close enough to plan. */
export function againStart(p: Pick<PastPlan, "title" | "startsAt" | "place" | "people">): PlanStart {
  const next = new Date(new Date(p.startsAt).getTime() + PLAN_DAYS * 86_400_000).toISOString();
  return { title: p.title, day: harareDayOf(next), time: clock(p.startsAt), invite: p.people, place: p.place.id != null || p.place.name !== "Place to be agreed" ? p.place : undefined };
}

export function PlansTab() {
  const { data, isLoading, isError, refetch } = usePlans();
  const [, go] = useLocation();
  const [scope, setScope] = useState<"all" | "mine">("all");
  const [day, setDay] = useState<string | null>(null);
  const [saying, setSaying] = useState(false);
  const [making, setMaking] = useState<PlanStart | null>(null);
  const [start, setStart] = useState<PlanStart>({});
  const make = (s: PlanStart = {}) => { setStart(s); setMaking(s); };

  // Home's "When are you free?" opens straight on it.
  const wanted = new URLSearchParams(useSearch()).get("free");
  useEffect(() => { if (wanted && data) { setSaying(true); go("/friends/plans", { replace: true }); } }, [wanted, !!data]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = (data?.items ?? []).filter((i) => (scope === "all" || isMine(i)) && (!day || harareDayOf(i.startsAt) === day));
  return (
    <div>
      <div className="mb-5 flex items-center justify-between gap-3">
        <h1 className="vf-h1 text-vf-text">Plans</h1>
        <VfButton leading={<Plus className="w-4 h-4" aria-hidden="true" />} onClick={() => make(day ? { day } : {})} data-testid="button-make-plan">Make a plan</VfButton>
      </div>
      {isLoading ? <CardsSkeleton /> : isError || !data ? (
        <EmptyState title="Your plans didn't load" body="Check your connection and try again." action={<VfButton variant="secondary" onClick={() => refetch()}>Try again</VfButton>} />
      ) : (
        <>
          <Circles circles={data.circles} invites={data.circleInvites} />
          <Week items={data.items} day={day} onDay={setDay} />
          <Free free={data.free} onEdit={() => setSaying(true)} onPlan={(m) => {
            const [d, part] = m.slot.split(":");
            const time = HOUR[part as keyof typeof HOUR];
            // Left open when that hour has already gone today.
            const ahead = new Date(`${d}T${time}:00+02:00`).getTime() > Date.now() + 3600_000;
            make({ day: d, time: ahead ? time : undefined, invite: m.people.filter((p) => p.isFriend) });
          }} />
          <SegmentedControl className="mt-5" label="Which plans" value={scope} onChange={(v) => setScope(v as typeof scope)}
            options={[{ value: "all", label: "All", testId: "plans-all" }, { value: "mine", label: "Mine", testId: "plans-mine" }]} />
          {items.length ? <Days items={items} /> : (
            <EmptyState
              title={day ? `Nothing ${day === planDays()[0] ? "today" : day === planDays()[1] ? "tomorrow" : `on ${dayName(day)}`} yet` : scope === "mine" ? "Nothing planned yet" : "A quiet week so far"}
              body={day || scope === "all" ? "Gym before work, coffee in Avondale, the match with friends. Someone has to ask first." : "Say you're in for something, or make your own."}
              action={<VfButton variant="secondary" onClick={() => make(day ? { day } : {})} data-testid="button-empty-plan">Make a plan</VfButton>}
            />
          )}
          {!day && <Past past={data.past} onAgain={(p) => make(againStart(p))} />}
          <div className="mt-9 border-t border-vf-line divide-y divide-vf-line">
            <GoRow href="/events" icon={CalendarDays} title="All events" note="Everything on, further ahead too" testId="link-friends-events" />
            {!data.circles.length && !data.circleInvites && <GoRow href="/circles" icon={CircleDot} title="Start a circle" note="A small group of friends, with its own chat and plans" testId="link-circles" />}
          </div>
          <FreeSheet free={data.free} open={saying} onOpenChange={setSaying} />
        </>
      )}
      <MakePlan open={!!making} onOpenChange={(o) => { if (!o) setMaking(null); }} start={start} />
    </div>
  );
}
