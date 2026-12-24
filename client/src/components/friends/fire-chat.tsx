// Fireside while it's on: three faces, one question at a time, and the clock.
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check } from "lucide-react";
import { Link } from "wouter";
import { BackButton } from "@/components/back-button";
import { MoreSheet, type MoreSubject } from "@/components/friends/more-sheet";
import { VfAvatar, VfButton, VfSheet } from "@/components/ui-vf";
import { ChatSkeleton } from "@/components/ui-vf/skeletons";
import { useFire, useFireAct, useLeaveFire, useSeat } from "@/hooks/use-fireside";
import { FIRESIDE_NAME, FIRESIDE_TEXT_MAX, PROMPT_GAP_S, type FireLine, type FireView } from "@shared/fireside";
import { unsafeText } from "@shared/friends-feed";

type Person = FireView["people"][number];

/** Ticks once a second, for the time left. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}
function timeLeft(ms: number): string {
  if (ms <= 0) return "Time's up";
  if (ms < 60_000) return "Less than a minute left";
  const m = Math.ceil(ms / 60_000);
  return `${m} ${m === 1 ? "minute" : "minutes"} left`;
}

/** A question from Destira. With answers to tap, you see the group's once you've picked yours. */
function Ask({ line, people, me, onPick }: { line: FireLine; people: Person[]; me: string; onPick: (choice: number) => void }) {
  const done = line.mine !== null;
  return (
    <li className="my-3 border-y border-vf-line py-4" data-testid={`fire-ask-${line.id}`}>
      <p className="text-[18px] leading-[25px] font-medium text-vf-text text-balance">{line.body}</p>
      {line.choices && (
        <div className="mt-3 flex flex-col gap-2" role="radiogroup" aria-label={line.body}>
          {line.choices.map((c, i) => {
            const who = (line.votes ?? []).filter((v) => v.choice === i && v.userId !== me).flatMap((v) => people.find((p) => p.userId === v.userId) ?? []);
            const mine = line.mine === i;
            return (
              <button key={c} type="button" role="radio" aria-checked={mine} onClick={() => !mine && onPick(i)} data-testid={`fire-choice-${line.id}-${i}`}
                className={`vf-press min-h-[48px] px-4 py-2 rounded-[14px] border text-left text-[15.5px] text-vf-text flex items-center gap-2 ${mine ? "border-vf-ember bg-vf-ember/[0.1]" : "border-vf-line"}`}>
                <span className="flex-1 min-w-0 break-words">{c}</span>
                {who.length > 0 && <span className="flex -space-x-1.5">{who.map((p) => <VfAvatar key={p.userId} size={24} src={p.photoUrl} name={p.name} seed={p.userId} />)}</span>}
                {mine && <Check className="w-4 h-4 shrink-0 text-vf-ember" aria-hidden="true" />}
              </button>
            );
          })}
          {!done && line.voted > 0 && <p className="text-[13.5px] text-vf-muted">{line.voted} answered. Pick yours to see.</p>}
        </div>
      )}
    </li>
  );
}

function Said({ line, prev, person, mine, onMore }: { line: FireLine; prev?: FireLine; person?: Person; mine: boolean; onMore: () => void }) {
  const first = prev?.from !== line.from;
  const text = "whitespace-pre-wrap break-words rounded-[20px] px-4 py-2.5 text-[16px] leading-[22px] text-vf-text text-left";
  if (mine) {
    return <li className={`flex justify-end ${first ? "mt-3" : "mt-1"}`}><p className={`${text} max-w-[82%] bg-vf-ember/[0.16] ${line.id < 0 ? "opacity-60" : ""}`} data-testid={`fire-line-${line.id}`}>{line.body}</p></li>;
  }
  return (
    <li className={`flex items-end gap-2 ${first ? "mt-3" : "mt-1"}`}>
      <span className="w-7 shrink-0">{first && <VfAvatar size={28} src={person?.photoUrl} name={person?.name} seed={line.from!} />}</span>
      <span className="max-w-[78%] min-w-0">
        {first && <span className="block pl-1 pb-0.5 text-[13px] text-vf-muted">{person?.name ?? "Someone who left"}</span>}
        <button type="button" onClick={onMore} disabled={!person} aria-label={`${person?.name ?? "Someone"}: ${line.body}. More`} className={`${text} max-w-full bg-vf-surface border border-vf-line`} data-testid={`fire-line-${line.id}`}>{line.body}</button>
      </span>
    </li>
  );
}

export function FireChat({ id, me, onOver }: { id: number; me: string; /** The time is up, or it isn't mine any more. */ onOver: () => void }) {
  const typedAt = useRef(0);
  const { data: fire, error } = useFire(id, () => Date.now() - typedAt.current < 4_000);
  const act = useFireAct(id, me);
  const leave = useLeaveFire(id);
  const seat = useSeat();
  const now = useNow();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [more, setMore] = useState<{ open: boolean; subject: MoreSubject | null }>({ open: false, subject: null });
  const [leaving, setLeaving] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);

  const over = !!fire && (fire.state === "picks" || now >= new Date(fire.endsAt).getTime());
  const gone = (error as any)?.status === 404;
  useEffect(() => { if (over || gone) onOver(); }, [over, gone]);

  useEffect(() => {
    const el = box.current;
    if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 120)}px`; }
  }, [text]);
  const last = fire?.lines.at(-1)?.id;
  // Follow the chat, unless they've scrolled up to read.
  useEffect(() => { const el = scroll.current; if (el && atEnd.current) el.scrollTop = el.scrollHeight; }, [last, fire?.typing.length]);

  const send = () => {
    const body = text.trim();
    if (!body || act.isPending) return;
    const unsafe = unsafeText(body);
    if (unsafe) return setProblem(unsafe === "money" ? "Asking for money isn't allowed on Destira." : "Keep numbers for later. If you pick each other at the end, your own chat opens.");
    atEnd.current = true;
    typedAt.current = 0;
    setText("");
    act.mutate({ do: "say", body }, { onError: (e: any) => { setText((t) => t || body); setProblem(e.message); } });
  };

  if (!fire) {
    return (
      <div className="h-dvh flex flex-col bg-vf-ink">
        {error && !gone ? (
          <div className="m-auto text-center px-6">
            <p className="vf-body text-vf-muted">The chat didn't load. We're trying again.</p>
          </div>
        ) : <div className="p-4"><ChatSkeleton /></div>}
      </div>
    );
  }
  const here = fire.people.filter((p) => !p.left);
  const alone = fire.people.every((p) => p.left || !p.came) && now - new Date(fire.startsAt).getTime() > 10 * 60_000;
  const lastAsk = [...fire.lines].reverse().find((l) => !l.from);
  const canAsk = !lastAsk || now - new Date(lastAsk.at).getTime() > PROMPT_GAP_S * 1000;
  const openPerson = (p: Person) => setMore({ open: true, subject: { type: "fireside", id, isMine: false, person: p } });
  return (
    <div className="h-dvh flex flex-col bg-vf-ink" data-testid="fire-chat">
      <header className="border-b border-vf-line pt-[env(safe-area-inset-top)]">
        <div className="max-w-[720px] mx-auto px-2 flex items-center gap-1 min-h-[56px]">
          <BackButton fallback="/friends" />
          <div className="flex-1 min-w-0">
            <h1 className="text-[16px] leading-[20px] font-medium text-vf-text truncate">{FIRESIDE_NAME}</h1>
            <p className="text-[13px] text-vf-muted" data-testid="fire-time">{timeLeft(new Date(fire.endsAt).getTime() - now)}</p>
          </div>
          <VfButton size="sm" variant="secondary" className="mr-2" onClick={() => setLeaving(true)} data-testid="button-fire-leave">Leave</VfButton>
        </div>
        <ul className="max-w-[720px] mx-auto px-4 pb-3 flex gap-2" aria-label="Your group">
          {fire.people.map((p) => (
            <li key={p.userId} className="flex-1 min-w-0">
              <button type="button" onClick={() => openPerson(p)} className="w-full min-h-[44px] flex flex-col items-center gap-1" aria-label={`${p.name}, ${p.left ? "left" : p.here ? "here" : "not here"}. More`} data-testid={`fire-person-${p.userId}`}>
                <VfAvatar size={48} src={p.photoUrl} name={p.name} seed={p.userId} className={p.here ? "" : "opacity-45"} />
                <span className="max-w-full truncate text-[13px] text-vf-text">{p.name}</span>
                <span className="max-w-full truncate -mt-1 text-[12.5px] text-vf-muted">{p.left ? "Left" : p.here ? p.area ?? "Here" : p.came ? "Away" : "Not here yet"}</span>
              </button>
            </li>
          ))}
        </ul>
      </header>

      <div ref={scroll} className="flex-1 overflow-y-auto px-4 pb-3" data-testid="fire-lines"
        onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
        <ol className="max-w-[720px] mx-auto" aria-live="polite" aria-relevant="additions">
          {fire.lines.map((l, i) => l.from ? (
            <Said key={l.id} line={l} prev={fire.lines[i - 1]} mine={l.from === me} person={fire.people.find((p) => p.userId === l.from)}
              onMore={() => { const p = fire.people.find((x) => x.userId === l.from); if (p) setMore({ open: true, subject: { type: "fireside_line", id: l.id, isMine: false, person: p } }); }} />
          ) : (
            <Ask key={l.id} line={l} people={fire.people} me={me} onPick={(choice) => act.mutate({ do: "vote", line: l.id, choice })} />
          ))}
        </ol>
        {alone && (
          <div className="max-w-[720px] mx-auto mt-4" data-testid="fire-alone">
            <p className="text-[16px] font-medium text-vf-text">{fire.people.some((p) => p.left) ? "Everyone else has left." : "Nobody else has come yet."}</p>
            <p className="mt-0.5 vf-small text-vf-muted">That's on them, not you. You can keep waiting, or:</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <VfButton size="sm" variant="secondary" loading={seat.isPending} disabled={seat.isSuccess} onClick={() => seat.mutate("mixed")} data-testid="button-fire-tomorrow">{seat.isSuccess ? "Seat saved for tomorrow" : "Save a seat for tomorrow"}</VfButton>
              <Link href="/lounge" className="vf-press min-h-[44px] px-4 inline-flex items-center rounded-full text-[14.5px] text-vf-text underline underline-offset-4 decoration-vf-line">See the Lounge</Link>
            </div>
          </div>
        )}
        <p className="max-w-[720px] mx-auto mt-2 min-h-[20px] text-[13px] text-vf-muted" aria-live="polite" data-testid="fire-typing">
          {fire.typing.length > 0 && `${fire.typing.join(" and ")} ${fire.typing.length === 1 ? "is" : "are"} typing`}
        </p>
      </div>

      <div className="vf-composer border-t border-vf-line bg-vf-ink px-3 pt-2 pb-[max(12px,env(safe-area-inset-bottom))]">
        <div className="max-w-[720px] mx-auto">
          <div className="mb-2 flex gap-4 px-1">
            {([["prompt", "Another question"], ["game", "Quick pick"]] as const).map(([kind, label]) => (
              <button key={kind} type="button" disabled={!canAsk || act.isPending || !here.length} onClick={() => { atEnd.current = true; act.mutate({ do: "next", kind }); }} data-testid={`button-fire-${kind}`}
                className="min-h-[44px] -my-1.5 text-[14px] font-medium text-vf-muted hover:text-vf-text disabled:opacity-40">{label}</button>
            ))}
          </div>
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <textarea
              ref={box}
              rows={1}
              value={text}
              onChange={(e) => { setText(e.target.value.slice(0, FIRESIDE_TEXT_MAX)); setProblem(null); typedAt.current = e.target.value ? Date.now() : 0; }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) { e.preventDefault(); send(); } }}
              aria-label="Message the group"
              placeholder="Message the group"
              className="flex-1 min-w-0 min-h-[44px] resize-none rounded-[22px] px-4 py-[11px] text-[16px] leading-[22px] bg-vf-surface border border-vf-line text-vf-text placeholder:text-vf-faint outline-none focus:border-vf-text/25"
              data-testid="input-fire"
            />
            <button type="submit" disabled={!text.trim() || act.isPending} aria-label="Send" data-testid="button-fire-send"
              className="vf-press shrink-0 w-11 h-11 rounded-full flex items-center justify-center bg-vf-ember text-vf-ink disabled:opacity-40"><ArrowUp className="w-5 h-5" strokeWidth={2.25} /></button>
          </form>
          {problem && <p role="alert" className="mt-2 px-1 text-[13.5px] text-[color:var(--vf-danger)]" data-testid="text-fire-error">{problem}</p>}
        </div>
      </div>

      {more.subject && <MoreSheet open={more.open} onOpenChange={(open) => setMore((m) => ({ ...m, open }))} subject={more.subject} />}
      <VfSheet open={leaving} onOpenChange={setLeaving} title="Leave tonight's group?" data-testid="sheet-fire-leave">
        <p className="vf-small text-vf-muted mb-4">The others carry on without you. You can't come back in, and you won't be able to pick anyone at the end.</p>
        <VfButton variant="destructive" fullWidth loading={leave.isPending} onClick={() => leave.mutate(undefined, { onSuccess: () => { setLeaving(false); onOver(); } })} data-testid="button-fire-leave-yes">Leave</VfButton>
      </VfSheet>
    </div>
  );
}
