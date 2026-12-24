// Make a plan in a few taps: what, when, who, where. Popular choices come
// first, and every answer can be changed by tapping it.
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, MapPin, Minus, Plus, Search } from "lucide-react";
import { useLocation } from "wouter";
import { VfAvatar, VfButton, VfSheet } from "@/components/ui-vf";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { useMakePlan, useMyFriends } from "@/hooks/use-plans";
import { useProfile } from "@/hooks/use-profiles";
import {
  BOARD_AUDIENCES, BOARD_MIN_LEAD_MIN, BOARD_PLACE_MAX, BOARD_SEATS_MAX, BOARD_TITLE_MAX, BOARD_WHO, type BoardAudience, type BoardPlace, type BoardWho,
} from "@shared/board";
import { publicTextProblem, type FriendPerson } from "@shared/friends-feed";
import { dayName, namesList, planDays } from "@shared/plans";
import { Chip } from "./bits";
import { planWhen } from "./plan-bits";

/** What the form already knows when it opens. */
export interface PlanStart {
  title?: string;
  /** YYYY-MM-DD */
  day?: string;
  /** "15:00" */
  time?: string;
  invite?: Pick<FriendPerson, "userId" | "name" | "photoUrl">[];
  place?: BoardPlace;
  postId?: number;
  /** The friend's chat it's made in: it shows there, and that's where you stay. */
  matchId?: number;
}

const IDEAS = ["Coffee", "Braai", "Watch the match", "A walk", "Gym", "Movies", "Games night", "Try a new place", "Church", "Live music"];
const TIMES = ["08:00", "10:00", "13:00", "15:00", "18:00", "20:00"];
const STEPS = ["what", "when", "who", "where"] as const;
type Step = (typeof STEPS)[number];
const ASK: Record<Step, string> = { what: "What's the plan?", when: "When?", who: "Who's it for?", where: "Where?" };
const FIELD = "w-full h-12 rounded-[14px] border border-vf-line bg-transparent px-4 text-[16px] text-vf-text placeholder:text-vf-faint outline-none focus:border-vf-text/30";
const at = (day: string, time: string) => `${day}T${time}:00+02:00`;
const tooSoon = (day: string, time: string) => new Date(at(day, time)).getTime() < Date.now() + BOARD_MIN_LEAD_MIN * 60_000;

function PickFriends({ friends, picked, onPick }: { friends: FriendPerson[]; picked: Set<string>; onPick: (id: string) => void }) {
  return (
    <ul className="-mx-6 px-6 flex gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Your friends">
      {friends.map((f) => {
        const on = picked.has(f.userId);
        return (
          <li key={f.userId} className="shrink-0">
            <button type="button" aria-pressed={on} onClick={() => onPick(f.userId)} className="vf-press w-[68px] flex flex-col items-center gap-1.5" data-testid={`ask-${f.userId}`}>
              <span className={`relative inline-flex rounded-full p-0.5 border-2 ${on ? "border-vf-ember" : "border-transparent"}`}>
                <VfAvatar size={52} src={f.photoUrl} name={f.name} seed={f.userId} />
                {on && <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-vf-ember text-vf-ink inline-flex items-center justify-center"><Check className="w-3 h-3" strokeWidth={3} aria-hidden="true" /></span>}
              </span>
              <span className={`w-full truncate text-center text-[13px] ${on ? "text-vf-text font-medium" : "text-vf-muted"}`}>{f.name}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function MakePlan({ open, onOpenChange, start }: { open: boolean; onOpenChange: (o: boolean) => void; start: PlanStart }) {
  const [, go] = useLocation();
  const keyboard = useKeyboardInset();
  const make = useMakePlan();
  const { data: friends } = useMyFriends(open);
  const gender = (useProfile().data as any)?.gender;
  const [step, setStep] = useState<Step>("what");
  const [title, setTitle] = useState("");
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [audience, setAudience] = useState<BoardAudience>("friends");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [seats, setSeats] = useState(3);
  const [who, setWho] = useState<BoardWho>("anyone");
  const [place, setPlace] = useState<BoardPlace | null>(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const asked = start.invite ?? [];
    setTitle(start.title ?? ""); setDay(start.day ?? ""); setTime(start.time ?? "");
    setPicked(new Set(asked.map((p) => p.userId))); setAudience(asked.length ? "invited" : "friends");
    setSeats(Math.max(3, asked.length)); setWho("anyone"); setPlace(start.place ?? null); setQ(""); setError(null);
    setStep(!start.title ? "what" : !start.day || !start.time ? "when" : "who");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // Nobody to ask yet: it can only be for everyone.
  const alone = !!friends && friends.length === 0;
  useEffect(() => { if (open && alone) setAudience("everyone"); }, [open, alone]);

  const publicOnly = audience === "everyone";
  const { data: found } = useQuery<BoardPlace[]>({ queryKey: [`/api/board/places?q=${encodeURIComponent(q.trim())}`], enabled: open && step === "where", placeholderData: (prev) => prev });
  const days = useMemo(() => planDays(), [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = (friends ?? []).filter((f) => picked.has(f.userId)).map((f) => f.name);
  const least = Math.max(1, picked.size);
  const table = audience === "invited" ? least : Math.max(least, seats);

  const said: Record<Step, string> = {
    what: title.trim(),
    when: day && time ? planWhen(at(day, time)) : "",
    who: audience === "invited" ? (names.length ? namesList(names) : "") : [BOARD_AUDIENCES.find((a) => a.value === audience)!.label, `${table} ${table === 1 ? "seat" : "seats"}`].join(", "),
    where: "",
  };
  const problem: Record<Step, string | null> = {
    what: title.trim().length < 3 ? "Give it a few words." : null,
    when: !day || !time ? "Pick a day and a time." : tooSoon(day, time) ? `At least ${BOARD_MIN_LEAD_MIN} minutes from now, so people can answer.` : null,
    who: audience === "invited" && !picked.size ? "Pick at least one friend." : publicOnly ? publicTextProblem(title) : null,
    where: publicOnly && place?.id == null ? "Pick a public place from the list." : null,
  };
  const on = STEPS.indexOf(step);
  const next = (skip?: Partial<Record<Step, null>>) => {
    const p = skip && step in skip ? null : problem[step];
    setError(p);
    if (!p) setStep(STEPS[Math.min(on + 1, STEPS.length - 1)]);
  };
  const share = async () => {
    const stuck = STEPS.find((s) => problem[s]);
    if (stuck) { setStep(stuck); return setError(problem[stuck]); }
    try {
      const p = await make.mutateAsync({
        title: title.trim(), startsAt: at(day, time), seats: table, audience, who: publicOnly ? who : "anyone", invite: Array.from(picked), postId: start.postId, matchId: start.matchId,
        ...(place?.id != null ? { placeId: place.id } : { placeText: place?.name ?? q.trim() }),
      });
      onOpenChange(false);
      if (!start.matchId || !picked.has(start.invite?.[0]?.userId ?? "")) go(`/friends/plan/${p.id}`);
    } catch (e: any) { setError(e.message); }
  };
  const pick = (id: string) => { setError(null); setPicked((old) => { const n = new Set(old); if (!n.delete(id) && n.size < BOARD_SEATS_MAX) n.add(id); return n; }); };
  const whos = BOARD_WHO.filter((w) => w.value === "anyone" || (w.value === "women" ? gender === "woman" : gender === "man"));

  return (
    <VfSheet open={open} onOpenChange={onOpenChange} title={ASK[step]} data-testid="sheet-make-plan"
      className={keyboard ? "max-sm:!bottom-[var(--kb)] max-sm:!max-h-[calc(100dvh-var(--kb)-12px)]" : undefined}
      style={{ "--kb": `${keyboard}px` } as React.CSSProperties}
      footer={<>
        {error && <p role="alert" className="mb-3 text-[14px] text-[color:var(--vf-danger)]" data-testid="text-plan-error">{error}</p>}
        {step === "where"
          ? <VfButton fullWidth size="lg" loading={make.isPending} onClick={share} data-testid="button-share-plan">{audience === "invited" && names.length ? `Ask ${namesList(names)}` : "Share plan"}</VfButton>
          : <VfButton fullWidth size="lg" onClick={() => next()} data-testid="button-plan-next">Next</VfButton>}
      </>}>
      {on > 0 && (
        <ul className="mb-5 border-y border-vf-line divide-y divide-vf-line">
          {STEPS.slice(0, on).map((s) => (
            <li key={s}>
              <button type="button" onClick={() => { setError(null); setStep(s); }} aria-label={`Change: ${said[s]}`} className="w-full min-h-[44px] flex items-center justify-between gap-3 text-left" data-testid={`plan-said-${s}`}>
                <span className="truncate text-[15px] text-vf-text">{said[s]}</span>
                <span className="shrink-0 text-[13px] text-vf-muted">Change</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {step === "what" && (
        <>
          <input value={title} onChange={(e) => { setTitle(e.target.value.slice(0, BOARD_TITLE_MAX)); setError(null); }} onKeyDown={(e) => { if (e.key === "Enter") next(); }}
            placeholder="Coffee before work" aria-label="What's the plan?" enterKeyHint="next" className={FIELD} data-testid="input-plan-title" />
          <div className="mt-4 flex flex-wrap gap-2">
            {IDEAS.map((i) => <Chip key={i} on={title === i} testId={`idea-${i}`} onClick={() => { setTitle(i); next({ what: null }); }}>{i}</Chip>)}
          </div>
        </>
      )}

      {step === "when" && (
        <>
          <div className="flex flex-wrap gap-2">
            {days.map((d) => <Chip key={d} on={day === d} testId={`plan-day-${d}`} onClick={() => { setDay(d); setError(null); }}>{dayName(d)}</Chip>)}
          </div>
          <div className="mt-6 grid grid-cols-3 gap-2">
            {TIMES.map((t) => {
              const over = !!day && tooSoon(day, t);
              return (
                <button key={t} type="button" aria-pressed={time === t} disabled={over} onClick={() => { setTime(t); setError(null); }} data-testid={`plan-time-${t}`}
                  className={`vf-press h-11 rounded-[12px] border vf-figure text-[15px] disabled:opacity-30 ${time === t ? "border-vf-ember bg-vf-ember/[0.1] text-vf-text font-medium" : "border-vf-line text-vf-muted"}`}>{t}</button>
              );
            })}
          </div>
          <label className="mt-4 flex items-center justify-between gap-4 text-[15px] text-vf-text">
            Another time
            <input type="time" value={time} onChange={(e) => { setTime(e.target.value); setError(null); }} className="h-11 rounded-[12px] border border-vf-line bg-transparent px-3 text-[16px] text-vf-text" data-testid="input-plan-time" />
          </label>
        </>
      )}

      {step === "who" && (
        <>
          <div className="border-b border-vf-line -mt-1" role="radiogroup" aria-label="Who can see it">
            {BOARD_AUDIENCES.filter((a) => !alone || a.value === "everyone").map((a) => (
              <button key={a.value} type="button" role="radio" aria-checked={audience === a.value} onClick={() => { setAudience(a.value); setError(null); if (a.value === "everyone" && place?.id == null) setPlace(null); }}
                className="w-full min-h-[50px] flex items-center justify-between gap-3 text-left text-[16px] text-vf-text" data-testid={`plan-for-${a.value}`}>
                {a.label}{audience === a.value && <Check className="w-5 h-5 text-vf-ember" aria-hidden="true" />}
              </button>
            ))}
          </div>
          {!!friends?.length && (
            <div className="mt-5">
              <h3 className="mb-3 text-[15px] font-medium text-vf-text">Ask along</h3>
              <PickFriends friends={friends} picked={picked} onPick={pick} />
            </div>
          )}
          {audience !== "invited" && (
            <div className="mt-5 flex items-center justify-between">
              <span className="text-[15px] text-vf-text">Seats, besides you</span>
              <span className="flex items-center gap-2">
                <button type="button" onClick={() => setSeats(Math.max(least, table - 1))} disabled={table <= least} className="w-11 h-11 rounded-full border border-vf-line inline-flex items-center justify-center text-vf-text disabled:opacity-30" aria-label="Fewer seats"><Minus className="w-4 h-4" /></button>
                <span className="w-6 text-center vf-figure text-[17px] text-vf-text" aria-live="polite" data-testid="text-plan-seats">{table}</span>
                <button type="button" onClick={() => setSeats(Math.min(BOARD_SEATS_MAX, table + 1))} disabled={table >= BOARD_SEATS_MAX} className="w-11 h-11 rounded-full border border-vf-line inline-flex items-center justify-center text-vf-text disabled:opacity-30" aria-label="More seats"><Plus className="w-4 h-4" /></button>
              </span>
            </div>
          )}
          {publicOnly && whos.length > 1 && (
            <div className="mt-5 flex flex-wrap gap-2">{whos.map((w) => <Chip key={w.value} on={who === w.value} testId={`plan-who-${w.value}`} onClick={() => setWho(w.value)}>{w.label}</Chip>)}</div>
          )}
          {publicOnly && <p className="mt-4 text-[13px] leading-[18px] text-vf-faint">Friends you ask are in when they say yes. Anyone else asks, and you decide.</p>}
        </>
      )}

      {step === "where" && (
        <>
          <div className="relative">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-vf-faint" aria-hidden="true" />
            <input value={place ? place.name : q} onChange={(e) => { setPlace(null); setQ(e.target.value.slice(0, BOARD_PLACE_MAX)); setError(null); }}
              placeholder={publicOnly ? "Search malls, cafés and venues" : "My place, or search"} aria-label="Where?" className={`${FIELD} !pl-11`} data-testid="input-plan-place" />
          </div>
          <ul className="mt-2 divide-y divide-vf-line">
            {!publicOnly && !place && q.trim().length > 1 && (
              <li><button type="button" onClick={() => setPlace({ id: null, name: q.trim(), detail: "" })} className="w-full min-h-[52px] flex items-center gap-3 text-left text-[15px] text-vf-text" data-testid="place-typed"><MapPin className="w-[18px] h-[18px] text-vf-muted shrink-0" aria-hidden="true" /><span className="truncate">Use “{q.trim()}”</span></button></li>
            )}
            {(found ?? []).filter((p) => !place || p.id === place.id).slice(0, 6).map((p) => (
              <li key={p.id}>
                <button type="button" aria-pressed={place?.id === p.id} onClick={() => { setPlace(p); setError(null); }} className="w-full min-h-[56px] py-2 flex items-center gap-3 text-left" data-testid={`place-${p.id}`}>
                  <span className="flex-1 min-w-0"><span className="block truncate text-[15px] text-vf-text">{p.name}</span><span className="block truncate text-[13px] text-vf-muted">{p.detail}</span></span>
                  {place?.id === p.id && <Check className="w-5 h-5 text-vf-ember shrink-0" aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[13px] leading-[18px] text-vf-faint">
            {publicOnly ? "Public places only, because people you haven't met may come." : "Leave it empty to agree on a place in the chat."}
          </p>
        </>
      )}
    </VfSheet>
  );
}
