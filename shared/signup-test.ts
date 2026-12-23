// Shorter sign-up (docs/destira-3-upgrade-prompt.md Part H3), as a test.
// "classic" is today's sign-up: email, password, then first name, date of
// birth and city before the account is finished. "short" creates the
// account after email and password (or an emailed sign-in link instead of a
// password), and asks first name, date of birth and city as the first step
// of Essentials. Nothing is skipped: nobody reaches Discover without them,
// and the 18+ check is the same. The console Funnel compares the two.

export const SIGNUP_EXPERIMENT = "signup_v1";

export const SIGNUP_ARMS = ["classic", "short"] as const;
export type SignupArm = (typeof SIGNUP_ARMS)[number];

export const SIGNUP_ARM_LABEL: Record<SignupArm, string> = {
  classic: "Today's sign-up (name, birthday, city before the account)",
  short: "Short sign-up (account first, the rest in Essentials)",
};

export function asSignupArm(v: unknown): SignupArm | null {
  return v === "classic" || v === "short" ? v : null;
}

export function pickSignupArm(random: () => number = Math.random): SignupArm {
  return random() < 0.5 ? "short" : "classic";
}

/** An emailed sign-in link works once, for this long. */
export const EMAIL_LINK_TTL_MS = 20 * 60 * 1000;

/** First name, date of birth and city: still needed before anything else.
 *  Older profiles may have an age and no date of birth; that counts. */
export function needsAboutYou(p: { displayName?: string | null; dateOfBirth?: string | null; age?: number | null; location?: string | null } | null | undefined): boolean {
  if (!p) return true;
  return !p.displayName?.trim() || (!p.dateOfBirth && !p.age) || !p.location?.trim();
}

/** The part nobody gets past: a first name and an 18+ date of birth (or an
 *  age from before dates of birth were asked). Members who joined with
 *  Google before this never gave one, so they're asked once too. City is
 *  asked alongside but, like before, isn't what blocks the app. */
export function needsAgeGate(p: { displayName?: string | null; dateOfBirth?: string | null; age?: number | null } | null | undefined): boolean {
  if (!p) return true;
  return !p.displayName?.trim() || (!p.dateOfBirth && !p.age);
}

/**
 * A quick seat from a shared event link (Events, Dec 2026): a name, an 18+
 * date of birth and gender open event pages before the rest of Essentials.
 * Everything else in the app still waits for it.
 */
export function mayOpenBeforeEssentials(
  p: { gender?: string | null } & Parameters<typeof needsAgeGate>[0] | null | undefined,
  path: string,
): boolean {
  return !!p?.gender && !needsAgeGate(p) && /^\/events\/\d+$/.test(path);
}
