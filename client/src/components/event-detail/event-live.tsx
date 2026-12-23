// The night keeps going (shared/event-live.ts): follow the host, the host's
// updates to everyone going, and the photo roll from guests.
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { eventImage } from "@/lib/event-image";
import { UPDATE_MAX_CHARS, type EventLive } from "@shared/event-live";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Harare", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const LABEL = "font-mono uppercase tracking-[0.16em] text-[10.5px] text-vf-faint mb-2";

export function useEventLive(eventId: number) {
  return useQuery<EventLive | null>({
    queryKey: ["/api/events", eventId, "live"],
    queryFn: async () => {
      const res = await fetch(`/api/events/${eventId}/live`, { credentials: "include" });
      return res.ok ? res.json() : null;
    },
    refetchInterval: 60_000,
  });
}

export function FollowHostButton({ eventId, hostUserId, isHost }: { eventId: number; hostUserId: string; isHost: boolean }) {
  const { data } = useEventLive(eventId);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  if (isHost) {
    return data.followers ? <p className="text-[12px] text-vf-faint" data-testid="host-followers">{data.followers} {data.followers === 1 ? "person follows" : "people follow"} you and hear first about your next event.</p> : null;
  }
  const toggle = async () => {
    setBusy(true);
    try {
      await fetch(`/api/hosts/${encodeURIComponent(hostUserId)}/follow`, { method: data.following ? "DELETE" : "POST", credentials: "include" });
      qc.invalidateQueries({ queryKey: ["/api/events", eventId, "live"] });
    } finally {
      setBusy(false);
    }
  };
  return (
    <button onClick={toggle} disabled={busy} className={`self-start h-8 px-3.5 rounded-full border text-[12.5px] transition-colors disabled:opacity-50 ${data.following ? "border-vf-line text-vf-faint" : "border-vf-mint/40 text-vf-mint"}`} data-testid="button-follow-host">
      {data.following ? "Following this host" : "Follow this host: hear first about their next event"}
    </button>
  );
}

export function EventLiveBoard({ eventId }: { eventId: number }) {
  const { data } = useEventLive(eventId);
  const qc = useQueryClient();
  const { toast } = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  if (!data) return null;
  const refresh = () => qc.invalidateQueries({ queryKey: ["/api/events", eventId, "live"] });
  const call = async (url: string, init: RequestInit, ok?: string) => {
    setBusy(true);
    try {
      const res = await fetch(url, { credentials: "include", ...init });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { toast({ title: body?.message || "Couldn't do that. Try again.", variant: "destructive" }); return false; }
      if (ok) toast({ title: ok });
      refresh();
      return true;
    } finally {
      setBusy(false);
    }
  };
  const post = async () => {
    if (await call(`/api/events/${eventId}/updates`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: text }) }, "Sent to everyone going")) setText("");
  };
  const addPhoto = async (f: File | undefined) => {
    if (!f) return;
    const fd = new FormData();
    fd.append("image", f);
    await call(`/api/events/${eventId}/roll`, { method: "POST", body: fd });
    if (file.current) file.current.value = "";
  };
  const showUpdates = data.canPost || data.updates.length > 0;
  const showRoll = data.canAddPhotos || data.roll.length > 0;
  if (!showUpdates && !showRoll) return null;

  return (
    <div className="flex flex-col gap-5" data-testid="event-live">
      {showUpdates && (
        <div>
          <div className={LABEL}>From the host</div>
          {data.canPost && (
            <div className="flex flex-col gap-2 mb-3">
              <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, UPDATE_MAX_CHARS))} placeholder="Running late, we've moved to the back garden, last orders at 10..."
                className="w-full bg-vf-ink border border-vf-line rounded-[10px] px-3 py-2 h-20 text-[14px] text-vf-text outline-none focus:border-vf-mint/50 leading-[1.5]" data-testid="input-event-update" />
              <button onClick={post} disabled={busy || !text.trim()} className="self-end h-9 px-4 rounded-full bg-vf-mint text-vf-ink text-[13px] font-semibold disabled:opacity-50 flex items-center gap-2" data-testid="button-post-update">
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Send to everyone going
              </button>
            </div>
          )}
          <div className="flex flex-col gap-2.5">
            {data.updates.map((u) => (
              <div key={u.id} className="rounded-[12px] border border-vf-line p-3" data-testid={`event-update-${u.id}`}>
                <div className="flex items-center justify-between text-[11.5px] text-vf-faint mb-1">
                  <span>{u.authorName} · {when(u.createdAt)}</span>
                  {u.mine && <button onClick={() => call(`/api/events/${eventId}/updates/${u.id}`, { method: "DELETE" })} aria-label="Remove update"><Trash2 className="w-3.5 h-3.5" /></button>}
                </div>
                <p className="text-[14px] text-vf-text leading-[1.5] whitespace-pre-wrap">{u.body}</p>
              </div>
            ))}
          </div>
        </div>
      )}
      {showRoll && (
        <div>
          <div className="flex items-center justify-between">
            <div className={LABEL}>Photo roll</div>
            {data.canAddPhotos && (
              <>
                <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => addPhoto(e.target.files?.[0])} data-testid="input-roll-photo" />
                <button onClick={() => file.current?.click()} disabled={busy} className="text-[12.5px] text-vf-mint flex items-center gap-1.5 disabled:opacity-50 mb-2" data-testid="button-add-roll-photo">
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />} Add a photo
                </button>
              </>
            )}
          </div>
          {data.roll.length === 0 ? (
            <p className="text-[12.5px] text-vf-faint">Only people at this event see the roll. Add the first photo.</p>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {data.roll.map((p) => (
                <div key={p.id} className="relative aspect-square overflow-hidden rounded-[8px] bg-vf-line/30" data-testid={`roll-photo-${p.id}`}>
                  <a href={eventImage(p.url, 1600)} target="_blank" rel="noreferrer">
                    <img src={eventImage(p.url, 480)} alt={`Photo by ${p.byName}`} loading="lazy" className="w-full h-full object-cover" />
                  </a>
                  {p.mine && (
                    <button onClick={() => call(`/api/events/${eventId}/roll/${p.id}`, { method: "DELETE" })} className="absolute top-1 right-1 bg-vf-ink/70 rounded-full p-1" aria-label="Remove photo">
                      <Trash2 className="w-3 h-3 text-vf-text" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
