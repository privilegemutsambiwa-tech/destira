// The few pieces every game is made of: the answer row, the clock, the
// players along the top, a board. Nothing here knows which game it's in.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useReducedMotion } from "framer-motion";
import { ArrowLeft, ArrowLeftRight, Check, Drama, Equal, ListChecks, Smile, UserRoundCheck, X, type LucideIcon } from "lucide-react";
import { IconButton, VfAvatar } from "@/components/ui-vf";
import { cn } from "@/lib/utils";
import { useSecondsLeft } from "@/lib/room-games";
import { ROOM_GAMES, ROOM_GAME_KINDS, type DailyBoardRow, type RoomGameKind, type TablePlayer } from "@shared/room-games";

export const GAME_ICONS: Record<RoomGameKind, LucideIcon> = {
  quiz: ListChecks, would_you_rather: ArrowLeftRight, most_likely_to: UserRoundCheck,
  same_mind: Equal, emoji_guess: Smile, two_truths: Drama,
};

/** A page of the games: a plain bar with a way back, and one column. */
export function GameFrame({ back, backLabel, eyebrow, title, right, children, footer, testId }: {
  back: () => void; backLabel: string; eyebrow?: ReactNode; title: ReactNode; right?: ReactNode; children: ReactNode; footer?: ReactNode; testId?: string;
}) {
  return (
    <div className="h-dvh flex flex-col bg-vf-ink text-vf-text" data-testid={testId}>
      <header className="shrink-0 border-b border-vf-line">
        <div className="w-full max-w-[600px] mx-auto h-16 px-3 flex items-center gap-2">
          <IconButton label={backLabel} onClick={back} data-testid="button-back-room"><ArrowLeft className="w-5 h-5" /></IconButton>
          <div className="flex-1 min-w-0">
            {eyebrow && <div className="text-[13px] leading-[18px] text-vf-muted truncate">{eyebrow}</div>}
            <h1 className="text-[17px] leading-6 font-semibold truncate">{title}</h1>
          </div>
          {right}
        </div>
      </header>
      <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        <div className="w-full max-w-[600px] mx-auto px-5 min-h-full flex flex-col">{children}</div>
      </main>
      {footer && (
        <footer className="shrink-0 border-t border-vf-line pb-[env(safe-area-inset-bottom,0px)]">
          <div className="w-full max-w-[600px] mx-auto px-5 py-3">{footer}</div>
        </footer>
      )}
    </div>
  );
}

/** Time left: a line that runs out, and the seconds. */
export function Clock({ startsAt, endsAt, offset }: { startsAt: number; endsAt: number; offset: number }) {
  const line = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const left = useSecondsLeft(endsAt, offset);
  const total = Math.max(1, endsAt - startsAt);
  useLayoutEffect(() => {
    if (reduce || !line.current?.animate) return;
    const ms = Math.max(0, endsAt - Date.now() - offset);
    const run = line.current.animate([{ transform: `scaleX(${Math.min(1, ms / total)})` }, { transform: "scaleX(0)" }], { duration: ms, fill: "forwards" });
    return () => run.cancel();
  }, [endsAt, offset, total, reduce]);
  return (
    <div className="flex items-center gap-3">
      <div className="flex-1 h-[3px] rounded-full bg-vf-line overflow-hidden" aria-hidden="true">
        <div ref={line} className="h-full bg-vf-text origin-left" style={{ transform: `scaleX(${reduce ? Math.min(1, (left * 1000) / total) : 1})` }} />
      </div>
      <span role="timer" aria-label={`${left} seconds left`} className={cn("w-6 text-right text-[15px] font-semibold tabular-nums", left <= 3 ? "text-vf-ember" : "text-vf-text")} data-testid="clock">{left}</span>
    </div>
  );
}

export type RowState = "open" | "mine" | "right" | "wrong" | "plain";

/** One answer. After the question the same row fills to show how many chose it. */
export function AnswerRow({ children, state, share, count, disabled, onPick, testId }: {
  children: ReactNode; state: RowState; share?: number; count?: number; disabled?: boolean; onPick?: () => void; testId?: string;
}) {
  const shown = share != null;
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={disabled || !onPick}
      aria-pressed={state === "mine"}
      className={cn(
        "relative w-full min-h-[56px] pl-4 pr-3 py-3 flex items-center gap-3 rounded-[14px] border text-left overflow-hidden transition-colors duration-150",
        onPick && !disabled && "vf-press hover:bg-[var(--vf-elevated)]",
        state === "open" && "border-vf-line bg-vf-surface",
        state === "plain" && "border-vf-line bg-vf-surface text-vf-muted",
        state === "mine" && "border-vf-ember bg-vf-surface",
        state === "right" && "border-[color:var(--vf-success)] bg-vf-surface",
        state === "wrong" && "border-[color:var(--vf-danger)] bg-vf-surface",
      )}
      data-testid={testId}
      data-state={state}
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 origin-left transition-transform duration-300 ease-out motion-reduce:transition-none"
        style={{
          transform: `scaleX(${share ?? 0})`, opacity: state === "plain" || state === "open" ? 0.1 : 0.2,
          background: state === "right" ? "var(--vf-success)" : state === "mine" ? "hsl(var(--vf-ember))" : state === "wrong" ? "var(--vf-danger)" : "hsl(var(--vf-text))",
        }}
      />
      <span className="relative flex-1 min-w-0 text-[16px] leading-[22px] break-words">{children}</span>
      {/* Always there, so nothing moves when the answer comes in. */}
      <span className="relative w-10 shrink-0 flex items-center justify-end gap-1 text-[14px] tabular-nums">
        {state === "right" && <Check className="w-4 h-4" style={{ color: "var(--vf-success)" }} aria-label="Right answer" />}
        {state === "wrong" && <X className="w-4 h-4" style={{ color: "var(--vf-danger)" }} aria-label="Your answer" />}
        {shown && count != null && <span aria-label={`${count} chose this`}>{count}</span>}
      </span>
    </button>
  );
}

/** Who's here, and who has answered. You come first. */
export function Players({ players, me, scored, asking }: { players: TablePlayer[]; me: string; scored: boolean; asking: boolean }) {
  const list = [...players.filter((p) => p.id === me), ...players.filter((p) => p.id !== me)];
  return (
    <ul className="flex gap-1 overflow-x-auto scrollbar-hide -mx-5 px-5 py-3 short:py-1.5" aria-label="Players" data-testid="players">
      {list.map((p) => (
        <li key={p.id} className={cn("w-[60px] shrink-0 text-center transition-opacity duration-200", !p.here && "opacity-40")} data-testid={`player-${p.id}`} data-here={p.here}>
          <span className="relative inline-block">
            <VfAvatar name={p.name} seed={p.id} size={36} />
            {asking && p.done && (
              <span className="absolute -right-1 -bottom-0.5 w-[18px] h-[18px] rounded-full bg-vf-text text-vf-ink flex items-center justify-center ring-2 ring-[hsl(var(--vf-ink))]">
                <Check className="w-3 h-3" strokeWidth={3} aria-label="Answered" />
              </span>
            )}
          </span>
          <span className="block mt-0.5 text-[12px] leading-4 text-vf-muted truncate short:sr-only">{p.id === me ? "You" : p.name}</span>
          {scored && <span className="block text-[12px] leading-4 font-semibold tabular-nums">{p.score}</span>}
          {!p.here && <span className="sr-only">Away</span>}
        </li>
      ))}
    </ul>
  );
}

export function Board({ rows, me, testId }: { rows: DailyBoardRow[]; me?: string; testId?: string }) {
  return (
    <ol className="divide-y divide-[color:var(--vf-line)]" data-testid={testId}>
      {rows.map((r) => (
        <li key={r.id} className="flex items-center gap-3 h-14">
          <span className="w-5 text-[15px] tabular-nums text-vf-muted">{r.place}</span>
          <VfAvatar name={r.name} seed={r.id} size={32} />
          <span className={cn("flex-1 min-w-0 truncate text-[16px]", r.id === me && "font-semibold")}>{r.id === me ? "You" : r.name}</span>
          <span className="text-[15px] font-semibold tabular-nums">{r.points}</span>
        </li>
      ))}
    </ol>
  );
}

/** The six games as a plain list: what it is, what you do, how long. */
export function GameList({ onPick, current, busy, disabled }: { onPick: (k: RoomGameKind) => void; current?: RoomGameKind; busy?: RoomGameKind | null; disabled?: boolean }) {
  return (
    <ul className="divide-y divide-[color:var(--vf-line)]">
      {ROOM_GAME_KINDS.map((k) => {
        const g = ROOM_GAMES[k];
        const Icon = GAME_ICONS[k];
        return (
          <li key={k}>
            <button
              type="button"
              onClick={() => onPick(k)}
              disabled={disabled || !!busy}
              aria-busy={busy === k || undefined}
              className={cn("vf-press w-full flex items-start gap-4 py-4 text-left disabled:cursor-not-allowed", (disabled || (busy && busy !== k)) && "opacity-50")}
              data-testid={`game-${k}`}
            >
              <Icon className="w-[22px] h-[22px] mt-0.5 shrink-0 text-vf-muted" strokeWidth={1.75} aria-hidden="true" />
              <span className="flex-1 min-w-0">
                <span className="block text-[16px] leading-6 font-semibold">{g.name}{current === k && <span className="font-normal text-vf-muted"> · this one</span>}</span>
                <span className="block text-[14px] leading-5 text-vf-muted">{g.how}{g.minPlayers > 1 ? ` ${g.minPlayers} people or more.` : ""}</span>
              </span>
              <span className="shrink-0 text-[14px] leading-6 text-vf-muted tabular-nums">{g.length}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
