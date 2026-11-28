// Discover: what shows instead of a card. Today's likes are used up, or
// nobody is left who fits.

import { Loader2, RotateCcw } from "lucide-react";
import { EmptyState, VfButton } from "@/components/ui-vf";
import { resetLabel, type GateState } from "@/hooks/use-gate";
import { gateCopy } from "@shared/entitlements";
import { ExpandSearchOptions } from "./notes";
import type { FilterChip } from "./top-bar";
import { useT } from "@/lib/i18n";

export function LikesUsedUp({ likesGate, copy, onSeePlans }: {
  likesGate: GateState;
  copy: ReturnType<typeof gateCopy>;
  onSeePlans: () => void;
}) {
  const { t } = useT();
  const reset = resetLabel(likesGate.resetAt);
  const resetTime = likesGate.resetAt ? new Date(likesGate.resetAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }) : "";
  return (
      <div className="rounded-[24px] border border-vf-line bg-vf-surface" data-testid="discover-likes-exhausted">
        <EmptyState
          title={likesGate.limit != null ? t("empty.likesN", { n: likesGate.limit }) : t("empty.likes")}
          body={
            <>
              <span className="block">{likesGate.line || copy.line}</span>
              <span className="block mt-2" data-testid="text-discover-paused">
                {t("empty.newPeople", { when: reset === "at midnight" || !reset ? t("empty.tomorrow") : t("empty.atTime", { time: resetTime }) })}
              </span>
            </>
          }
          action={
            <VfButton
              variant="premium"
              onClick={onSeePlans}
              data-testid="button-discover-likes-upgrade"
            >
              {likesGate.requiredTierName || copy.requiredTierName ? t("empty.seeTier", { tier: (likesGate.requiredTierName || copy.requiredTierName)! }) : t("empty.seePlans")}
            </VfButton>
          }
        />
      </div>
  );
}

export function DeckEmpty({ filter, anyDecided, onSeeEveryone, userLat, userLng, onRewind, rewinding }: {
  filter: FilterChip;
  anyDecided: boolean;
  onSeeEveryone: () => void;
  userLat: number | null;
  userLng: number | null;
  onRewind: () => void;
  rewinding: boolean;
}) {
  const { t } = useT();
  return (
      <div className="rounded-[24px] border border-vf-line bg-vf-surface" data-testid="discover-empty">
        <EmptyState
          title={filter === "nearby" ? t("empty.nearbyTitle") : anyDecided ? t("empty.allTitle") : t("empty.noneTitle")}
          body={
            filter === "nearby"
              ? t("empty.nearbyBody")
              : anyDecided
                ? t("empty.allBody")
                : t("empty.noneBody")
          }
          action={
            filter !== "all" ? (
              <VfButton variant="secondary" onClick={onSeeEveryone}>{t("empty.seeEveryone")}</VfButton>
            ) : undefined
          }
        />
        {filter === "all" && (
          <div className="px-6 pb-8 -mt-4">
            <ExpandSearchOptions userLat={userLat} userLng={userLng} />
          </div>
        )}
        <div className="px-6 pb-6 -mt-2 flex justify-center">
          <button
            onClick={onRewind}
            disabled={rewinding}
            className="inline-flex items-center gap-1.5 text-[13px] text-vf-muted hover:text-vf-text min-h-[40px] disabled:opacity-50"
            data-testid="button-rewind-empty"
          >
            {rewinding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
            {t("dock.rewind")}
          </button>
        </div>
      </div>
  );
}
