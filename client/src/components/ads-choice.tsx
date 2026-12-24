// The small question on the public home page about advert measurement. Both
// answers are equally easy, and nothing is sent until it's yes.
import { useState } from "react";
import { adsAnswer, saveAdsAnswer } from "@/lib/ads-consent";
import { captureAdClick } from "@/lib/attribution";
import { pixelAvailable, trackPageView } from "@/lib/pixel";
import { useT } from "@/lib/i18n";

export function AdsChoice() {
  const { t } = useT();
  const [open, setOpen] = useState(() => pixelAvailable() && adsAnswer() === null);
  if (!open) return null;

  const answer = (a: "yes" | "no") => {
    saveAdsAnswer(a);
    setOpen(false);
    if (a === "yes") {
      captureAdClick();
      trackPageView();
    }
  };
  const btn = "flex-1 h-11 px-4 rounded-full border border-vf-line text-[14px] text-vf-text btn-press hover:border-vf-text/30 transition-colors";
  return (
    <div
      role="region"
      aria-label={t("ads.label")}
      className="fixed z-50 inset-x-3 bottom-3 sm:left-auto sm:right-5 sm:bottom-5 sm:w-[360px] rounded-[18px] border border-vf-line bg-vf-surface p-4 shadow-xl"
      style={{ marginBottom: "env(safe-area-inset-bottom, 0px)" }}
      data-testid="ads-choice"
    >
      <p className="text-[14px] leading-[1.5] text-vf-text">
        {t("ads.ask")}{" "}
        <a href="/privacy#adverts-and-cookies" className="text-vf-muted underline underline-offset-2">{t("ads.more")}</a>
      </p>
      <div className="mt-3 flex gap-2.5">
        <button type="button" onClick={() => answer("no")} className={btn} data-testid="button-ads-no">{t("ads.no")}</button>
        <button type="button" onClick={() => answer("yes")} className={btn} data-testid="button-ads-yes">{t("ads.yes")}</button>
      </div>
    </div>
  );
}
