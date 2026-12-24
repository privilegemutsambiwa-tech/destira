// Asked once after signing in, however they signed up, and again when the
// terms change: 18+ and the terms, then the use of sensitive details. Two
// separate boxes, neither ticked for them, and the answer is recorded.
import { useState } from "react";
import { useLocation } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/hooks/use-auth";
import { CONSENT_KEY, rememberAgreed } from "@/lib/legal-consent";
import { useT } from "@/lib/i18n";
import { LEGAL_VERSION } from "@shared/legal";

function Box({ checked, onChange, testId, children }: { checked: boolean; onChange: (v: boolean) => void; testId: string; children: React.ReactNode }) {
  return (
    <label className={`flex gap-3.5 rounded-[14px] border p-4 cursor-pointer transition-colors ${checked ? "border-vf-ember bg-vf-ember/10" : "border-vf-line hover:border-vf-text/20"}`}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--vf-ember)]"
        data-testid={testId}
      />
      <span className="text-[14.5px] leading-[1.55] text-vf-text">{children}</span>
    </label>
  );
}

export function LegalConsent() {
  const { t } = useT();
  const { user, logout } = useAuth();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const [terms, setTerms] = useState(false);
  const [sensitive, setSensitive] = useState(false);

  const agree = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/legal/consent", { version: LEGAL_VERSION, terms, sensitive })).json(),
    onSuccess: (state) => {
      if (user?.id) rememberAgreed(user.id);
      queryClient.setQueryData(CONSENT_KEY, state);
    },
  });

  // Someone who won't agree must still be able to leave for good.
  const [leaving, setLeaving] = useState(false);
  const [typed, setTyped] = useState("");
  const remove = useMutation({
    mutationFn: () => apiRequest("DELETE", "/api/account", { confirmation: "DELETE" }),
    onSuccess: () => { window.location.href = "/"; },
  });

  const link = (path: string, label: string) => (
    <button type="button" onClick={(e) => { e.preventDefault(); setLocation(path); }} className="text-vf-ember underline underline-offset-2">{label}</button>
  );

  return (
    <div className="min-h-dvh bg-vf-ink text-vf-text flex items-center justify-center px-6 py-16" data-testid="screen-legal-consent">
      <div className="w-full max-w-[520px]">
        <h1 className="font-serif font-normal text-[30px] leading-[1.12]">{t("consent.title")}</h1>
        <p className="text-[14.5px] text-vf-muted mt-3 leading-[1.6]">{t("consent.intro")}</p>
        <div className="flex flex-col gap-3 mt-6">
          <Box checked={terms} onChange={setTerms} testId="checkbox-consent-terms">{t("consent.terms")}</Box>
          <Box checked={sensitive} onChange={setSensitive} testId="checkbox-consent-sensitive">{t("consent.sensitive")}</Box>
        </div>
        <p className="text-[13.5px] text-vf-muted mt-4 flex flex-wrap gap-x-4 gap-y-2">
          {link("/terms", t("consent.readTerms"))}
          {link("/privacy", t("consent.readPrivacy"))}
          {link("/rules", t("consent.readRules"))}
        </p>
        <p className="text-[13px] text-vf-faint mt-4 leading-[1.55]">{t("consent.change")}</p>
        {agree.isError && <p className="text-[13px] text-vf-ember mt-4" role="alert">{t("consent.failed")}</p>}
        <button
          type="button"
          disabled={!terms || !sensitive || agree.isPending}
          onClick={() => agree.mutate()}
          className="mt-6 w-full inline-flex items-center justify-center gap-2 h-12 px-7 rounded-full bg-vf-ember text-vf-ink font-bold text-[15px] btn-press disabled:opacity-40"
          data-testid="button-consent-agree"
        >
          {agree.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
          {t("consent.agree")}
        </button>
        <div className="mt-4 flex justify-center gap-6 text-[13px] text-vf-muted">
          <button type="button" onClick={() => logout()} className="min-h-[44px] hover:text-vf-text" data-testid="button-consent-signout">{t("consent.signOut")}</button>
          <button type="button" onClick={() => setLeaving((v) => !v)} aria-expanded={leaving} className="min-h-[44px] hover:text-vf-text" data-testid="button-consent-delete">{t("consent.delete")}</button>
        </div>
        {leaving && (
          <div className="mt-3 rounded-[14px] border border-vf-line p-4">
            <label htmlFor="consent-delete" className="text-[13.5px] leading-[1.5] text-vf-text">{t("consent.deleteAsk")}</label>
            <input
              id="consent-delete"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="DELETE"
              autoComplete="off"
              className="mt-3 w-full h-12 rounded-[12px] border border-vf-line bg-vf-text/5 px-3.5 text-[15px] text-vf-text outline-none"
              data-testid="input-consent-delete"
            />
            {remove.isError && <p className="text-[13px] text-vf-ember mt-3" role="alert">{t("consent.failed")}</p>}
            <button
              type="button"
              disabled={typed !== "DELETE" || remove.isPending}
              onClick={() => remove.mutate()}
              className="mt-3 w-full h-11 rounded-full border border-vf-line text-[14px] text-vf-text disabled:opacity-40"
              data-testid="button-consent-delete-confirm"
            >
              {t("consent.delete")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
