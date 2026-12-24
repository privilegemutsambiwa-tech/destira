import { useEffect, useState } from "react";
import { Route, Switch, Router as WouterRouter, useLocation } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { QueryClient } from "@tanstack/react-query";
import { adminGet } from "./api";
import AdminLogin from "./AdminLogin";
import AdminAcceptInvite from "./AdminAcceptInvite";
import { AdminShell, INK, TEXT } from "./AdminShell";
import AdminOverview from "./AdminOverview";
import AdminReports from "./AdminReports";
import AdminReportDetail from "./AdminReportDetail";
import AdminEventsPending from "./AdminEventsPending";
import AdminVerification from "./AdminVerification";
import AdminRisk from "./AdminRisk";
import AdminOfficialEvents from "./AdminOfficialEvents";
import AdminMemberEmail from "./AdminMemberEmail";
import AdminFeedback from "./AdminFeedback";
import AdminErrors from "./AdminErrors";
import AdminMetrics from "./AdminMetrics";
import AdminGrowth from "./AdminGrowth";
import AdminFunnel from "./AdminFunnel";
import AdminRevenue from "./AdminRevenue";
import AdminCrown from "./AdminCrown";
import AdminMatchmaker from "./AdminMatchmaker";
import AdminCrownTable from "./AdminCrownTable";
import AdminFireside from "./AdminFireside";
import AdminDateOnMe from "./AdminDateOnMe";
import AdminTickets from "./AdminTickets";
import AdminMembers from "./AdminMembers";
import AdminOfficialStatus from "./AdminOfficialStatus";
import AdminEmailConfig from "./AdminEmailConfig";
import AdminTeam from "./AdminTeam";
import AdminAccount from "./AdminAccount";
import AdminPartners from "./AdminPartners";

// A dedicated QueryClient — deliberately not the member app's queryClient
// (client/src/lib/queryClient.ts). Admin data must never share a cache key
// space with member data.
const adminQueryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 15_000 } },
});

type Auth = { loading: boolean; role: string | null; email: string | null };

function useAdminWhoAmI(): Auth & { refresh: () => void } {
  const [state, setState] = useState<Auth>({ loading: true, role: null, email: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    adminGet("/api/admin/auth/whoami")
      .then((r) => !cancelled && setState({ loading: false, role: r.role, email: r.email ?? null }))
      .catch(() => !cancelled && setState({ loading: false, role: null, email: null }));
    return () => {
      cancelled = true;
    };
  }, [tick]);
  return { ...state, refresh: () => setTick((t) => t + 1) };
}

function AdminApp() {
  const { loading, role, email, refresh } = useAdminWhoAmI();
  const [location] = useLocation();

  if (loading) {
    return (
      <div style={{ minHeight: "100vh", background: INK, color: TEXT, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <span style={{ fontFamily: '"DM Mono", monospace', fontSize: 12, opacity: 0.6 }}>loading…</span>
      </div>
    );
  }

  if (!role) {
    // accept-invite is reachable without a session — it's how one starts.
    if (location.startsWith("/console/accept-invite")) {
      return <AdminAcceptInvite onSignedIn={refresh} />;
    }
    return <AdminLogin onSignedIn={refresh} />;
  }

  return (
    <AdminShell role={role} email={email}>
      <Switch>
        <Route path="/console" component={AdminOverview} />
        <Route path="/console/reports" component={AdminReports} />
        <Route path="/console/reports/:id">{(params) => <AdminReportDetail id={params.id} />}</Route>
        <Route path="/console/events" component={AdminEventsPending} />
        <Route path="/console/verification" component={AdminVerification} />
        <Route path="/console/risk" component={AdminRisk} />
        <Route path="/console/events/official" component={AdminOfficialEvents} />
        <Route path="/console/member-email" component={AdminMemberEmail} />
        <Route path="/console/feedback" component={AdminFeedback} />
        <Route path="/console/errors" component={AdminErrors} />
        <Route path="/console/metrics" component={AdminMetrics} />
        <Route path="/console/funnel" component={AdminFunnel} />
        <Route path="/console/revenue" component={AdminRevenue} />
        <Route path="/console/crown" component={AdminCrown} />
        <Route path="/console/matchmaker" component={AdminMatchmaker} />
        <Route path="/console/crown-table" component={AdminCrownTable} />
        <Route path="/console/fireside" component={AdminFireside} />
        <Route path="/console/date-on-me" component={AdminDateOnMe} />
        <Route path="/console/tickets" component={AdminTickets} />
        <Route path="/console/members">{() => <AdminMembers />}</Route>
        <Route path="/console/members/:id">{(params) => <AdminMembers id={params.id} />}</Route>
        <Route path="/console/growth" component={AdminGrowth} />
        <Route path="/console/status" component={AdminOfficialStatus} />
        <Route path="/console/partners" component={AdminPartners} />
        <Route path="/console/email" component={AdminEmailConfig} />
        {(role === "owner" || role === "admin") && <Route path="/console/team" component={AdminTeam} />}
        {(role === "owner" || role === "admin") && <Route path="/console/account" component={AdminAccount} />}
        <Route>
          <p style={{ color: "var(--c-muted)" }}>Not found.</p>
        </Route>
      </Switch>
    </AdminShell>
  );
}

// Lazy-loaded from App.tsx — this whole subtree, and its API surface, never
// touches the member bundle's queryClient or router context.
export default function AdminConsoleRoot() {
  return (
    <QueryClientProvider client={adminQueryClient}>
      <WouterRouter>
        <AdminApp />
      </WouterRouter>
    </QueryClientProvider>
  );
}
