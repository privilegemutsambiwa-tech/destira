// A room's filters and its reported messages, for the room's admins
// (server/room-safety.ts). Shown on the room's settings page; the chat shows
// admins a line when something is waiting.
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Flag, Loader2, ShieldCheck } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { ROOM_AUTO_HIDE_REPORTS, ROOM_BLOCKED_WORDS_MAX, ROOM_NEW_LINK_HOURS, type RoomReport, type RoomSafetySettings } from "@shared/lounge";

const safetyKey = (groupId: number) => [`/api/groups/${groupId}/safety`];
const reportsKey = (groupId: number) => [`/api/groups/${groupId}/reports`];
export const useRoomReports = (groupId: number, enabled: boolean) =>
  useQuery<RoomReport[]>({ queryKey: reportsKey(groupId), enabled, refetchInterval: enabled ? 60_000 : false });

async function call(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, credentials: "include", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || "Something went wrong");
  return data;
}

const card: React.CSSProperties = { background: "var(--vf-surface2)", border: "1px solid var(--vf-line)", borderRadius: "12px", padding: "16px" };
const heading = "text-xs font-semibold uppercase mb-3";
const headingStyle: React.CSSProperties = { color: "var(--vf-muted)", letterSpacing: "0.5px" };

/** For admins in the chat: a line when reported messages are waiting. */
export function ReportsWaitingBar({ groupId, enabled }: { groupId: number; enabled: boolean }) {
  const { data } = useRoomReports(groupId, enabled);
  const [, setLocation] = useLocation();
  const n = data?.length ?? 0;
  if (!enabled || !n) return null;
  return (
    <button
      onClick={() => setLocation(`/lounge/group/${groupId}/settings#reports`)}
      className="vf-press flex items-center gap-3 px-4 py-2 text-left border-b border-vf-line bg-vf-surface2"
      data-testid="bar-reports-waiting"
    >
      <Flag className="w-4 h-4 shrink-0 text-vf-ember" aria-hidden="true" />
      <span className="flex-1 min-w-0 text-[13.5px] text-vf-text truncate">{n === 1 ? "1 reported message" : `${n} reported messages`} to review</span>
      <span className="text-[13px] font-semibold text-vf-ember shrink-0">Review</span>
    </button>
  );
}

export function RoomFiltersSetting({ groupId }: { groupId: number }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data } = useQuery<RoomSafetySettings>({ queryKey: safetyKey(groupId) });
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setWords(data.words.join(", ")); }, [data]);
  if (!data) return null;
  const save = async (patch: { linksFromNew?: boolean; words?: string }, done: string) => {
    setBusy(true);
    try {
      const next = await call(`/api/groups/${groupId}/safety`, "PUT", patch);
      qc.setQueryData(safetyKey(groupId), next);
      toast({ title: done });
    } catch (e: any) {
      toast({ title: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  const dirty = words.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean).join(", ") !== data.words.join(", ");
  return (
    <div style={card} data-testid="room-filters">
      <p className={heading} style={headingStyle}>Filters</p>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm text-foreground">Hold links from new members</div>
          <div className="text-xs mt-0.5" style={{ color: "var(--vf-muted)" }}>
            For their first {ROOM_NEW_LINK_HOURS} hours, members can't post links to other sites. Stops most spam and scams.
          </div>
        </div>
        <Switch
          checked={data.linksFromNew}
          disabled={busy}
          onCheckedChange={(v) => save({ linksFromNew: v }, v ? "New members' links are held" : "New members can post links")}
          data-testid="switch-links-from-new"
        />
      </div>
      <div style={{ height: "1px", background: "var(--vf-line)", margin: "14px 0" }} />
      <div className="text-sm text-foreground">Blocked words</div>
      <div className="text-xs mt-0.5 mb-2" style={{ color: "var(--vf-muted)" }}>
        Messages with these words or phrases don't go through. Separate them with commas, up to {ROOM_BLOCKED_WORDS_MAX}. Admins aren't filtered.
      </div>
      <textarea
        value={words}
        onChange={(e) => setWords(e.target.value)}
        rows={2}
        placeholder="e.g. forex, send money, investment plan"
        className="w-full px-3 py-2.5 text-[14px] rounded-[10px] bg-[var(--vf-elevated)] border border-transparent text-vf-text outline-none focus:border-vf-line resize-none"
        data-testid="input-blocked-words"
      />
      {dirty && (
        <button
          type="button"
          disabled={busy}
          onClick={() => save({ words }, "Blocked words saved")}
          className="vf-press mt-2 h-9 px-4 rounded-full text-[13px] font-semibold bg-vf-ember text-vf-ink disabled:opacity-60"
          data-testid="button-save-words"
        >
          Save words
        </button>
      )}
    </div>
  );
}

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 60) return `${Math.max(m, 1)} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
};

export function RoomReportsQueue({ groupId }: { groupId: number }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data } = useRoomReports(groupId, true);
  const [busy, setBusy] = useState<number | null>(null);
  useEffect(() => {
    if (data && window.location.hash === "#reports") document.getElementById("reports")?.scrollIntoView({ block: "start" });
  }, [!!data]);
  if (!data) return null;
  const act = async (r: RoomReport, action: "keep" | "remove") => {
    setBusy(r.messageId);
    try {
      await call(`/api/groups/${groupId}/reports/${r.messageId}`, "POST", { action });
      await qc.invalidateQueries({ queryKey: reportsKey(groupId) });
      qc.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] });
      toast({ title: action === "keep" ? "Kept. It's back in the room." : "Removed. The sender has been told why." });
    } catch (e: any) {
      toast({ title: e.message, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div style={card} id="reports" data-testid="room-reports">
      <p className={heading} style={headingStyle}>Reported messages</p>
      {data.length === 0 ? (
        <div className="flex items-start gap-2 text-[13px]" style={{ color: "var(--vf-muted)" }}>
          <ShieldCheck className="w-4 h-4 shrink-0 mt-px text-vf-mint" aria-hidden="true" />
          <span>Nothing to review. When members report a message, it shows here. Reports from {ROOM_AUTO_HIDE_REPORTS} people hide it until you decide.</span>
        </div>
      ) : (
        <div className="space-y-3">
          {data.map((r) => (
            <div key={r.messageId} className="rounded-[10px] p-3 bg-[var(--vf-elevated)]" data-testid={`room-report-${r.messageId}`}>
              <div className="flex items-center gap-2 text-[12px]" style={{ color: "var(--vf-muted)" }}>
                <span className="font-semibold text-vf-text">{r.authorName}</span>
                <span>· {r.reports === 1 ? "1 report" : `${r.reports} reports`} · {ago(r.firstReportedAt)}</span>
                {r.hidden && <span className="ml-auto font-mono uppercase tracking-[0.08em] text-vf-ember" style={{ fontSize: "9.5px" }}>Hidden</span>}
              </div>
              <div className="text-[14px] text-vf-text mt-1.5 whitespace-pre-wrap break-words">
                {r.contentType === "text" || r.contentType === "hangout" ? r.content : `(${r.contentType})`}
              </div>
              {r.reasons.length > 0 && (
                <div className="text-[12.5px] mt-1.5" style={{ color: "var(--vf-muted)" }}>Why: {r.reasons.map((x) => `“${x}”`).join(", ")}</div>
              )}
              <div className="flex gap-2 mt-2.5">
                {busy === r.messageId ? (
                  <Loader2 className="w-4 h-4 animate-spin text-vf-faint" />
                ) : (
                  <>
                    <button onClick={() => act(r, "remove")} className="vf-press h-8 px-3.5 rounded-full text-[12.5px] font-semibold bg-vf-ember text-vf-ink" data-testid={`report-remove-${r.messageId}`}>Remove</button>
                    <button onClick={() => act(r, "keep")} className="vf-press h-8 px-3.5 rounded-full text-[12.5px] border border-vf-line text-vf-text" data-testid={`report-keep-${r.messageId}`}>Keep</button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
