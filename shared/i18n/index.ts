// Language (Part N): English by default, with chiShona and isiNdebele.
// One dictionary per language, keyed the same; a key a language hasn't got
// yet shows in English, so a half-done language never shows blanks.
import { en, type TKey } from "./en";
import { sn } from "./sn";
import { nd } from "./nd";

export type { TKey } from "./en";
export type Lang = "en" | "sn" | "nd";
export const DEFAULT_LANG: Lang = "en";

/** In the language switch, each named in its own language. */
export const LANGUAGES: readonly { code: Lang; name: string }[] = [
  { code: "en", name: "English" },
  { code: "sn", name: "chiShona" },
  { code: "nd", name: "isiNdebele" },
];

const DICTS: Record<Lang, Partial<Record<TKey, string>>> = { en, sn, nd };

export function asLang(v: unknown): Lang {
  return v === "sn" || v === "nd" || v === "en" ? v : DEFAULT_LANG;
}

export type TVars = Record<string, string | number>;

export function translate(lang: Lang, key: TKey, vars?: TVars): string {
  const text = DICTS[lang]?.[key] ?? en[key] ?? key;
  return vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : text;
}

/** An option's label in this language, by its stored value
 *  (e.g. optionLabel("sn", "gender", "woman")), or its English label. */
export function optionLabel(lang: Lang, group: string, value: string, fallback: string, part: "" | ".note" = ""): string {
  const key = `opt.${group}.${value}${part}` as TKey;
  return DICTS[lang]?.[key] ?? (en as Record<string, string>)[key] ?? fallback;
}

/** Keys missing from a language: what's left for a translator. */
export function missingKeys(lang: Lang): TKey[] {
  return (Object.keys(en) as TKey[]).filter((k) => !DICTS[lang][k]);
}
