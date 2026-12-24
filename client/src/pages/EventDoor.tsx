// The door (docs/destira-3-upgrade-prompt.md Part J). The host scans an
// attendee's pass with any camera app; it opens here and checks them in,
// once. The host can also type a pass code or tick people off by hand.
import { useCallback, useEffect, useRef, useState } from "react";
import { backTo } from "@/lib/back";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, CloudOff, Loader2, ScanLine, X } from "lucide-react";
import { LayoutShell } from "@/components/layout-shell";
import { VfAvatar } from "@/components/ui-vf";
import type { CheckInResult, DoorList } from "@shared/event-door";
import { ListSkeleton } from "@/components/ui-vf/skeletons";
import { DoorScanner, type ScannedPass } from "@/components/door-scanner";

const EYEBROW = "font-mono text-[10.5px] uppercase tracking-[0.16em] text-vf-faint";
const hm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

async function post(eventId: number, body: object): Promise<CheckInResult> {
  const res = await fetch(`/api/events/${eventId}/door/checkin`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out?.message || "Something went wrong");
  return out;
}

// Check-ins made with no signal wait here, per event, and go through as soon
// as the phone is back online. The server still checks every pass.
const queueKey = (eventId: number) => `destira:door-queue:${eventId}`;
type Queued = { a?: number; t?: string; code?: string };
function readQueue(eventId: number): Queued[] {
  try { return JSON.parse(localStorage.getItem(queueKey(eventId)) || "[]"); } catch { return []; }
}
function writeQueue(eventId: number, q: Queued[]) {
  try {
    if (q.length) localStorage.setItem(queueKey(eventId), JSON.stringify(q));
    else localStorage.removeItem(queueKey(eventId));
  } catch { /* storage blocked: nothing to keep */ }
}

function Result({ r, error, offlineName }: { r: CheckInResult | null; error: string | null; offlineName?: string | null }) {
  if (offlineName !== undefined && offlineName !== null) {
    return (
      <div className="rounded-[20px] border border-vf-gold/50 bg-vf-gold/[0.08] p-5 flex items-center gap-3" data-testid="door-result-offline">
        <CloudOff className="w-6 h-6 text-vf-gold shrink-0" />
        <div>
          <div className="font-serif text-[24px] leading-[1.1] text-vf-text">{offlineName || "Pass saved"}</div>
          <div className="text-[13px] text-vf-muted mt-1">No signal. Saved on this phone, it checks in when you're back online.</div>
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="rounded-[20px] border border-vf-ember/40 bg-vf-ember/[0.06] p-5 flex items-center gap-3" data-testid="door-result-error">
        <X className="w-6 h-6 text-vf-ember shrink-0" />
        <div className="text-[15px] text-vf-text">{error}</div>
      </div>
    );
  }
  if (!r) return null;
  const fresh = r.status === "checked_in";
  return (
    <div className={`rounded-[20px] border p-5 flex items-center gap-4 ${fresh ? "border-vf-mint/50 bg-vf-mint/[0.1]" : "border-vf-gold/50 bg-vf-gold/[0.08]"}`} data-testid="door-result">
      <VfAvatar size={56} src={r.person.photoUrl ?? undefined} name={r.person.name} seed={r.person.userId} />
      <div>
        <div className="font-serif text-[26px] leading-[1.1] text-vf-text">{fresh ? `${r.person.name} is in` : `${r.person.name} is already in`}</div>
        <div className="text-[13px] text-vf-muted mt-1">
          {fresh ? "Checked in. Welcome them." : `Checked in at ${hm(r.person.checkedInAt!)}. This pass has been used.`}
        </div>
      </div>
    </div>
  );
}

export default function EventDoor({ params }: { params: { id: string } }) {
  const eventId = Number(params.id);
  const key = [`/api/events/${eventId}/door`];
  const qc = useQueryClient();
  const { data, error: listError, isLoading } = useQuery<DoorList>({ queryKey: key, retry: false, refetchInterval: 15000 });
  const [result, setResult] = useState<CheckInResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<number | "code" | null>(null);
  const scanned = useRef(false);
  const [scanning, setScanning] = useState(false);
  const [offlineName, setOfflineName] = useState<string | null | undefined>(undefined);
  const [waiting, setWaiting] = useState(() => readQueue(eventId).length);

  const run = async (body: Queued, mark: number | "code") => {
    setBusy(mark); setError(null); setOfflineName(undefined);
    try {
      setResult(await post(eventId, body));
      await qc.invalidateQueries({ queryKey: key });
      return true;
    } catch (e: any) {
      setResult(null);
      // fetch throws a TypeError when there's no network at all.
      if (e instanceof TypeError || !navigator.onLine) {
        const q = [...readQueue(eventId), body];
        writeQueue(eventId, q);
        setWaiting(q.length);
        const person = body.a != null ? data?.people.find((p) => p.attendeeId === body.a) : undefined;
        setOfflineName(person?.name ?? "");
        return true;
      }
      setError(e.message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  // Send what waited for a signal, oldest first.
  const flush = useCallback(async () => {
    const q = readQueue(eventId);
    if (!q.length || !navigator.onLine) return;
    const left: Queued[] = [];
    for (const body of q) {
      try { await post(eventId, body); } catch (e) { if (e instanceof TypeError) left.push(body); }
    }
    writeQueue(eventId, left);
    setWaiting(left.length);
    await qc.invalidateQueries({ queryKey: key });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, qc]);
  useEffect(() => {
    flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, [flush]);

  const onPass = useCallback((pass: ScannedPass) => { void run(pass, "code"); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [eventId, data]);

  // Opened from a scanned pass: check them in straight away, once.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const a = q.get("a"), t = q.get("t");
    if (!a || !t || scanned.current) return;
    scanned.current = true;
    run({ a: Number(a), t }, "code").then(() => window.history.replaceState(null, "", `/events/${eventId}/door`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);

  return (
    <LayoutShell>
      <div className="max-w-[520px] mx-auto pb-10 flex flex-col gap-5" data-testid="page-event-door">
        <button type="button" onClick={() => backTo(`/events/${eventId}`)} className="self-start inline-flex items-center gap-1.5 min-h-[44px] text-[13px] text-vf-muted"><ArrowLeft className="w-4 h-4" /> Event</button>
        <div>
          <div className={EYEBROW}>The door</div>
          <h1 className="font-serif font-normal text-[30px] leading-[1.1] text-vf-text mt-2">{data?.title ?? "Check-in"}</h1>
        </div>

        <Result r={result} error={error} offlineName={offlineName} />
        {waiting > 0 && (
          <p className="text-[12.5px] text-vf-gold -mt-2" data-testid="door-waiting">
            {waiting} check-in{waiting === 1 ? "" : "s"} saved on this phone, sending when you're back online.
          </p>
        )}

        {isLoading ? (
          <ListSkeleton eyebrow={false} />
        ) : listError || !data ? (
          !error && <p className="text-[14px] text-vf-muted">Only the host sees the door list. If you're going, show your door pass from the event page.</p>
        ) : (
          <>
            <div className="flex items-baseline justify-between">
              <div className="font-serif text-[40px] leading-none text-vf-text" data-testid="door-count">{data.inCount}<span className="text-[18px] text-vf-faint"> of {data.people.length} in</span></div>
              {!data.open && <span className="text-[12.5px] text-vf-faint">Opens {new Date(data.opensAt).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })}</span>}
            </div>
            {scanning ? (
              <DoorScanner eventId={eventId} onPass={onPass} onClose={() => setScanning(false)} />
            ) : (
              <button
                onClick={() => setScanning(true)}
                disabled={!data.open}
                className="h-12 rounded-full bg-vf-ember text-vf-ink font-semibold text-[15px] inline-flex items-center justify-center gap-2 disabled:opacity-50"
                data-testid="button-open-scanner"
              >
                <ScanLine className="w-5 h-5" /> Scan passes
              </button>
            )}
            <p className="text-[13px] text-vf-muted -mt-2">Scan each pass here, or with your phone's camera. With no signal, check-ins are saved and sent later.</p>

            <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (await run({ code }, "code")) setCode(""); }}>
              <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 6))} placeholder="Or type a pass code"
                className="flex-1 h-11 rounded-full border border-vf-line bg-transparent px-4 font-mono tracking-[0.2em] text-[15px] text-vf-text placeholder:tracking-normal placeholder:font-sans placeholder:text-vf-faint"
                data-testid="input-door-code" />
              <button disabled={code.length < 6 || busy !== null || !data.open} className="h-11 px-5 rounded-full bg-vf-ember text-vf-ink font-medium text-[14px] disabled:opacity-50" data-testid="button-door-code">
                Check in
              </button>
            </form>

            <div className="flex flex-col gap-1.5">
              {data.people.map((p) => (
                <div key={p.attendeeId} className="flex items-center gap-3 rounded-2xl border border-vf-line p-2.5" data-testid={`door-person-${p.userId}`}>
                  <VfAvatar size={36} src={p.photoUrl ?? undefined} name={p.name} seed={p.userId} />
                  <div className="flex-1 text-[14.5px] text-vf-text">{p.name}</div>
                  {p.checkedInAt ? (
                    <span className="text-[12.5px] text-vf-mint inline-flex items-center gap-1"><Check className="w-3.5 h-3.5" /> {hm(p.checkedInAt)}</span>
                  ) : (
                    <button onClick={() => run({ a: p.attendeeId }, p.attendeeId)} disabled={busy !== null || !data.open}
                      className="h-9 px-3.5 rounded-full border border-vf-line text-vf-soft text-[13px] disabled:opacity-50" data-testid={`door-checkin-${p.userId}`}>
                      {busy === p.attendeeId ? <Loader2 className="w-4 h-4 animate-spin" /> : "Check in"}
                    </button>
                  )}
                </div>
              ))}
              {!data.people.length && <p className="text-[13px] text-vf-faint">Nobody's going yet.</p>}
            </div>
          </>
        )}
      </div>
    </LayoutShell>
  );
}
