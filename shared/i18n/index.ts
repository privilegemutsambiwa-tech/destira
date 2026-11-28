// Language (Part N): English by default, with chiShona and isiNdebele.
// One dictionary per language, keyed the same; a key a language hasn't got
// yet shows in English, so a half-done language never shows blanks.
// Screens added later keep their own dictionaries in ./areas (each complete
// in all three languages) and are merged in here.
import { en as baseEn } from "./en";
import { sn as baseSn } from "./sn";
import { nd as baseNd } from "./nd";
import { landing } from "./areas/landing";
import { onboarding, ONB_SOURCE } from "./areas/onboarding";
import { app } from "./areas/app";

export const AREAS = { landing, onboarding, app } as const;

const en = { ...baseEn, ...landing.en, ...onboarding.en, ...app.en };
const sn: Partial<Record<TKey, string>> = Object.assign({}, baseSn, ...Object.values(AREAS).map((a) => a.sn));
const nd: Partial<Record<TKey, string>> = Object.assign({}, baseNd, ...Object.values(AREAS).map((a) => a.nd));

export type TKey = keyof typeof en;
/** Every English string, all areas included (for tests and translators). */
export const EN_ALL: Readonly<Record<TKey, string>> = en;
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

/** A twin question, shown in this language when it's still worded as
 *  seeded (answers stay stored in English). */
export function questionText(lang: Lang, orderIndex: number, text: string): string {
  return ONB_SOURCE[orderIndex]?.text === text ? translate(lang, `onb.q${orderIndex}` as TKey) : text;
}

/** One of a twin question's options, shown in this language; the value
 *  saved is always the English one passed in. */
export function questionOption(lang: Lang, orderIndex: number, option: string): string {
  const i = ONB_SOURCE[orderIndex]?.options.indexOf(option) ?? -1;
  return i >= 0 ? translate(lang, `onb.q${orderIndex}.o${i}` as TKey) : option;
}
