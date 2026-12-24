// The visitor's answer to "may we tell Meta you came?" (shared/legal.ts).
// Nothing of Meta's loads, and none of its cookies are set, until it's yes.
// The server reads the same cookie at sign-up (server/meta-capi.ts).
import { ADS_COOKIE } from "@shared/legal";

const YEAR = 60 * 60 * 24 * 365;

export function adsAnswer(): "yes" | "no" | null {
  try {
    const hit = document.cookie.split("; ").find((c) => c.startsWith(`${ADS_COOKIE}=`));
    const v = hit?.slice(ADS_COOKIE.length + 1);
    return v === "yes" || v === "no" ? v : null;
  } catch {
    return null;
  }
}

export function saveAdsAnswer(answer: "yes" | "no"): void {
  try {
    document.cookie = `${ADS_COOKIE}=${answer}; path=/; max-age=${YEAR}; samesite=lax`;
    if (answer === "yes") return;
    // Taking it back: Meta's own cookies go too.
    const host = window.location.hostname.replace(/^www\./, "");
    for (const name of ["_fbp", "_fbc"]) {
      for (const domain of ["", `; domain=.${host}`]) document.cookie = `${name}=; path=/; max-age=0${domain}`;
    }
  } catch {
    /* cookies blocked: then there's nothing to remember or to send */
  }
}
