// Hangouts planned in a room (server/room-hangouts.ts): the card in the
// chat, the strip at the top of the room, and the sheet to plan one.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Heart, Loader2, MapPin, ShieldCheck } from "lucide-react";
import { ClicksCard } from "@/components/event-door";
import { VfButton, VfSheet } from "@/components/ui-vf";
import { useToast } from "@/hooks/use-toast";
import { HANGOUT_NOTE_MAX, HANGOUT_PLACE_MAX, type RoomHangout, type RoomHangoutsView } from "@shared/lounge";
import { EMBER, FAINT, INK, LINE, MUTED, TEXT } from "./chat-utils";

const key = (groupId: number) => [`/api/groups/${groupId}/hangouts`];
export const useRoomHangouts = (groupId: number, enabled = true) =>
  useQuery<RoomHangoutsView>({ queryKey: key(groupId), enabled, refetchInterval: 60_000 });

export const hangoutWhen = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (d.toDateString() === new Date().toDateString()) return `Today ${time}`;
  if (d.toDateString() === new Date(Date.now() + 86400e3).toDateString()) return `Tomorrow ${time}`;
  return `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
};

async function call(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, credentials: "include", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || "Something went wrong");
  return data;
}

function useHangoutActions(groupId: number) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState<number | null>(null);
  const run = async (id: number, fn: () => Promise<unknown>, done?: string) => {
    setBusy(id);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: key(groupId) });
      if (done) toast({ title: done });
    } catch (e: any) {
      toast({ title: e.message, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };
  return {
    busy,
    rsvp: (h: RoomHangout, going: boolean) =>
      run(h.id, () => call(`/api/hangouts/${h.id}/rsvp`, "POST", { going }), going ? "You're in. We'll remind you 2 hours before." : "Got it. You're out."),
    cancel: (h: RoomHangout) => run(h.id, () => call(`/api/hangouts/${h.id}`, "DELETE"), "Called off. Everyone who was in has been told."),
  };
}

const goingLine = (h: RoomHangout) => {
  const names = h.goingNames.join(", ");
  const more = h.going - h.goingNames.length;
  return `${h.going} going${names ? `: ${names}${more > 0 ? ` and ${more} more` : ""}` : ""}`;
};

/** Under the room's header: the next hangout, or one that's on now. */
export function HangoutBanner({ groupId, onOpen }: { groupId: number; onOpen: (messageId: number | null) => void }) {
  const { data } = useRoomHangouts(groupId);
  const { rsvp, busy } = useHangoutActions(groupId);
  const planned = (data?.hangouts ?? []).filter((h) => h.status === "planned" && !h.past);
  const h = planned[0];
  if (!h) return null;
  return (
    <div className="flex items-center gap-3 px-4 py-2.5 border-b border-vf-line bg-vf-surface2" data-testid="banner-hangout">
      <MapPin className="w-[18px] h-[18px] shrink-0" style={{ color: EMBER }} aria-hidden="true" />
      <button onClick={() => onOpen(h.messageId)} className="flex-1 min-w-0 text-left">
        <div className="text-[14px] text-vf-text truncate">{h.onNow ? "On now: " : ""}{h.place}</div>
        <div className="text-[12px] text-vf-muted truncate">
          {h.onNow ? `Started ${hangoutWhen(h.startsAt)}` : hangoutWhen(h.startsAt)} · {h.going} going
          {planned.length > 1 ? ` · ${planned.length - 1} more planned` : ""}
        </div>
      </button>
      {h.imIn ? (
        <span className="inline-flex items-center gap-1 text-[13px] text-vf-muted shrink-0" data-testid="hangout-in"><Check className="w-4 h-4" /> You're in</span>
      ) : (
        <button
          onClick={() => rsvp(h, true)}
          disabled={busy === h.id}
          className="vf-press shrink-0 h-9 px-4 rounded-full text-[13px] font-semibold bg-vf-ember text-vf-ink disabled:opacity-60"
          data-testid="button-hangout-in"
        >
          {busy === h.id ? <Loader2 className="w-4 h-4 animate-spin" /> : "I'm in"}
        </button>
      )}
    </div>
  );
}

/** The card in the chat where the hangout was planned. */
export function HangoutBubble({ msg, groupId, onClicks }: { msg: any; groupId: number; onClicks: (hangoutId: number) => void }) {
  const { data } = useRoomHangouts(groupId);
  const { rsvp, cancel, busy } = useHangoutActions(groupId);
  const h = data?.hangouts.find((x) => x.messageId === msg.id);
  if (!h) {
    // Over, or from before this list: the line it was posted with says enough.
    return (
      <div className="min-w-[200px]" data-testid={`hangout-card-${msg.id}`}>
        <div className="font-mono uppercase tracking-[0.14em] mb-1" style={{ fontSize: "10px", color: FAINT }}>Hangout</div>
        <div className="text-[14px]" style={{ color: TEXT }}>{String(msg.content || "").replace(/^📍\s*/, "")}</div>
        <div className="text-[12px] mt-1" style={{ color: FAINT }}>{data ? "This one has happened" : ""}</div>
      </div>
    );
  }
  const off = h.status === "cancelled";
  return (
    <div className="min-w-[220px] max-w-[260px]" data-testid={`hangout-card-${msg.id}`}>
      <div className="font-mono uppercase tracking-[0.14em] mb-1" style={{ fontSize: "10px", color: off ? FAINT : h.onNow ? EMBER : MUTED }}>
        {off ? "Called off" : h.onNow ? "Hangout · on now" : h.past ? `Hangout · was ${hangoutWhen(h.startsAt)}` : `Hangout · ${hangoutWhen(h.startsAt)}`}
      </div>
      <div className={`text-[15px] font-semibold ${off ? "line-through" : ""}`} style={{ color: TEXT }}>{h.place}</div>
      {h.area && <div className="text-[12.5px]" style={{ color: MUTED }}>{h.area}</div>}
      {h.note && <div className="text-[13px] mt-1 whitespace-pre-wrap" style={{ color: TEXT }}>{h.note}</div>}
      {!off && <div className="text-[12px] mt-1.5" style={{ color: MUTED }} data-testid={`hangout-going-${h.id}`}>{h.past ? goingLine(h).replace(" going", " went") : goingLine(h)}</div>}
      {h.clicksOpen && (
        <button
          onClick={(e) => { e.stopPropagation(); onClicks(h.id); }}
          className="vf-press mt-2.5 h-8 px-3.5 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5"
          style={{ background: EMBER, color: INK }}
          data-testid={`hangout-clicks-${h.id}`}
        >
          <Heart className="w-3.5 h-3.5" /> Who did you click with?
        </button>
      )}
      {!off && !h.past && (
        <div className="flex items-center gap-2 mt-2.5" onClick={(e) => e.stopPropagation()}>
          {h.imIn ? (
            h.isHost ? (
              <span className="text-[12.5px]" style={{ color: MUTED }}>You're hosting</span>
            ) : (
              <button onClick={() => rsvp(h, false)} disabled={busy === h.id} className="vf-press h-8 px-3 rounded-full text-[12.5px] inline-flex items-center gap-1" style={{ border: `1px solid ${LINE}`, color: TEXT }} data-testid={`hangout-out-${h.id}`}>
                <Check className="w-3.5 h-3.5" /> You're in
              </button>
            )
          ) : (
            <button onClick={() => rsvp(h, true)} disabled={busy === h.id} className="vf-press h-8 px-4 rounded-full text-[13px] font-semibold" style={{ background: EMBER, color: INK }} data-testid={`hangout-in-${h.id}`}>
              {busy === h.id ? <Loader2 className="w-4 h-4 animate-spin" /> : "I'm in"}
            </button>
          )}
          {h.canCancel && (
            <button onClick={() => cancel(h)} disabled={busy === h.id} className="text-[12px] underline underline-offset-2" style={{ color: FAINT }} data-testid={`hangout-cancel-${h.id}`}>Call it off</button>
          )}
        </div>
      )}
    </div>
  );
}

/** For datetime-local: tomorrow at the same hour, or 2pm on Saturday if that's sooner. */
function defaultStart(): string {
  const d = new Date(Date.now() + 86400e3);
  d.setHours(Math.min(Math.max(d.getHours() + 1, 10), 18), 0, 0, 0);
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const field = "w-full h-11 px-3.5 text-[15px] rounded-[10px] bg-[var(--vf-elevated)] border border-transparent text-vf-text outline-none focus:border-vf-line";

export function PlanHangoutSheet({ groupId, open, onOpenChange, onPlanned }: { groupId: number; open: boolean; onOpenChange: (v: boolean) => void; onPlanned?: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [place, setPlace] = useState("");
  const [area, setArea] = useState("");
  const [at, setAt] = useState(defaultStart);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await call(`/api/groups/${groupId}/hangouts`, "POST", { place, area, note, startsAt: new Date(at).toISOString() });
      await qc.invalidateQueries({ queryKey: key(groupId) });
      onPlanned?.();
      toast({ title: "Planned. The room has been told, and everyone who's in gets a reminder 2 hours before." });
      setPlace(""); setArea(""); setNote(""); setAt(defaultStart());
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
      eyebrow="From the room to real life"
      title="Plan a hangout"
      description="Pick a place and a time. People tap “I'm in”, and it sits at the top of the room until it happens."
      footer={<VfButton fullWidth onClick={submit} disabled={place.trim().length < 3 || !at} loading={busy} data-testid="button-plan-hangout">Post it to the room</VfButton>}
    >
      <label className="block">
        <span className="vf-label text-vf-faint mb-2 block">Where</span>
        <input value={place} onChange={(e) => setPlace(e.target.value.slice(0, HANGOUT_PLACE_MAX))} placeholder="e.g. Coffee at Sam Levy's Village" className={field} data-testid="input-hangout-place" />
      </label>
      <label className="block mt-4">
        <span className="vf-label text-vf-faint mb-2 block">Area (optional)</span>
        <input value={area} onChange={(e) => setArea(e.target.value.slice(0, 40))} placeholder="e.g. Borrowdale" className={field} data-testid="input-hangout-area" />
      </label>
      <label className="block mt-4">
        <span className="vf-label text-vf-faint mb-2 block">When</span>
        <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={field} data-testid="input-hangout-when" />
      </label>
      <label className="block mt-4">
        <span className="vf-label text-vf-faint mb-2 block">A line for the room (optional)</span>
        <input value={note} onChange={(e) => setNote(e.target.value.slice(0, HANGOUT_NOTE_MAX))} placeholder="e.g. I'll be at a table by the window" className={field} data-testid="input-hangout-note" />
      </label>
      <div className="flex items-start gap-2 mt-4 text-[12.5px]" style={{ color: MUTED }}>
        <ShieldCheck className="w-4 h-4 shrink-0 mt-px" style={{ color: EMBER }} aria-hidden="true" />
        <span>Pick somewhere public and busy, and tell a friend where you'll be.</span>
      </div>
    </VfSheet>
  );
}

/** "Host", "Admin" or "New" beside a name. */
export function MemberBadge({ label }: { label: "Host" | "Admin" | "New" | null }) {
  if (!label) return null;
  return (
    <span
      className="font-mono uppercase tracking-[0.08em] rounded px-1 py-px"
      style={{ fontSize: "9px", color: label === "New" ? EMBER : TEXT, border: `1px solid ${label === "New" ? EMBER : LINE}` }}
      data-testid={`badge-${label.toLowerCase()}`}
    >
      {label}
    </span>
  );
}

/** "Who did you click with?" after a hangout, in a sheet over the room. */
export function HangoutClicksSheet({ hangoutId, place, onOpenChange }: { hangoutId: number | null; place?: string; onOpenChange: (v: boolean) => void }) {
  return (
    <VfSheet
      open={hangoutId != null}
      onOpenChange={onOpenChange}
      eyebrow={place ? `After ${place}` : "After the hangout"}
      title="Who did you click with?"
    >
      {hangoutId != null && <ClicksCard base={`/api/hangouts/${hangoutId}/clicks`} bare />}
    </VfSheet>
  );
}
