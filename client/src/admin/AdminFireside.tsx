import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adminGet, adminPatch } from "./api";
import { PageHeader, StatTile, LABEL, MONO, LINE, SURFACE, MUTED, FAINT, TEXT, ALERT } from "./AdminShell";
import { FIRESIDE_NAME } from "@shared/fireside";

// Fireside (server/admin/fireside.ts): open it to members, choose who can try
// it before then, and see how each evening went.
type Night = { night: string; seats: number; groups: number; came: number; friendships: number };
type Data = { open: boolean; testers: string[]; today: string; nights: Night[]; people: number; cameBack: number };

const KEY = ["admin", "fireside"];
const day = (n: string) => new Date(`${n}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const button = (color: string): React.CSSProperties => ({ fontSize: 13, fontWeight: 600, padding: "8px 14px", borderRadius: 8, cursor: "pointer", background: "transparent", color, border: `1px solid ${color === TEXT ? LINE : `${color}88`}` });

export default function AdminFireside() {
  const qc = useQueryClient();
  const { data, error: failed } = useQuery<Data>({ queryKey: KEY, queryFn: () => adminGet("/api/admin/fireside") });
  const [error, setError] = useState<string | null>(null);
  const [emails, setEmails] = useState("");
  const saved = data?.testers.join("\n") ?? "";
  useEffect(() => setEmails(saved), [saved]);
  const save = useMutation({
    mutationFn: (patch: { open?: boolean; testers?: string[] }) => adminPatch("/api/admin/fireside", patch),
    onSuccess: (d: any) => { setError(null); qc.setQueryData(KEY, d); },
    onError: (e: any) => setError(e?.message ?? "That didn't work"),
  });
  if (!data) return <p style={{ color: FAINT }}>{failed ? "Couldn't load." : "Loading…"}</p>;
  const toggle = () => {
    if (window.confirm(data.open ? `Close ${FIRESIDE_NAME} to members? Groups already talking can finish.` : `Open ${FIRESIDE_NAME} to everyone on Friends?`)) save.mutate({ open: !data.open });
  };
  const cell: React.CSSProperties = { padding: "10px 14px", textAlign: "right", borderTop: `1px solid ${LINE}` };

  return (
    <div style={{ maxWidth: 860 }}>
      <PageHeader title={FIRESIDE_NAME} sub="Every evening at 20:00, groups of four from the Friends side talk for 45 minutes, then privately pick who to stay in touch with." />
      {error && <div role="alert" style={{ border: `1px solid ${ALERT}66`, background: `${ALERT}14`, color: TEXT, padding: "10px 12px", borderRadius: 8, marginBottom: 14, fontSize: 13 }}>{error}</div>}

      <div style={{ border: `1px solid ${LINE}`, borderRadius: 10, background: SURFACE, padding: 14, display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 260px" }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: TEXT }} data-testid="fireside-state">{data.open ? "Open to everyone on Friends" : "Closed to members"}</div>
          <div style={{ fontSize: 13, color: MUTED, marginTop: 3 }}>{data.open ? "Members see it on their Friends home every day." : "Only the people below can see it. Open it once enough people are on Friends in the evenings."}</div>
        </div>
        <button style={button(data.open ? ALERT : TEXT)} disabled={save.isPending} onClick={toggle} data-testid="fireside-toggle">{data.open ? "Close it" : "Open it"}</button>
      </div>

      <div style={{ marginTop: 22 }}>
        <label htmlFor="fireside-testers" style={{ ...LABEL, color: MUTED, display: "block", marginBottom: 8 }}>Who can try it while it's closed</label>
        <textarea id="fireside-testers" rows={4} value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="One email a line" data-testid="fireside-testers"
          style={{ width: "100%", background: SURFACE, border: `1px solid ${LINE}`, color: TEXT, borderRadius: 8, padding: "9px 11px", fontSize: 14, fontFamily: "inherit" }} />
        <div style={{ marginTop: 8, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button style={button(TEXT)} disabled={save.isPending || emails.trim() === saved} onClick={() => save.mutate({ testers: emails.split(/[\s,]+/).filter(Boolean) })} data-testid="fireside-save-testers">Save</button>
          <span style={{ fontSize: 12.5, color: FAINT }}>It takes at least three people with seats to make a group.</span>
        </div>
      </div>

      <div style={{ marginTop: 22, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 10 }}>
        <StatTile label="People who came" value={data.people} trend="in the last two weeks" testId="fireside-people" />
        <StatTile label="Came back" value={data.people ? `${Math.round((data.cameBack / data.people) * 100)}%` : "–"} trend="came a second time. Aim for half" testId="fireside-back" />
      </div>

      <div style={{ marginTop: 22 }}>
        <div style={{ ...LABEL, color: MUTED, marginBottom: 8 }}>The last two weeks</div>
        <div style={{ border: `1px solid ${LINE}`, borderRadius: 10, background: SURFACE, overflowX: "auto" }}>
          {!data.nights.length ? <p style={{ color: FAINT, padding: 14, margin: 0, fontSize: 13 }}>No seats saved yet.</p> : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5, color: TEXT }}>
              <thead>
                <tr style={{ color: MUTED, fontSize: 12.5 }}>
                  {["Evening", "Seats", "Groups", "Came", "New friendships"].map((h, i) => <th key={h} scope="col" style={{ padding: "10px 14px", fontWeight: 500, textAlign: i ? "right" : "left", whiteSpace: "nowrap" }}>{h}</th>)}
                </tr>
              </thead>
              <tbody style={MONO}>
                {data.nights.map((n) => (
                  <tr key={n.night}>
                    <th scope="row" style={{ ...cell, textAlign: "left", fontWeight: 400, whiteSpace: "nowrap" }}>{n.night === data.today ? "Today" : day(n.night)}</th>
                    <td style={cell}>{n.seats}</td><td style={cell}>{n.groups}</td><td style={cell}>{n.came}</td><td style={cell}>{n.friendships}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
