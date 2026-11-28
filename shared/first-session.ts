// First session "aha" (docs/destira-3-upgrade-prompt.md Part H4): right after
// Essentials, half of new members see 3 real people who fit before the twin
// questions; the other half keep today's order. The console Funnel compares
// the two. Only real, discoverable people are ever shown: with nobody to
// show, the member goes straight to the twin questions.

export const FIRST_SESSION_EXPERIMENT = "first_session_v1";

export const FIRST_SESSION_ARMS = ["people_first", "twin_first"] as const;
export type FirstSessionArm = (typeof FIRST_SESSION_ARMS)[number];

export const ARM_LABEL: Record<FirstSessionArm, string> = {
  people_first: "People first (3 people, then the twin)",
  twin_first: "Twin questions first (today's order)",
};

/** How many people the first screen shows. */
export const FIRST_PEOPLE_COUNT = 3;

export interface FirstSessionState {
  arm: FirstSessionArm | null;
  onboardingCompleted: boolean;
  hasLiked: boolean;
  /** When they left the people screen (liked, or chose the twin first). */
  doneAt: Date | string | null;
}

/** Where a member who has done Essentials goes next. */
export function firstSessionNext(s: FirstSessionState): "/first-people" | "/onboarding" | "/discover" {
  if (s.onboardingCompleted) return "/discover";
  if (s.arm === "people_first" && !s.hasLiked && !s.doneAt) return "/first-people";
  return "/onboarding";
}

/** A fair coin, so each arm gets about half. */
export function pickArm(random: () => number = Math.random): FirstSessionArm {
  return random() < 0.5 ? "people_first" : "twin_first";
}
