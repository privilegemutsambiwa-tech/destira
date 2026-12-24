// Scheduled game nights (docs/destira-3-upgrade-prompt.md Part J): a banner
// in the room's chat, and the room's games page lists what's coming up with
// "I'm in", plus "Schedule a game night" for the room's admins.
import { useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, Loader2 } from "lucide-react";
import { VfButton, VfSheet } from "@/components/ui-vf";
import { useToast } from "@/hooks/use-toast";
import { gameName } from "@shared/room-games";
import { GAME_NIGHT_NOTE_MAX, type GameNightView, type GameNightsForRoom } from "@shared/lounge";

const key = (groupId: number) => [`/api/groups/${groupId}/game-nights`];
export const useGameNights = (groupId: number, enabled = true) =>
  useQuery<GameNightsForRoom>({ queryKey: key(groupId), enabled, refetchInterval: 60_000 });

const when = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(Date.now() + 86400e3);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow ${time}`;
  return `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
};

async function call(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, credentials: "include", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || "Something went wrong");
  return data;
}

function useRsvp(groupId: number) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState<number | null>(null);
  const rsvp = async (n: GameNightView, going: boolean) => {
    setBusy(n.id);
    try {
      await call(`/api/game-nights/${n.id}/rsvp`, "POST", { going });
      await qc.invalidateQueries({ queryKey: key(groupId) });
      if (going) toast({ title: `You're in. We'll remind you before ${gameName(n.kind)}.` });
    } catch (e: any) {
      toast({ title: e.message, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };
  return { rsvp, busy };
}

/** Under the room's header: the next game night, or one that's on now. */
export function GameNightBanner({ groupId, liveGameShown }: { groupId: number; liveGameShown: boolean }) {
  const { data } = useGameNights(groupId);
  const [, setLocation] = useLocation();
  const { rsvp, busy } = useRsvp(groupId);
  const n = data?.nights[0];
  if (!n) return null;
  if (n.status === "started" && n.gameId) {
    if (liveGameShown) return null; // the live-game banner already says it
    return (
      <button
        onClick={() => setLocation(`/lounge/group/${groupId}/games/${n.gameId}`)}
        className="vf-press flex items-center gap-3 px-4 py-2.5 text-left border-b border-vf-ember/25 bg-vf-ember/[0.08]"
        data-testid="banner-game-night-on"
      >
        <CalendarClock className="w-[18px] h-[18px] shrink-0 text-vf-muted" aria-hidden="true" />
        <span className="flex-1 min-w-0 text-[14px] text-vf-text truncate">Game night is on: {gameName(n.kind)}</span>
        <span className="text-[14px] font-semibold text-vf-ember shrink-0">Play</span>
      </button>
    );
  }
  if (n.status !== "scheduled") return null;
  return (
    <div className="flex items-center gap-3 px-4 py-2.5 border-b border-vf-line bg-vf-surface2" data-testid="banner-game-night">
      <CalendarClock className="w-[18px] h-[18px] shrink-0 text-vf-muted" aria-hidden="true" />
      <button onClick={() => setLocation(`/lounge/group/${groupId}/games`)} className="flex-1 min-w-0 text-left">
        <div className="text-[14px] text-vf-text truncate">Game night: {gameName(n.kind)}</div>
        <div className="text-[12px] text-vf-muted truncate">{when(n.startsAt)} · {n.going} in</div>
      </button>
      {n.imIn ? (
        <span className="inline-flex items-center gap-1 text-[13px] text-vf-muted shrink-0" data-testid="game-night-in"><Check className="w-4 h-4" /> You're in</span>
      ) : (
        <button
          onClick={() => rsvp(n, true)}
          disabled={busy === n.id}
          className="vf-press shrink-0 h-9 px-4 rounded-full text-[13px] font-semibold bg-vf-ember text-vf-ink disabled:opacity-60"
          data-testid="button-game-night-in"
        >
          {busy === n.id ? <Loader2 className="w-4 h-4 animate-spin" /> : "I'm in"}
        </button>
      )}
    </div>
  );
}

/** For datetime-local: the next whole hour at least an hour away, in local time. */
function defaultStart(): string {
  const d = new Date(Date.now() + 60 * 60_000);
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function ScheduleSheet({ groupId, kinds, open, onOpenChange }: { groupId: number; kinds: { kind: string; label: string }[]; open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [kind, setKind] = useState<string | null>(null);
  const [at, setAt] = useState(defaultStart);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!kind) return;
    setBusy(true);
    try {
      await call(`/api/groups/${groupId}/game-nights`, "POST", { kind, startsAt: new Date(at).toISOString(), note });
      await qc.invalidateQueries({ queryKey: key(groupId) });
      toast({ title: "Game night is on the calendar. The room gets a reminder 30 minutes before." });
      setKind(null); setNote(""); setAt(defaultStart());
      onOpenChange(false);
    } catch (e: any) {
      toast({ title: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <VfSheet
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Game night"
      title="Schedule a game night"
      description="Members say “I'm in”. At the start the table opens and they're told."
      footer={<VfButton fullWidth onClick={submit} disabled={!kind || !at} loading={busy} data-testid="button-schedule-night">Put it on the calendar</VfButton>}
    >
      <div className="vf-label text-vf-faint mb-2">Game</div>
      <div className="flex flex-wrap gap-2">
        {kinds.map((k) => (
            <button
              key={k.kind}
              type="button"
              onClick={() => setKind(k.kind)}
              aria-pressed={kind === k.kind}
              className={`vf-press px-3.5 min-h-[36px] text-[13px] rounded-full border inline-flex items-center gap-1.5 ${kind === k.kind ? "bg-vf-text border-transparent text-vf-ink" : "bg-vf-surface border-vf-line text-vf-text"}`}
              data-testid={`night-kind-${k.kind}`}
            >
              {k.label}
            </button>
        ))}
      </div>
      <label className="block mt-4">
        <span className="vf-label text-vf-faint mb-2 block">When</span>
        <input
          type="datetime-local"
          value={at}
          onChange={(e) => setAt(e.target.value)}
          className="w-full h-11 px-3.5 text-[15px] rounded-[10px] bg-[var(--vf-elevated)] border border-transparent text-vf-text outline-none focus:border-vf-line"
          data-testid="input-night-when"
        />
      </label>
      <label className="block mt-4">
        <span className="vf-label text-vf-faint mb-2 block">A line for the room (optional)</span>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, GAME_NIGHT_NOTE_MAX))}
          placeholder="Friday quiz, losers pick next week's game"
          className="w-full h-11 px-3.5 text-[15px] rounded-[10px] bg-[var(--vf-elevated)] border border-transparent text-vf-text outline-none focus:border-vf-line"
          data-testid="input-night-note"
        />
      </label>
    </VfSheet>
  );
}

/** On the room's games page. */
export function GameNightsSection({ groupId }: { groupId: number }) {
  const { data } = useGameNights(groupId);
  const qc = useQueryClient();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const { rsvp, busy } = useRsvp(groupId);
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const nights = data.nights;
  if (!nights.length && !data.canSchedule) return null;
  const cancel = async (n: GameNightView) => {
    try {
      await call(`/api/game-nights/${n.id}`, "DELETE");
      await qc.invalidateQueries({ queryKey: key(groupId) });
      toast({ title: "Called off. Everyone who was in has been told." });
    } catch (e: any) {
      toast({ title: e.message, variant: "destructive" });
    }
  };
  return (
    <section className="mt-8" data-testid="game-nights">
      <div className="flex items-center justify-between gap-3">
        <h2 className="vf-h3">Game nights</h2>
        {data.canSchedule && (
          <VfButton size="sm" variant="secondary" leading={<CalendarClock className="w-4 h-4" />} onClick={() => setOpen(true)} data-testid="button-open-schedule">Plan one</VfButton>
        )}
      </div>
      {nights.length === 0 ? (
        <p className="mt-1 text-[14px] leading-5 text-vf-muted">Nothing planned. Pick a game and a time, and the room gets a reminder before it starts.</p>
      ) : (
        <ul className="divide-y divide-[color:var(--vf-line)]">
          {nights.map((n) => {
            const on = n.status === "started" && n.gameId;
            return (
              <li key={n.id} className="py-4 flex items-center gap-3" data-testid={`game-night-${n.id}`}>
                <div className="flex-1 min-w-0">
                  <div className="text-[16px] leading-6 font-semibold truncate">{gameName(n.kind)}</div>
                  <div className="text-[14px] leading-5 text-vf-muted">{on ? "On now" : when(n.startsAt)} · {n.going} in · {n.hostName}</div>
                  {n.note && <div className="text-[14px] leading-5 text-vf-muted break-words">{n.note}</div>}
                  {n.canCancel && (
                    <button onClick={() => cancel(n)} className="mt-1 min-h-[32px] text-[14px] underline underline-offset-2 text-vf-muted" data-testid={`cancel-night-${n.id}`}>Call it off</button>
                  )}
                </div>
                {on ? (
                  <VfButton size="sm" onClick={() => setLocation(`/lounge/group/${groupId}/games/${n.gameId}`)} data-testid={`play-night-${n.id}`}>Join</VfButton>
                ) : n.imIn ? (
                  <VfButton size="sm" variant="secondary" leading={<Check className="w-4 h-4" />} onClick={() => rsvp(n, false)} disabled={busy === n.id} aria-label="You're in. Tap to drop out" data-testid={`out-night-${n.id}`}>In</VfButton>
                ) : (
                  <VfButton size="sm" onClick={() => rsvp(n, true)} disabled={busy === n.id} data-testid={`in-night-${n.id}`}>I'm in</VfButton>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ScheduleSheet groupId={groupId} kinds={data.kinds} open={open} onOpenChange={setOpen} />
    </section>
  );
}
