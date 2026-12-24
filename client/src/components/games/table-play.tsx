// What a player sees at the table while a game is on: writing (Two Truths
// only), the count, the question, and its answer in the same place.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { AnswerRow, Clock, type RowState } from "@/components/games/parts";
import { VfAvatar, VfButton } from "@/components/ui-vf";
import { haptic } from "@/lib/haptics";
import { useSecondsLeft, type LiveTable } from "@/lib/room-games";
import { cn } from "@/lib/utils";
import { GUESS_MAX, STATEMENT_MAX, WORD_MAX, type TableQuestion, type TableResult, type TableView } from "@shared/room-games";

type Of<T, K> = Extract<T, { type: K }>;
interface PlayProps {
  t: TableView;
  offset: number;
  move: LiveTable["move"];
  onError: (e: any) => void;
}
const FIELD = "w-full h-[52px] px-4 text-[16px] rounded-[14px] bg-vf-surface border border-vf-line text-vf-text placeholder:text-vf-faint outline-none focus:border-vf-ember disabled:opacity-60";

/** "Rudo, Farai and 3 more", with you first. */
export function people(ids: string[], t: TableView, max = 3): string {
  const names = [...ids].sort((a, b) => Number(b === t.me.id) - Number(a === t.me.id))
    .map((id) => (id === t.me.id ? "You" : t.players.find((p) => p.id === id)?.name ?? "Someone"));
  const shown = names.slice(0, max);
  const more = names.length - shown.length;
  if (more > 0) return `${shown.join(", ")} and ${more} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown[0] ?? "";
}

export function CountIn({ t, offset }: { t: TableView; offset: number }) {
  const n = useSecondsLeft(t.endsAt, offset);
  return (
    <div className="flex-1 flex flex-col items-center justify-center pb-24" data-testid="count-in">
      <p className="text-[16px] text-vf-muted">Starting in</p>
      <p className="font-serif text-[104px] leading-[112px] tabular-nums" role="timer">{Math.max(1, n)}</p>
    </div>
  );
}

export function WriteThree({ t, offset, move, onError }: PlayProps) {
  const [text, setText] = useState(["", "", ""]);
  const [lie, setLie] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = text.every((s) => s.trim()) && lie !== null;
  const waiting = t.players.filter((p) => p.here && !p.done).length;
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try {
      await move("write", { statements: text, lie });
      haptic.tick();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="pt-4 pb-8" data-testid="write-three">
      {t.endsAt != null && <Clock startsAt={t.startsAt} endsAt={t.endsAt} offset={offset} />}
      {t.me.wrote ? (
        <div className="pt-12">
          <h2 className="vf-h2">Yours are in.</h2>
          <p className="mt-2 text-[16px] text-vf-muted" role="status">{waiting ? `Waiting for ${waiting} more.` : "Starting now."}</p>
        </div>
      ) : !t.me.seated ? (
        <p className="pt-12 text-[16px] text-vf-muted">Everyone is writing.</p>
      ) : (
        <form onSubmit={send} className="mt-6">
          <h2 className="vf-h2">Write three things about yourself</h2>
          <p className="mt-1 text-[15px] text-vf-muted">Two true, one not. Then mark the lie.</p>
          <div className="mt-5 space-y-3" role="radiogroup" aria-label="Which one is the lie">
            {text.map((s, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  value={s}
                  onChange={(e) => setText((cur) => cur.map((x, k) => (k === i ? e.target.value : x)))}
                  maxLength={STATEMENT_MAX}
                  placeholder={["I've met a president", "I can't swim", "I have a twin"][i]}
                  aria-label={`Statement ${i + 1}`}
                  autoComplete="off"
                  className={cn(FIELD, "flex-1 min-w-0")}
                  data-testid={`statement-${i}`}
                />
                <button
                  type="button" role="radio" aria-checked={lie === i} aria-label={`Statement ${i + 1} is the lie`}
                  onClick={() => setLie(i)}
                  className={cn("vf-press shrink-0 h-[52px] w-[60px] rounded-[14px] border text-[15px] font-medium", lie === i ? "border-transparent bg-vf-text text-vf-ink" : "border-vf-line text-vf-muted")}
                  data-testid={`lie-${i}`}
                >
                  Lie
                </button>
              </div>
            ))}
          </div>
          <VfButton type="submit" size="lg" fullWidth className="mt-5" disabled={!ready} loading={busy} data-testid="button-hand-in">Hand in</VfButton>
        </form>
      )}
    </div>
  );
}

export function QuestionView(props: PlayProps) {
  const { t, offset, move, onError } = props;
  const q = t.question!;
  // Shown as chosen at once; taken back if it didn't get there.
  const [mine, setMine] = useState<string | number | null>(null);
  const picked = t.me.answer ?? mine;
  const asking = t.phase === "ask";
  const pick = async (v: string | number) => {
    if (picked !== null) return;
    haptic.tick();
    setMine(v);
    try {
      await move("answer", { round: t.round, v });
    } catch (e) {
      setMine(null);
      onError(e);
    }
  };
  const shared = { ...props, picked, pick, can: asking && t.me.seated && picked === null };
  return (
    <div className="pt-2 pb-8" data-testid="question" data-round={t.round} data-phase={t.phase}>
      {asking && t.endsAt != null ? <Clock startsAt={t.startsAt} endsAt={t.endsAt} offset={offset} /> : <div className="h-6" />}
      <div className="mt-5 short:mt-3">
        {q.type === "choice" && <Choice {...shared} q={q} r={t.result as Of<TableResult, "choice"> | null} />}
        {q.type === "sides" && <Sides {...shared} q={q} r={t.result as Of<TableResult, "sides"> | null} />}
        {q.type === "people" && <PeopleVote {...shared} q={q} r={t.result as Of<TableResult, "people"> | null} />}
        {q.type === "word" && <Word {...shared} q={q} r={t.result as Of<TableResult, "word"> | null} />}
        {q.type === "emoji" && <Emoji {...shared} q={q} r={t.result as Of<TableResult, "emoji"> | null} />}
        {q.type === "statements" && <Statements {...shared} q={q} r={t.result as Of<TableResult, "statements"> | null} />}
      </div>
    </div>
  );
}

type Shared<K> = PlayProps & { q: Of<TableQuestion, K>; r: Of<TableResult, K> | null; picked: any; pick: (v: string | number) => void; can: boolean };

/** One line under the answers, always the same height. */
const Verdict = ({ children }: { children?: React.ReactNode }) => (
  <p className="mt-4 short:mt-2 min-h-[48px] text-[16px] leading-6" role="status" data-testid="verdict">{children}</p>
);
/** Between answering and the result: who the table is waiting for. */
function waitingFor(t: TableView, except?: string): string {
  const n = t.players.filter((p) => p.here && !p.done && p.id !== except && p.id !== t.me.id).length;
  return n ? `Waiting for ${n} more.` : "";
}
const share = (n: number, all: number) => (all ? n / all : 0);

function Choice({ t, q, r, picked, pick, can }: Shared<"choice">) {
  const all = r ? r.picks.reduce((n, p) => n + p.length, 0) : 0;
  const got = r?.gained[t.me.id] ?? 0;
  return (
    <>
      {/* Two or three lines fit without the answers moving. */}
      <h2 className="vf-h2 min-h-[84px] short:min-h-[56px] text-balance" data-testid="question-text">{q.text}</h2>
      <div className="mt-6 short:mt-4 space-y-2.5 short:space-y-2">
        {q.options.map((o, i) => (
          <AnswerRow
            key={o}
            state={(!r ? (picked === i ? "mine" : "open") : i === r.correct ? "right" : picked === i ? "wrong" : "plain") as RowState}
            share={r ? share(r.picks[i].length, all) : undefined}
            count={r?.picks[i].length}
            disabled={!can}
            onPick={r ? undefined : () => pick(i)}
            testId={`option-${i}`}
          >
            {o}
          </AnswerRow>
        ))}
      </div>
      <Verdict>
        {!r ? (picked !== null ? waitingFor(t) : q.double ? "Last one. It counts double." : "")
          : got ? `Right. ${got} points.`
            : `${!t.me.seated ? "" : picked === null ? "No answer. " : "Not this time. "}${r.picks[r.correct].length ? `${people(r.picks[r.correct], t)} got it.` : "Nobody got it."}`}
      </Verdict>
    </>
  );
}

function Sides({ t, q, r, picked, pick, can }: Shared<"sides">) {
  const all = r ? r.a.length + r.b.length : 0;
  const side = (k: "a" | "b") => {
    const ids = r?.[k] ?? [];
    return (
      <div key={k}>
        <AnswerRow state={picked === k ? "mine" : r ? "plain" : "open"} share={r ? share(ids.length, all) : undefined} count={r ? ids.length : undefined} disabled={!can} onPick={r ? undefined : () => pick(k)} testId={`side-${k}`}>
          <span className="block py-3 text-[19px] leading-[26px] font-medium text-vf-text">{q[k]}</span>
        </AnswerRow>
        <p className="mt-1.5 h-5 px-1 text-[14px] leading-5 text-vf-muted truncate">{r ? people(ids, t) || "Nobody" : ""}</p>
      </div>
    );
  };
  const withMe = r && picked ? r[picked as "a" | "b"].length - 1 : 0;
  return (
    <>
      <h2 className="vf-h2 mb-5" data-testid="question-text">Would you rather</h2>
      <div className="space-y-2">{side("a")}{side("b")}</div>
      <Verdict>
        {!r ? (picked !== null ? waitingFor(t) : "")
          : !picked ? ""
            : withMe === 0 ? (all > 1 ? "Just you on that side." : "")
              : `${withMe === 1 ? "One other person" : `${withMe} others`} picked the same as you.`}
      </Verdict>
    </>
  );
}

function PeopleVote({ t, q, r, picked, pick, can }: Shared<"people">) {
  const top = r?.votes[0]?.n ?? 0;
  const all = r ? r.votes.reduce((n, v) => n + v.n, 0) : 0;
  const winners = r ? r.votes.filter((v) => v.n === top && top > 0) : [];
  return (
    <>
      <p className="text-[16px] text-vf-muted">Who's most likely to</p>
      <h2 className="vf-h2 mt-1 min-h-[56px] text-balance" data-testid="question-text">{q.text}</h2>
      <div className="mt-5 space-y-2.5">
        {q.candidates.map((c) => {
          const n = r?.votes.find((v) => v.id === c.id)?.n ?? 0;
          const self = c.id === t.me.id;
          return (
            <AnswerRow
              key={c.id}
              state={picked === c.id ? "mine" : r && !(n === top && top > 0) ? "plain" : "open"}
              share={r ? share(n, all) : undefined}
              count={r ? n : undefined}
              disabled={!can || self}
              onPick={r || self ? undefined : () => pick(c.id)}
              testId={`person-${c.id}`}
            >
              <span className="flex items-center gap-3">
                <VfAvatar name={c.name} seed={c.id} size={32} />
                <span className="min-w-0 truncate">{self ? "You" : c.name}</span>
              </span>
            </AnswerRow>
          );
        })}
      </div>
      <Verdict>
        {!r ? (picked !== null ? waitingFor(t) : "Votes are secret.")
          : !winners.length ? "No votes on that one."
            : winners.length > 1 ? "A tie."
              : winners[0].id === t.me.id ? "That's you, says the room." : `${winners[0].name}, says the room.`}
      </Verdict>
    </>
  );
}

function Word({ t, q, r, picked, pick, can, offset }: Shared<"word">) {
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const go = useRef(() => {});
  go.current = () => { if (can && draft.trim()) pick(draft.trim()); };
  useEffect(() => {
    if (!r) input.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // What's typed when time runs out counts: nobody loses a word to a button.
  useEffect(() => {
    if (t.phase !== "ask" || t.endsAt == null) return;
    const timer = setTimeout(() => go.current(), Math.max(0, t.endsAt - Date.now() - offset - 350));
    return () => clearTimeout(timer);
  }, [t.phase, t.endsAt, offset]);
  const got = r?.gained[t.me.id] ?? 0;
  return (
    <>
      <h2 className="vf-h2 min-h-[56px] text-balance" data-testid="question-text">{q.text}</h2>
      {!r ? (
        <form className="mt-5 flex gap-2" onSubmit={(e) => { e.preventDefault(); go.current(); }}>
          <input
            ref={input}
            value={picked !== null ? String(picked) : draft}
            onChange={(e) => setDraft(e.target.value)}
            readOnly={picked !== null}
            disabled={!t.me.seated}
            maxLength={WORD_MAX}
            placeholder="First thing you think of"
            aria-label="Your answer"
            autoComplete="off" autoCapitalize="none" enterKeyHint="done"
            className={cn(FIELD, "flex-1 min-w-0", picked !== null && "border-vf-ember")}
            data-testid="input-word"
          />
          <VfButton type="submit" size="lg" disabled={!can || !draft.trim()} data-testid="button-word">Lock in</VfButton>
        </form>
      ) : (
        <ul className="mt-5 space-y-2.5" data-testid="word-groups">
          {r.groups.length === 0 && <li className="text-[16px] text-vf-muted">Nobody wrote anything.</li>}
          {r.groups.slice(0, 6).map((g) => {
            const ours = g.ids.includes(t.me.id);
            return (
              <li key={g.word} className={cn("px-4 py-3 rounded-[14px] border bg-vf-surface", ours ? "border-vf-ember" : "border-vf-line")}>
                <span className="flex items-baseline justify-between gap-3">
                  <span className={cn("min-w-0 truncate text-[17px]", g.ids.length > 1 && "font-semibold")}>{g.word}</span>
                  {g.ids.length > 1 && <span className="shrink-0 text-[14px] tabular-nums">{g.ids.length} matched</span>}
                </span>
                <span className="block text-[14px] leading-5 text-vf-muted truncate">{people(g.ids, t)}</span>
              </li>
            );
          })}
        </ul>
      )}
      <Verdict>
        {!r ? (picked !== null ? waitingFor(t) || "Locked in." : "")
          : got ? `${got} points.` : picked !== null ? "Nobody matched you this time." : ""}
      </Verdict>
    </>
  );
}

function Emoji({ t, q, r, move, onError }: Shared<"emoji">) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [missed, setMissed] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const solved = t.me.correct === true;
  const got = r?.gained[t.me.id] ?? 0;
  useEffect(() => {
    if (!r) input.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const guess = async (e: FormEvent) => {
    e.preventDefault();
    const v = draft.trim();
    if (!v || busy || solved) return;
    setBusy(true);
    try {
      const { correct } = await move("answer", { round: t.round, v });
      if (correct) haptic.tick();
      else {
        setMissed(v);
        setDraft("");
      }
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
      input.current?.focus({ preventScroll: true });
    }
  };
  return (
    <>
      <p className="text-[14px] text-vf-muted">{q.category}</p>
      <h2 className="mt-2 text-[52px] leading-[68px] break-words" data-testid="question-text">{q.emoji}</h2>
      <p className={cn("mt-3 min-h-[32px]", r ? "vf-h2" : "text-[17px] leading-8 tracking-[0.12em] whitespace-pre-wrap font-mono text-vf-muted")} data-testid="emoji-answer">{r ? r.answer : q.hint}</p>
      {!r ? (
        <form className="mt-5 flex gap-2" onSubmit={guess}>
          <input
            ref={input}
            value={draft}
            onChange={(e) => { setDraft(e.target.value); setMissed(null); }}
            readOnly={solved}
            disabled={!t.me.seated}
            maxLength={GUESS_MAX}
            placeholder={solved ? "You got it" : "Your guess"}
            aria-label="Your guess"
            autoComplete="off" autoCapitalize="none" enterKeyHint="go"
            className={cn(FIELD, "flex-1 min-w-0")}
            style={solved ? { borderColor: "var(--vf-success)" } : undefined}
            data-testid="input-guess"
          />
          <VfButton type="submit" size="lg" disabled={solved || !draft.trim() || !t.me.seated} aria-busy={busy} data-testid="button-guess">
            Guess{busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
          </VfButton>
        </form>
      ) : null}
      <Verdict>
        {!r ? (solved ? `You got it. ${waitingFor(t)}` : missed ? `Not “${missed}”. Try again.` : "")
          : r.got.length === 0 ? "Nobody got it."
            : got ? `${got} points.${r.got[0] === t.me.id && r.got.length > 1 ? " You were first." : ""}` : `${people(r.got, t)} got it.`}
      </Verdict>
    </>
  );
}

function Statements({ t, q, r, picked, pick, can }: Shared<"statements">) {
  const mine = q.authorId === t.me.id;
  const all = r ? r.picks.reduce((n, p) => n + p.length, 0) : 0;
  const got = r?.gained[t.me.id] ?? 0;
  const fooled = r ? all - r.picks[r.lie].length : 0;
  return (
    <>
      <h2 className="vf-h2 min-h-[56px] text-balance" data-testid="question-text">{mine ? "They're looking for your lie" : `Which one is ${q.authorName}'s lie?`}</h2>
      <div className="mt-5 space-y-2.5">
        {q.statements.map((s, i) => (
          <AnswerRow
            key={i}
            state={!r ? (picked === i ? "mine" : "open") : i === r.lie ? "right" : picked === i ? "wrong" : "plain"}
            share={r ? share(r.picks[i].length, all) : undefined}
            count={r?.picks[i].length}
            disabled={!can || mine}
            onPick={r || mine ? undefined : () => pick(i)}
            testId={`statement-${i}`}
          >
            {s}
          </AnswerRow>
        ))}
      </div>
      <Verdict>
        {!r ? (mine ? "Keep a straight face." : picked !== null ? waitingFor(t, q.authorId) : "")
          : mine ? (fooled ? `You fooled ${fooled === 1 ? "one person" : `${fooled} people`}. ${got} points.` : all ? "Nobody fell for it." : "Nobody guessed.")
            : got ? `You spotted it. ${got} points.` : picked !== null ? `${q.authorName} fooled you.` : "The lie is the marked one."}
      </Verdict>
    </>
  );
}
