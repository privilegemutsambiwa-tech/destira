// Event page: the host's photos and video, the host's number for people going,
import { sized } from "@/lib/photo-url";
import { useQueryClient } from "@tanstack/react-query";
// and the host's yes/no list for curated events.
import { useRef, useState } from "react";
import { Loader2, Phone, MessageCircle, Star, Trash2, ImagePlus, Check, X } from "lucide-react";
import {
  type EventItem,
  useAddEventPhoto,
  useDeleteEventPhoto,
  useSetEventCover,
  useSeatRequests,
  useDecideSeatRequest,
} from "@/hooks/use-events";
import { useToast } from "@/hooks/use-toast";
import { genderLabel } from "./event-detail-utils";
import { eventImage, eventImageSrcSet } from "@/lib/event-image";

const EYEBROW = "font-mono uppercase tracking-[0.16em] text-[10.5px] text-vf-faint";

/** The place, as the host shows it: up to 6 photos and a short video. */
export function EventGallery({ event, isHost }: { event: EventItem; isHost: boolean }) {
  const photos = event.photos ?? [];
  const add = useAddEventPhoto();
  const remove = useDeleteEventPhoto();
  const cover = useSetEventCover();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const video = event.hostVideoUrl;
  const canAdd = isHost && event.status !== "cancelled" && photos.length < 6;

  if (photos.length === 0 && !video && !canAdd) return null;

  return (
    <div data-testid="event-gallery">
      <div className={`${EYEBROW} mb-2`}>The place</div>
      {video && (
        <video
          src={video}
          poster={event.hostVideoPosterUrl ?? undefined}
          controls
          playsInline
          preload="none"
          className="w-full max-h-[360px] rounded-[16px] border border-vf-line bg-black mb-3"
          data-testid="event-host-video"
        />
      )}
      {(photos.length > 0 || canAdd) && (
        <div className="grid grid-cols-3 gap-2">
          {photos.map((p) => {
            const isCover = event.coverImageUrl === p.url;
            return (
              <div key={p.id} className="relative aspect-square rounded-[12px] overflow-hidden border border-vf-line bg-vf-surface2">
                <button onClick={() => setOpen(p.url)} className="w-full h-full" aria-label={p.caption || "Open photo"}>
                  <img src={eventImage(p.url, 480)} alt={p.caption || ""} loading="lazy" className="w-full h-full object-cover" />
                </button>
                {isHost && (
                  <div className="absolute inset-x-1 bottom-1 flex justify-between">
                    <button
                      onClick={() => cover.mutate({ eventId: event.id, photoId: p.id })}
                      disabled={isCover || cover.isPending}
                      className={`h-7 px-2 rounded-full text-[11px] inline-flex items-center gap-1 ${isCover ? "bg-vf-ember text-vf-ink" : "bg-black/60 text-white"}`}
                      data-testid={`button-cover-${p.id}`}
                    >
                      <Star className="w-3 h-3" /> {isCover ? "Cover" : "Make cover"}
                    </button>
                    <button
                      onClick={() => remove.mutate({ eventId: event.id, photoId: p.id })}
                      disabled={remove.isPending}
                      className="h-7 w-7 rounded-full bg-black/60 text-white inline-flex items-center justify-center"
                      aria-label="Remove photo"
                      data-testid={`button-remove-photo-${p.id}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {canAdd && (
            <button
              onClick={() => fileRef.current?.click()}
              disabled={add.isPending}
              className="aspect-square rounded-[12px] border border-dashed border-vf-line text-vf-faint hover:text-vf-text flex flex-col items-center justify-center gap-1.5 text-[12px]"
              data-testid="button-add-event-photo"
            >
              {add.isPending ? <Loader2 className="w-5 h-5 animate-spin" /> : <ImagePlus className="w-5 h-5" />}
              Add a photo
            </button>
          )}
        </div>
      )}
      {isHost && photos.length === 0 && (
        <p className="text-[12.5px] text-vf-faint mt-2">Events with a photo get far more taps. The first one becomes the cover.</p>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          add.mutate({ eventId: event.id, file }, { onError: (err: Error) => toast({ title: err.message, variant: "destructive" }) });
        }}
      />
      {open && (
        <button
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
          onClick={() => setOpen(null)}
          aria-label="Close photo"
        >
          <img src={eventImage(open, 960)} srcSet={eventImageSrcSet(open)} alt="" className="max-w-full max-h-full rounded-[12px]" />
        </button>
      )}
    </div>
  );
}

/**
 * The host's number, for people going, from the day before to the night of.
 * Each look is logged and the host can see who looked.
 */
export function ContactHost({ event }: { event: EventItem }) {
  const [contact, setContact] = useState<{ phone: string | null; whatsapp: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const opensAt = new Date(event.startsAt).getTime() - 24 * 3600e3;
  const closesAt = new Date(event.startsAt).getTime() + 6 * 3600e3;
  const now = Date.now();
  if (event.myStatus !== "going" || event.status !== "published" || now > closesAt) return null;

  if (now < opensAt) {
    return (
      <p className="text-[12px] text-vf-faint leading-[1.5]" data-testid="contact-host-later">
        The host's number shows here the day before.
      </p>
    );
  }

  const reveal = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/events/${event.id}/contact`, { credentials: "include" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return toast({ title: body?.message || "Couldn't get the number", variant: "destructive" });
      setContact(body);
    } finally {
      setBusy(false);
    }
  };

  if (!contact) {
    return (
      <button
        onClick={reveal}
        disabled={busy}
        className="w-full h-10 rounded-full border border-vf-line text-vf-soft hover:border-vf-text/25 text-[13px] inline-flex items-center justify-center gap-2"
        data-testid="button-contact-host"
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Phone className="w-3.5 h-3.5" />} Contact the host
      </button>
    );
  }
  if (!contact.phone && !contact.whatsapp) {
    return <p className="text-[12px] text-vf-faint">The host didn't leave a number. Use the event chat.</p>;
  }
  const digits = (n: string) => n.replace(/[^\d]/g, "");
  return (
    <div className="flex gap-2" data-testid="contact-host-numbers">
      {contact.phone && (
        <a href={`tel:${contact.phone}`} className="flex-1 h-10 rounded-full border border-vf-line text-vf-soft text-[13px] inline-flex items-center justify-center gap-2">
          <Phone className="w-3.5 h-3.5" /> Call
        </a>
      )}
      {contact.whatsapp && (
        <a
          href={`https://wa.me/${digits(contact.whatsapp)}`}
          target="_blank"
          rel="noreferrer"
          className="flex-1 h-10 rounded-full border border-vf-line text-vf-soft text-[13px] inline-flex items-center justify-center gap-2"
        >
          <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
        </a>
      )}
    </div>
  );
}

/** Curated events: who's asking for a seat, and a yes or no for each. */
export function SeatRequestsPanel({ eventId }: { eventId: number }) {
  const { data } = useSeatRequests(eventId, true);
  const decide = useDecideSeatRequest();
  const requests = data?.requests ?? [];
  const full = data?.seatCount != null && data.goingCount >= data.seatCount;

  return (
    <div className="flex flex-col gap-2.5" data-testid="seat-requests">
      <div className="flex items-baseline justify-between">
        <div className={EYEBROW}>Asking for a seat</div>
        {data?.seatCount != null && (
          <div className="text-[12px] text-vf-faint">{data.goingCount} of {data.seatCount} seats taken</div>
        )}
      </div>
      {requests.length === 0 ? (
        <p className="text-[12.5px] text-vf-faint">Nobody's asked yet. You'll see each request here.</p>
      ) : (
        requests.map((r) => {
          const busy = decide.isPending && decide.variables?.userId === r.userId;
          return (
            <div key={r.userId} className="flex items-center gap-2.5" data-testid={`seat-request-${r.userId}`}>
              <div className="w-8 h-8 rounded-full overflow-hidden shrink-0 bg-vf-surface flex items-center justify-center">
                {r.coverPhotoUrl ? (
                  <img src={sized(r.coverPhotoUrl, 160)} alt="" className="w-full h-full object-cover" />
                ) : (
                  <span className="font-serif text-[12px] text-vf-soft">{(r.displayName || "?")[0]}</span>
                )}
              </div>
              <span className="text-[13.5px] text-vf-text flex-1 truncate">
                {r.displayName || "Someone"}
                {genderLabel(r.gender) && (
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-vf-faint"> · {genderLabel(r.gender)}</span>
                )}
              </span>
              <button
                onClick={() => decide.mutate({ eventId, userId: r.userId, decision: "decline" })}
                disabled={busy}
                className="h-8 w-8 rounded-full border border-vf-line text-vf-faint hover:text-vf-text inline-flex items-center justify-center"
                aria-label={`Decline ${r.displayName || "this request"}`}
                data-testid={`button-decline-${r.userId}`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => decide.mutate({ eventId, userId: r.userId, decision: "approve" })}
                disabled={busy || full}
                className="h-8 px-3 rounded-full bg-vf-ember text-vf-ink text-[12.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                data-testid={`button-approve-${r.userId}`}
              >
                {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />} Yes
              </button>
            </div>
          );
        })
      )}
      {full && requests.length > 0 && (
        <p className="text-[12px] text-vf-faint">Every seat is taken. Add seats under Edit to say yes to more.</p>
      )}
    </div>
  );
}

/**
 * The host's co-hosts (shared/event-access.ts): up to 3 people going, who can
 * edit the event, run the door and answer seat requests.
 */
export function CoHostsPanel({ eventId, coHosts, going }: {
  eventId: number;
  coHosts: { userId: string; name: string }[];
  going: { userId: string; displayName: string | null }[];
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState("");
  const call = async (method: "POST" | "DELETE", userId: string) => {
    setBusy(true);
    try {
      const res = await fetch(method === "POST" ? `/api/events/${eventId}/cohosts` : `/api/events/${eventId}/cohosts/${encodeURIComponent(userId)}`, {
        method, credentials: "include", headers: { "Content-Type": "application/json" },
        body: method === "POST" ? JSON.stringify({ userId }) : undefined,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return toast({ title: body?.message || "Couldn't save that", variant: "destructive" });
      setPick("");
      qc.invalidateQueries({ queryKey: ["/api/events", eventId] });
    } finally {
      setBusy(false);
    }
  };
  const candidates = going.filter((g) => !coHosts.some((c) => c.userId === g.userId));
  return (
    <div className="flex flex-col gap-2" data-testid="cohosts-panel">
      <div className="text-[12.5px] text-vf-muted">Co-hosts can edit the event, check people in and answer requests. The money and calling it off stay with you.</div>
      {coHosts.map((c) => (
        <div key={c.userId} className="flex items-center justify-between text-[13px] text-vf-text">
          <span>{c.name}</span>
          <button disabled={busy} onClick={() => call("DELETE", c.userId)} className="text-vf-faint hover:text-vf-text text-[12px]" data-testid={`cohost-remove-${c.userId}`}>Remove</button>
        </div>
      ))}
      {coHosts.length < 3 && candidates.length > 0 && (
        <div className="flex gap-2">
          <select value={pick} onChange={(e) => setPick(e.target.value)} className="flex-1 bg-vf-ink border border-vf-line rounded-[10px] px-2 h-9 text-[13px] text-vf-text" data-testid="cohost-pick">
            <option value="">Add a co-host from who's going</option>
            {candidates.map((g) => <option key={g.userId} value={g.userId}>{g.displayName || "A member"}</option>)}
          </select>
          <button disabled={busy || !pick} onClick={() => call("POST", pick)} className="px-3 h-9 rounded-full border border-vf-line text-vf-soft text-[13px] disabled:opacity-50" data-testid="cohost-add">Add</button>
        </div>
      )}
    </div>
  );
}
