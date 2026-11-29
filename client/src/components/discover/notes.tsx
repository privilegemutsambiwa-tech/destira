// Discover: the notes under the deck, and the ways to widen a search that ran dry.

import { useDiscoverExpandOptions, useProfileCompletion } from "@/hooks/use-interactions";
import { useTwinReadiness } from "@/hooks/use-onboarding";
import { ScreenNotes, NOTE_PRIORITY, type NoteSpec } from "@/components/ui-vf";
import { apiRequest } from "@/lib/queryClient";
import { useLocation } from "wouter";
import { useToast } from "@/hooks/use-toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useT } from "@/lib/i18n";
import { useProfile, useUpdateProfile } from "@/hooks/use-profiles";

/** Discover's notes (docs/destira-upgrade-prompt.md §5.4): one at a time,
 *  below the deck, never above a person. Same server-side dismissals and the
 *  same conditions the three separate strips used to have. */
export function DiscoverNotes() {
  const [, navigate] = useLocation();
  const { t } = useT();
  const { data: r } = useTwinReadiness();
  const { data: completion } = useProfileCompletion();
  const nextTask = completion?.tasks.find((t: { completed: boolean }) => !t.completed);
  const { toast } = useToast();
  const { data: me } = useProfile();
  const updateProfile = useUpdateProfile();
  // Joined before Friends existed: nothing saved, so they're Love only and
  // never saw the choice. Anyone who picked Love in Essentials isn't asked.
  const neverChose = !!me && !(me as any).lookingFor;
  const notes: NoteSpec[] = [
    {
      kind: "twin_disclosure_intro",
      priority: NOTE_PRIORITY.safety,
      tone: "twin",
      eyebrow: t("notes.twin"),
      body: t("notes.disclosure"),
      action: { label: t("notes.setBoundaries"), onClick: () => navigate("/twin-disclosure"), testId: "link-disclosure-intro" },
      testId: "strip-disclosure-intro",
    },
    {
      kind: "friends_invite",
      // Asked once, then never again, so it may go before the twin note
      // (which comes back by itself a week after it's closed).
      priority: NOTE_PRIORITY.safety + 1,
      when: neverChose,
      eyebrow: t("notes.friendsEyebrow"),
      body: t("notes.friendsBody"),
      action: {
        label: t("notes.friendsOn"),
        onClick: () =>
          updateProfile.mutate(
            { userId: me!.userId, data: { lookingFor: "both" } as any },
            {
              onSuccess: () => toast({ title: t("notes.friendsDone") }),
              onError: () => toast({ title: t("common.somethingWrong"), variant: "destructive" }),
            },
          ),
        testId: "button-friends-invite",
      },
      testId: "note-friends-invite",
    },
    {
      kind: "discover_readiness_strip",
      priority: NOTE_PRIORITY.setup,
      when: !!r && !r.discoverStripDismissed && r.pct < 50,
      tone: "twin",
      eyebrow: t("notes.twin"),
      body: r ? (r.answeredCount === 1 ? t("notes.ready1") : t("notes.readyN", { n: r.answeredCount })) : null,
      action: { label: t("notes.answerMore"), onClick: () => navigate("/onboarding"), testId: "link-readiness-strip" },
      testId: "strip-readiness",
    },
    {
      kind: "profile_completion_nudge",
      priority: NOTE_PRIORITY.tip,
      when: !!completion && completion.score < 80,
      eyebrow: t("notes.profile", { n: completion?.score ?? 0 }),
      body: (
        <>
          {t("notes.profileBody")}
          {nextTask ? <>: {nextTask.benefit.toLowerCase()}.</> : "."}
        </>
      ),
      action: { label: t("notes.finishProfile"), onClick: () => navigate("/profile"), testId: "link-profile-completion" },
      testId: "strip-profile-completion",
    },
  ];
  return <ScreenNotes notes={notes} />;
}

// Shown once someone's evaluated everyone their current distance/age
// preferences allow — offers to widen either, with a real count of how many
// more people that would actually surface, so it's never a blind "try
// widening" guess. Applies through the same POST /api/settings/discovery
// Settings already uses, so this is just another entry point into the one
// real preference-update path, not a parallel one.
export function ExpandSearchOptions({ userLat, userLng }: { userLat: number | null; userLng: number | null }) {
  const { data, isLoading } = useDiscoverExpandOptions(true, userLat, userLng);
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useT();
  const apply = useMutation({
    mutationFn: (body: Record<string, number>) => apiRequest("POST", "/api/settings/discovery", body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/profiles/me"] });
      qc.invalidateQueries({ queryKey: ["/api/profiles/discover"] });
      qc.invalidateQueries({ queryKey: ["/api/profiles/discover/expand-options"] });
      toast({ title: t("expand.done") });
    },
    onError: () => toast({ title: t("expand.failed"), variant: "destructive" }),
  });

  if (isLoading || !data || (!data.distance && !data.age)) return null;

  return (
    <div className="mt-6 pt-6 border-t border-vf-line flex flex-col gap-3">
      <p className="text-[13px] text-vf-muted">{t("expand.none")}</p>
      <div className="flex flex-col gap-2">
        {data.distance?.options.map((o) => (
          <button
            key={`distance-${o.km}`}
            onClick={() => apply.mutate({ maxDistanceKm: o.km })}
            disabled={apply.isPending}
            className="h-11 rounded-full border border-vf-line text-[13.5px] text-vf-text hover:border-vf-text/25 transition-colors disabled:opacity-50"
            data-testid={`button-expand-distance-${o.km}`}
          >
            {t("expand.distance", { km: o.km })} <span className="text-vf-muted">(+{o.additionalCount})</span>
          </button>
        ))}
        {data.age?.options.map((o) => (
          <button
            key={`age-${o.min}-${o.max}`}
            onClick={() => apply.mutate({ ageMinPreference: o.min, ageMaxPreference: o.max })}
            disabled={apply.isPending}
            className="h-11 rounded-full border border-vf-line text-[13.5px] text-vf-text hover:border-vf-text/25 transition-colors disabled:opacity-50"
            data-testid={`button-expand-age-${o.min}-${o.max}`}
          >
            {t("expand.age", { min: o.min, max: o.max })} <span className="text-vf-muted">(+{o.additionalCount})</span>
          </button>
        ))}
      </div>
    </div>
  );
}
