// Landing: questions people ask.

import type React from "react";
import { ChevronDown } from "lucide-react";
import type { TKey } from "@shared/i18n";

// ── 9 · FAQ ──────────────────────────────────────────────────────────

/** The questions, in the visitor's language. */
export function faqItems(t: (key: TKey) => string): { q: string; a: React.ReactNode }[] {
  const plain = ([1, 2, 3, 4, 5] as const).map((i) => ({ q: t(`faq.q${i}`), a: t(`faq.a${i}`) as React.ReactNode }));
  return [
    ...plain,
    {
      q: t("faq.q6"),
      a: (
        <>
          {t("faq.a6")}{" "}
          <a href="/privacy" className="text-vf-ember underline underline-offset-2">
            {t("faq.a6link")}
          </a>
          .
        </>
      ),
    },
  ];
}

export function FaqItem({ q, a }: { q: string; a: React.ReactNode }) {
  return (
    <details className="group border-b border-vf-line py-1 [&_summary::-webkit-details-marker]:hidden">
      <summary className="flex items-center justify-between gap-4 cursor-pointer list-none py-4 text-[16.5px] font-medium text-vf-text">
        {q}
        <ChevronDown className="w-5 h-5 shrink-0 text-vf-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="pb-5 -mt-1 text-[15px] leading-[1.65] text-vf-muted max-w-[62ch]">{a}</div>
    </details>
  );
}
