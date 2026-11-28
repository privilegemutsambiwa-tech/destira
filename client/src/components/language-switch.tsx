// The language switch (Part N): English, chiShona, isiNdebele, each named in
// its own language. A plain select, so phones show their own picker.
import { Globe } from "lucide-react";
import { LANGUAGES, asLang } from "@shared/i18n";
import { setLang, useT } from "@/lib/i18n";

export function LanguageSwitch({ className = "", testId = "select-language" }: { className?: string; testId?: string }) {
  const { lang, t } = useT();
  return (
    <label className={`relative inline-flex items-center gap-1.5 text-[13px] text-vf-muted hover:text-vf-text transition-colors ${className}`}>
      <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span className="sr-only">{t("lang.label")}</span>
      <select
        value={lang}
        onChange={(e) => setLang(asLang(e.target.value))}
        className="appearance-none bg-transparent pr-1 min-h-[36px] cursor-pointer text-inherit focus:outline-none focus-visible:ring-2 focus-visible:ring-vf-ember/60 rounded"
        data-testid={testId}
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code} className="text-black">
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
}
