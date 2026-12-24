// Where an emailed sign-in link lands (Part H3, server/signup-test.ts):
// /auth/email?token=… signs in (making the account if it's new) and goes
// home, which takes a new member on to Essentials.
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Loader2 } from "lucide-react";
import { AuthShell, AUTH_PRIMARY } from "@/components/auth-shell";
import { queryClient } from "@/lib/queryClient";
import { useT } from "@/lib/i18n";
import { consumePendingInvite, resolvePendingInviteRoute } from "@/lib/pending-invite";

export default function AuthEmailLink() {
  const [, setLocation] = useLocation();
  const { t } = useT();
  const [failed, setFailed] = useState(false);
  const once = useRef(false);

  useEffect(() => {
    if (once.current) return;
    once.current = true;
    const token = new URLSearchParams(window.location.search).get("token") ?? "";
    (async () => {
      try {
        const res = await fetch("/api/auth/email-link/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ token }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const user = await res.json();
        queryClient.setQueryData(["/api/auth/user"], user);
        const pendingInvite = consumePendingInvite();
        setLocation(pendingInvite ? resolvePendingInviteRoute(pendingInvite) : "/", { replace: true });
      } catch {
        setFailed(true);
      }
    })();
  }, [setLocation]);

  if (!failed) {
    return (
      <AuthShell title={t("link.signingIn")} titleTestId="text-email-link-title">
        <div className="flex justify-center py-6" data-testid="email-link-loading">
          <Loader2 className="w-6 h-6 animate-spin text-vf-muted" aria-label={t("link.signingIn")} />
        </div>
      </AuthShell>
    );
  }
  return (
    <AuthShell title={t("link.bad")} titleTestId="text-email-link-title">
      <button onClick={() => setLocation("/login")} className={AUTH_PRIMARY} data-testid="button-email-link-again">
        {t("link.again")}
      </button>
    </AuthShell>
  );
}
