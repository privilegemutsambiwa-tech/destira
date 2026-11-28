// The app's language (Part N, shared/i18n). Kept on this device (so the
// welcome page and sign-up use it before there's an account) and, once
// signed in, on the account (server/member-language.ts), so pushes use it
// and a new phone picks it up. English unless they choose otherwise.
import { useSyncExternalStore } from "react";
import { asLang, translate, type Lang, type TKey, type TVars } from "@shared/i18n";

const KEY = "vf_lang";

function stored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

let current: Lang = asLang(stored());
const listeners = new Set<() => void>();

function apply(lang: Lang) {
  current = lang;
  try {
    document.documentElement.lang = lang;
  } catch {
    /* no document */
  }
  listeners.forEach((f) => f());
}
apply(current);

export function getLang(): Lang {
  return current;
}

async function save(lang: Lang) {
  try {
    await fetch("/api/me/language", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ lang }),
    });
  } catch {
    /* offline or signed out: the device keeps it, and the next sign-in sends it */
  }
}

export function setLang(lang: Lang) {
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    /* private mode: this visit only */
  }
  apply(lang);
  void save(lang);
}

/** On sign-in: a choice made on this device goes to the account; with none,
 *  the account's choice (from another phone) comes here. */
export async function syncLanguage(): Promise<void> {
  if (stored()) return save(current);
  try {
    const res = await fetch("/api/me/language", { credentials: "include" });
    if (!res.ok) return;
    const body = await res.json();
    if (body?.lang) {
      try {
        localStorage.setItem(KEY, asLang(body.lang));
      } catch {
        /* fine */
      }
      apply(asLang(body.lang));
    }
  } catch {
    /* offline: stays as it is */
  }
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};

/** The current language, and t() for its words. Re-renders on a switch. */
export function useT() {
  const lang = useSyncExternalStore(subscribe, getLang, getLang);
  return { lang, t: (key: TKey, vars?: TVars) => translate(lang, key, vars) };
}
