import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Menu, LogOut, Sun, Moon } from "lucide-react";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { adminGet, adminPost, AdminApiError } from "./api";
import "./admin.css";

// Theme colours are CSS variables (admin.css) so the console can switch
// between dark and light without re-rendering every page. EMBER and ALERT
// stay hex: pages append alpha to them (`${EMBER}22`).
export const INK = "var(--c-ink)";
export const SURFACE = "var(--c-surface)";
export const SURFACE2 = "var(--c-surface2)";
export const LINE = "var(--c-line)";
export const TEXT = "var(--c-text)";
export const MUTED = "var(--c-muted)";
export const FAINT = "var(--c-faint)";
// Success text: mint on dark, deep green on white.
export const OK = "var(--c-ok)";
export const EMBER = "#FF6B4A";
// The one alert colour, used sparingly, and never the only signal — every use
// is paired with a text label. Distinct from ember so the two are never
// confused: ember = primary action, this = something is actually wrong.
export const ALERT = "#EF4444";

export const LABEL: React.CSSProperties = {
  fontFamily: '"DM Mono", monospace',
  fontSize: 10.5,
  letterSpacing: "0.16em",
  textTransform: "uppercase",
  color: FAINT,
};
export const MONO: React.CSSProperties = { fontFamily: '"DM Mono", monospace' };
export const SERIF: React.CSSProperties = { fontFamily: '"Instrument Serif", serif', fontWeight: 400 };

/** Every timestamp in the console goes through this — date, time, and the
 *  viewer's own timezone stated explicitly. "9:05:59 PM" with no date or
 *  zone is ambiguous the moment more than one person or one day is involved. */
export function formatDateTime(iso: string | number | Date): string {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const tz = get("timeZoneName");
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}${tz ? ` ${tz}` : ""}`;
}

/** Money is always two decimals. A real figure that rounds to $0.00 still
 *  shows $0.00 — with the raw amount underneath in mono, muted, so "is this
 *  actually zero or just small" has an answer without a third decimal place
 *  cluttering the headline number. */
export function Money({ usd, size = 30 }: { usd: number | null | undefined; size?: number }) {
  if (usd == null) return <span style={{ ...SERIF, fontSize: size }}>—</span>;
  const rounds_to_zero = usd > 0 && usd < 0.005;
  return (
    <span>
      <span style={{ ...SERIF, fontSize: size }}>${usd.toFixed(2)}</span>
      {rounds_to_zero && <div style={{ ...MONO, fontSize: 10.5, color: FAINT, marginTop: 2 }}>raw: ${usd.toFixed(4)}</div>}
    </span>
  );
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

export type ConsoleTheme = "dark" | "light";
const THEME_KEY = "console-theme";

function readTheme(): ConsoleTheme {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function applyTheme(theme: ConsoleTheme) {
  if (typeof document === "undefined") return;
  if (theme === "light") document.documentElement.dataset.consoleTheme = "light";
  else delete document.documentElement.dataset.consoleTheme;
}

// Apply the saved theme as soon as the console chunk loads, so the sign-in
// page and the first paint of the shell already use it.
applyTheme(readTheme());

export function useConsoleTheme(): [ConsoleTheme, () => void] {
  const [theme, setTheme] = useState<ConsoleTheme>(readTheme);
  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* private mode: the choice just won't be remembered */
    }
  }, [theme]);
  return [theme, useCallback(() => setTheme((t) => (t === "light" ? "dark" : "light")), [])];
}

function ThemeToggle({ theme, onToggle, testId }: { theme: ConsoleTheme; onToggle: () => void; testId: string }) {
  const light = theme === "light";
  return (
    <button
      type="button"
      onClick={onToggle}
      role="switch"
      aria-checked={light}
      aria-label="Light mode"
      style={{
        height: 34,
        borderRadius: 6,
        border: `1px solid ${LINE}`,
        background: "transparent",
        color: MUTED,
        fontSize: 12.5,
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
      }}
      data-testid={testId}
    >
      {light ? <Moon size={14} aria-hidden /> : <Sun size={14} aria-hidden />}
      {light ? "Dark mode" : "Light mode"}
    </button>
  );
}

/** Below this, the desktop sidebar gives way to the drawer nav — matches
 *  Tailwind's `md` breakpoint so it lines up with the rest of the app. */
function useIsMobile(breakpoint = 768): boolean {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    setIsMobile(mq.matches);
    const onChange = () => setIsMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [breakpoint]);
  return isMobile;
}

const NAV = [
  { href: "/console", label: "Overview" },
  { href: "/console/members", label: "Members" },
  { href: "/console/reports", label: "Reports", badgeKey: "openReports" as const },
  { href: "/console/events", label: "Events", badgeKey: "pendingEvents" as const },
  { href: "/console/verification", label: "Verification", badgeKey: "pendingVerifications" as const },
  { href: "/console/risk", label: "Risk", badgeKey: "openRisk" as const },
  { href: "/console/crown", label: "Crown", badgeKey: "crownApplications" as const },
  { href: "/console/matchmaker", label: "Matchmaker", badgeKey: "matchmakerChats" as const },
  { href: "/console/crown-table", label: "Crown Table" },
  { href: "/console/fireside", label: "Fireside" },
  { href: "/console/date-on-me", label: "Date on me", badgeKey: "dateOnMeRefunds" as const },
  { href: "/console/tickets", label: "Tickets", badgeKey: "ticketsToAction" as const },
  { href: "/console/events/official", label: "Official events" },
  { href: "/console/status", label: "Destira status" },
  { href: "/console/partners", label: "Venue partners" },
  { href: "/console/feedback", label: "Feedback", badgeKey: "openFeedback" as const },
  { href: "/console/errors", label: "Errors", badgeKey: "newErrors" as const },
  { href: "/console/metrics", label: "Metrics" },
  { href: "/console/revenue", label: "Revenue" },
  { href: "/console/funnel", label: "Funnel" },
  { href: "/console/growth", label: "Growth" },
  { href: "/console/member-email", label: "Member emails" },
  { href: "/console/email", label: "Email alerts" },
];
// Below the fold, gated separately — support/read_only see neither.
const TEAM_NAV = [
  { href: "/console/team", label: "Team" },
  { href: "/console/account", label: "My account" },
];

// ── step-up: re-enter password for a destructive action ─────────────────
// A shared prompt + retry wrapper so every page that needs it (Team's
// suspend/remove/role-change, Account's sign-out-everywhere and recovery
// code regeneration) asks the same way, once, instead of five bespoke
// password modals.
type StepUpFn = <T>(action: () => Promise<T>) => Promise<T>;
const StepUpContext = createContext<StepUpFn>(async (action) => action());
export function useStepUp(): StepUpFn {
  return useContext(StepUpContext);
}

export function Modal({ children, onClose, width = 380 }: { children: React.ReactNode; onClose?: () => void; width?: number }) {
  return (
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100, padding: 16 }}
      onClick={onClose}
    >
      <div
        style={{ background: SURFACE, border: `1px solid ${LINE}`, borderRadius: 12, padding: 20, width: "100%", maxWidth: width, maxHeight: "90vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

function StepUpPrompt({ onSubmit, onCancel }: { onSubmit: (password: string) => void; onCancel: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await adminPost("/api/admin/auth/step-up", { password });
      onSubmit(password);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Wrong password");
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onCancel}>
      <div style={{ ...LABEL, marginBottom: 10 }}>Confirm it's you</div>
      <p style={{ fontSize: 13, color: MUTED, marginTop: 0, marginBottom: 12 }}>Re-enter your password to continue with this action.</p>
      <input
        type="password"
        autoFocus
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && password && !busy && submit()}
        style={{ width: "100%", height: 36, borderRadius: 6, border: `1px solid ${LINE}`, background: "rgba(var(--c-fg-rgb),.04)", color: TEXT, fontSize: 13, padding: "0 10px", boxSizing: "border-box" }}
        data-testid="step-up-password"
      />
      {error && <p style={{ color: ALERT, fontSize: 12.5, marginTop: 8 }}>{error}</p>}
      <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
        <button onClick={onCancel} style={{ height: 32, padding: "0 12px", borderRadius: 6, border: `1px solid ${LINE}`, background: "transparent", color: MUTED, fontSize: 12.5, cursor: "pointer" }}>
          Cancel
        </button>
        <button
          onClick={submit}
          disabled={!password || busy}
          style={{ height: 32, padding: "0 14px", borderRadius: 6, border: "none", background: EMBER, color: "#1a0e08", fontSize: 12.5, fontWeight: 600, cursor: password && !busy ? "pointer" : "not-allowed", opacity: password && !busy ? 1 : 0.5 }}
          data-testid="step-up-submit"
        >
          {busy ? "Checking…" : "Confirm"}
        </button>
      </div>
    </Modal>
  );
}

function StepUpProvider({ children }: { children: React.ReactNode }) {
  const [pending, setPending] = useState<{ resolve: () => void; reject: () => void } | null>(null);

  const withStepUp = useCallback(<T,>(action: () => Promise<T>): Promise<T> => {
    return action().catch((e) => {
      if (e instanceof AdminApiError && e.stepUpRequired) {
        return new Promise<T>((resolve, reject) => {
          setPending({
            resolve: () => {
              setPending(null);
              action().then(resolve, reject);
            },
            reject: () => {
              setPending(null);
              reject(e);
            },
          });
        });
      }
      throw e;
    });
  }, []);

  return (
    <StepUpContext.Provider value={withStepUp}>
      {children}
      {pending && <StepUpPrompt onSubmit={pending.resolve} onCancel={pending.reject} />}
    </StepUpContext.Provider>
  );
}

/** A destructive-action confirm — never the default button, never one
 *  click. `consequence` states what happens in plain words (not "are you
 *  sure?"); pass `requireReason` for actions the invariants require a
 *  written reason for. */
export function ConfirmDialog({
  title,
  consequence,
  confirmLabel,
  requireReason,
  onConfirm,
  onClose,
}: {
  title: string;
  consequence: React.ReactNode;
  confirmLabel: string;
  requireReason?: boolean;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (requireReason && !reason.trim()) {
      setError("A reason is required");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
      setBusy(false);
    }
  };

  return (
    <Modal onClose={busy ? undefined : onClose} width={440}>
      <div style={{ ...SERIF, fontSize: 19, color: TEXT, marginBottom: 8 }}>{title}</div>
      <div style={{ fontSize: 13, color: MUTED, lineHeight: 1.55, marginBottom: 14 }}>{consequence}</div>
      {requireReason && (
        <textarea
          autoFocus
          placeholder="Reason (required — kept in the audit log)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          style={{ width: "100%", borderRadius: 6, border: `1px solid ${LINE}`, background: "rgba(var(--c-fg-rgb),.04)", color: TEXT, fontSize: 13, padding: 10, boxSizing: "border-box", resize: "vertical", fontFamily: "inherit" }}
          data-testid="confirm-reason"
        />
      )}
      {error && <p style={{ color: ALERT, fontSize: 12.5, marginTop: 8 }}>{error}</p>}
      <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
        <button onClick={onClose} disabled={busy} style={{ height: 34, padding: "0 14px", borderRadius: 6, border: `1px solid ${LINE}`, background: "transparent", color: MUTED, fontSize: 12.5, cursor: "pointer" }}>
          Cancel
        </button>
        <button
          onClick={submit}
          disabled={busy}
          style={{ height: 34, padding: "0 14px", borderRadius: 6, border: `1px solid ${ALERT}`, background: "transparent", color: ALERT, fontSize: 12.5, fontWeight: 600, cursor: busy ? "not-allowed" : "pointer" }}
          data-testid="confirm-submit"
        >
          {busy ? "Working…" : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

type OverviewSnapshot = {
  openReports: number;
  safetyReportsOpen: number;
  failedPaymentsToday: number;
  openFeedback: number;
  newErrors?: number;
  pendingEvents: number;
  pendingVerifications: number;
  openRisk: number;
  crownApplications: number;
  matchmakerChats: number;
  dateOnMeRefunds: number;
  ticketsToAction: number;
};

export function AdminShell({ role, email, children }: { role: string; email?: string | null; children: React.ReactNode }) {
  const [location, setLocation] = useLocation();
  const isMobile = useIsMobile();
  const [theme, toggleTheme] = useConsoleTheme();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Same query key AdminOverview.tsx uses — one shared QueryClient means
  // this dedupes into the same request/cache entry, not a second poll.
  const { data: overview } = useQuery<OverviewSnapshot>({
    queryKey: ["admin", "overview"],
    queryFn: () => adminGet("/api/admin/overview"),
    refetchInterval: 30_000,
  });

  const signOut = async () => {
    await adminPost("/api/admin/auth/logout").catch(() => {});
    setLocation("/console/login");
    window.location.reload();
  };

  const isReportsRoute = location === "/console/reports" || location.startsWith("/console/reports/");
  const activeNavItem = [...NAV, ...TEAM_NAV].find((item) => location === item.href || (item.href === "/console/reports" && isReportsRoute));
  const pageTitle = activeNavItem?.label ?? "Console";
  const initials = (email || role || "?").slice(0, 2).toUpperCase();

  const attention = overview
    ? ([
        overview.safetyReportsOpen > 0 ? { label: "safety-category open", n: overview.safetyReportsOpen } : null,
        overview.openReports > 0 ? { label: "open reports", n: overview.openReports } : null,
        overview.failedPaymentsToday > 0 ? { label: "failed payments today", n: overview.failedPaymentsToday } : null,
        overview.pendingEvents > 0 ? { label: "events awaiting review", n: overview.pendingEvents } : null,
        overview.pendingVerifications > 0 ? { label: "selfies to verify", n: overview.pendingVerifications } : null,
        overview.openRisk > 0 ? { label: "members flagged for risk", n: overview.openRisk } : null,
        overview.crownApplications > 0 ? { label: "Crown applications", n: overview.crownApplications } : null,
        overview.matchmakerChats > 0 ? { label: "matchmaker chats asked for", n: overview.matchmakerChats } : null,
        overview.dateOnMeRefunds > 0 ? { label: "Date on me refunds to send", n: overview.dateOnMeRefunds } : null,
        overview.ticketsToAction > 0 ? { label: "ticket refunds and host payouts", n: overview.ticketsToAction } : null,
      ].filter(Boolean) as { label: string; n: number }[])
    : [];

  return (
    <div className="console-root" style={{ minHeight: "100vh", background: INK, color: TEXT, fontFamily: '"DM Sans", sans-serif' }}>
      {isMobile && (
        <header
          style={{
            position: "sticky",
            top: 0,
            zIndex: 20,
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "10px 14px",
            background: INK,
            borderBottom: `1px solid ${LINE}`,
            boxSizing: "border-box",
          }}
          data-testid="admin-mobile-header"
        >
          <button
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation"
            style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 34, height: 34, flexShrink: 0, borderRadius: 6, border: `1px solid ${LINE}`, background: "transparent", color: TEXT, cursor: "pointer" }}
            data-testid="admin-mobile-menu-toggle"
          >
            <Menu size={18} />
          </button>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={LABEL}>Destira Console</div>
            <div style={{ ...MONO, fontSize: 13, color: TEXT, marginTop: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{pageTitle}</div>
          </div>
          <div
            title={email ?? undefined}
            style={{ ...MONO, width: 30, height: 30, flexShrink: 0, borderRadius: "50%", background: "rgba(var(--c-fg-rgb),.06)", border: `1px solid ${LINE}`, color: MUTED, fontSize: 11, display: "flex", alignItems: "center", justifyContent: "center" }}
          >
            {initials}
          </div>
          <button
            onClick={signOut}
            aria-label="Sign out"
            style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 34, height: 34, flexShrink: 0, borderRadius: 6, border: `1px solid ${LINE}`, background: "transparent", color: MUTED, cursor: "pointer" }}
            data-testid="admin-mobile-sign-out"
          >
            <LogOut size={16} />
          </button>
        </header>
      )}
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent side="left" className="p-0 border-none w-[82%] sm:max-w-xs" style={{ background: SURFACE, color: TEXT }}>
          <SheetTitle className="sr-only">Console navigation</SheetTitle>
          <SheetDescription className="sr-only">Jump to a section of the admin console</SheetDescription>
          <div style={{ padding: 18, display: "flex", flexDirection: "column", gap: 20, height: "100%", overflowY: "auto", boxSizing: "border-box" }}>
            <div>
              <div style={LABEL}>Destira</div>
              <div style={{ ...MONO, fontSize: 13, color: TEXT, marginTop: 2 }}>console</div>
            </div>
            <nav style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {NAV.map((item) => {
                const active = location === item.href || (item.href === "/console/reports" && isReportsRoute);
                const badgeN = item.badgeKey && overview ? overview[item.badgeKey] : undefined;
                return (
                  <Link key={item.href} href={item.href}>
                    <div
                      onClick={() => setMobileNavOpen(false)}
                      style={{
                        padding: "10px 12px",
                        borderRadius: 6,
                        fontSize: 14,
                        cursor: "pointer",
                        background: active ? "rgba(var(--c-fg-rgb),.06)" : "transparent",
                        color: active ? TEXT : MUTED,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                      }}
                      data-testid={`admin-mobile-nav-${item.label.toLowerCase().replace(/\s+/g, "-")}`}
                    >
                      <span>{item.label}</span>
                      {badgeN != null && <span style={{ ...MONO, fontSize: 11, color: badgeN > 0 ? ALERT : FAINT }}>{badgeN}</span>}
                    </div>
                  </Link>
                );
              })}
              {(role === "owner" || role === "admin") && (
                <>
                  <div style={{ borderTop: `1px solid ${LINE}`, margin: "8px 0" }} />
                  {TEAM_NAV.map((item) => {
                    const active = location === item.href;
                    return (
                      <Link key={item.href} href={item.href}>
                        <div
                          onClick={() => setMobileNavOpen(false)}
                          style={{
                            padding: "10px 12px",
                            borderRadius: 6,
                            fontSize: 14,
                            cursor: "pointer",
                            background: active ? "rgba(var(--c-fg-rgb),.06)" : "transparent",
                            color: active ? TEXT : MUTED,
                          }}
                          data-testid={`admin-mobile-nav-${item.label.toLowerCase().replace(/\s+/g, "-")}`}
                        >
                          {item.label}
                        </div>
                      </Link>
                    );
                  })}
                </>
              )}
            </nav>
            <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
              <div>
                <div style={{ ...LABEL, color: FAINT }}>Role: {role}</div>
                {email && (
                  <div style={{ ...MONO, fontSize: 11, color: FAINT, marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={email}>
                    {email}
                  </div>
                )}
              </div>
              <ThemeToggle theme={theme} onToggle={toggleTheme} testId="admin-theme-toggle-drawer" />
              <button
                onClick={signOut}
                style={{ height: 34, borderRadius: 6, border: `1px solid ${LINE}`, background: "transparent", color: MUTED, fontSize: 12.5, cursor: "pointer" }}
                data-testid="admin-mobile-sign-out-drawer"
              >
                Sign out
              </button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
      <div style={{ display: "flex", minHeight: "100vh" }}>
        {!isMobile && (
        <aside style={{ width: 200, flexShrink: 0, borderRight: `1px solid ${LINE}`, padding: 18, display: "flex", flexDirection: "column", gap: 20 }}>
          <div>
            <div style={LABEL}>Destira</div>
            <div style={{ ...MONO, fontSize: 13, color: TEXT, marginTop: 2 }}>console</div>
          </div>
          <nav style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {NAV.map((item) => {
              const active = location === item.href;
              const badgeN = item.badgeKey && overview ? overview[item.badgeKey] : undefined;
              return (
                <Link key={item.href} href={item.href}>
                  <div
                    style={{
                      padding: "8px 10px",
                      borderRadius: 6,
                      fontSize: 13.5,
                      cursor: "pointer",
                      background: active ? "rgba(var(--c-fg-rgb),.06)" : "transparent",
                      color: active ? TEXT : MUTED,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                    data-testid={`admin-nav-${item.label.toLowerCase()}`}
                  >
                    <span>{item.label}</span>
                    {badgeN != null && (
                      <span style={{ ...MONO, fontSize: 11, color: badgeN > 0 ? ALERT : FAINT }}>{badgeN}</span>
                    )}
                  </div>
                </Link>
              );
            })}
            {(role === "owner" || role === "admin") && (
              <>
                <div style={{ borderTop: `1px solid ${LINE}`, margin: "8px 0" }} />
                {TEAM_NAV.map((item) => {
                  const active = location === item.href;
                  return (
                    <Link key={item.href} href={item.href}>
                      <div
                        style={{
                          padding: "8px 10px",
                          borderRadius: 6,
                          fontSize: 13.5,
                          cursor: "pointer",
                          background: active ? "rgba(var(--c-fg-rgb),.06)" : "transparent",
                          color: active ? TEXT : MUTED,
                        }}
                        data-testid={`admin-nav-${item.label.toLowerCase().replace(/\s+/g, "-")}`}
                      >
                        {item.label}
                      </div>
                    </Link>
                  );
                })}
              </>
            )}
          </nav>

          <div>
            <div style={{ ...LABEL, marginBottom: 8 }}>Needs attention</div>
            {attention.length === 0 ? (
              <p style={{ fontSize: 12, color: FAINT, margin: 0 }}>All clear.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {attention.map((a) => (
                  <div key={a.label} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                    <span style={{ fontSize: 12, color: MUTED }}>{a.label}</span>
                    <span style={{ ...MONO, fontSize: 13, color: ALERT }}>{a.n}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
            <div>
              <div style={{ ...LABEL, color: FAINT }}>Role: {role}</div>
              {email && (
                <div style={{ ...MONO, fontSize: 11, color: FAINT, marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={email}>
                  {email}
                </div>
              )}
            </div>
            <ThemeToggle theme={theme} onToggle={toggleTheme} testId="admin-theme-toggle" />
            <button
              onClick={signOut}
              style={{ height: 34, borderRadius: 6, border: `1px solid ${LINE}`, background: "transparent", color: MUTED, fontSize: 12.5, cursor: "pointer" }}
              data-testid="admin-sign-out"
            >
              Sign out
            </button>
          </div>
        </aside>
        )}
        <main style={{ flex: 1, minWidth: 0, width: "100%", padding: isMobile ? "16px" : "20px 28px", overflowX: "auto" }}>
          <StepUpProvider>{children}</StepUpProvider>
        </main>
      </div>
    </div>
  );
}

/** Shown whenever the current view contains report-scoped personal data — the
 *  access is logged, and this says so plainly. Not decorative. */
export function ScopedDataBanner({ note }: { note: string }) {
  return (
    <div
      style={{
        border: `1px solid ${ALERT}55`,
        background: `${ALERT}14`,
        borderRadius: 8,
        padding: "8px 12px",
        fontSize: 12.5,
        color: TEXT,
        marginBottom: 14,
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}
      data-testid="scoped-data-banner"
    >
      <span style={{ ...LABEL, color: ALERT, flexShrink: 0 }}>Logged access</span>
      <span style={{ color: MUTED }}>{note}</span>
    </div>
  );
}

export function PageHeader({ title, sub }: { title: string; sub?: string }) {
  return (
    <div style={{ marginBottom: 20 }}>
      <h1 style={{ ...SERIF, fontSize: 26, color: TEXT, margin: 0 }}>{title}</h1>
      {sub && <p style={{ color: MUTED, fontSize: 13, marginTop: 4 }}>{sub}</p>}
    </div>
  );
}

/** A tiny axis-less trace — decoration, not a chart. Renders nothing (not a
 *  flat line) when there isn't enough real history to draw, per the "never a
 *  fake curve" rule that applies to every chart in this console. */
function Sparkline({ values, alert }: { values: number[]; alert?: boolean }) {
  if (values.length < 2 || values.every((v) => v === values[0])) return null;
  const w = 100;
  const h = 26;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const points = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - ((v - min) / range) * h}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: "block", marginTop: 6, overflow: "visible" }} aria-hidden="true">
      <polyline points={points} fill="none" stroke={alert ? ALERT : MUTED} strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" opacity={0.85} />
    </svg>
  );
}

export function StatTile({
  label,
  value,
  alert,
  trend,
  sparkline,
  onClick,
  selected,
  testId,
}: {
  label: string;
  value: React.ReactNode;
  /** Makes the tile a button that opens "what's behind this number". */
  onClick?: () => void;
  selected?: boolean;
  testId?: string;
  /** Only for a genuinely bad reading — a count that should worry you. A
   *  card sitting at a healthy zero (open reports, failed payments) stays
   *  neutral, not colored, so color keeps meaning something. */
  alert?: boolean;
  /** e.g. "was 2 yesterday" — bare text, no leading separator. */
  trend?: string;
  sparkline?: number[];
}) {
  return (
    <div
      onClick={onClick}
      onKeyDown={onClick ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } } : undefined}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-pressed={onClick ? !!selected : undefined}
      data-testid={testId}
      style={{
        border: `1px solid ${selected ? TEXT : LINE}`,
        background: SURFACE,
        borderRadius: 10,
        padding: 14,
        minWidth: 0,
        cursor: onClick ? "pointer" : undefined,
      }}
    >
      <div style={LABEL}>{label}</div>
      <div style={{ ...SERIF, fontSize: 30, color: alert ? ALERT : TEXT, marginTop: 4 }}>{value}</div>
      {trend && (
        <div style={{ ...MONO, fontSize: 11, color: alert ? `${ALERT}CC` : FAINT, marginTop: 3 }}>{trend}</div>
      )}
      {sparkline && <Sparkline values={sparkline} alert={alert} />}
      {onClick && (
        <div style={{ ...MONO, fontSize: 10.5, color: selected ? TEXT : FAINT, marginTop: 8 }}>
          {selected ? "Hide details" : "See what's behind this ›"}
        </div>
      )}
    </div>
  );
}
