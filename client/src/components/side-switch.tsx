// Love | Friends: the way between Destira's two sides. In the header on every
// screen, so it's always clear which side this is and how to cross.
import { Hand, Heart } from "lucide-react";
import { useLocation } from "wouter";
import { SegmentedControl } from "@/components/ui-vf";
import { useNewSince } from "@/hooks/use-activity";
import { haptic } from "@/lib/haptics";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { SIDE_HOME, type Side } from "@shared/sides";

function useCrossing(side: Side) {
  const [, go] = useLocation();
  const { t } = useT();
  const { data: fresh } = useNewSince();
  return {
    label: t("disc.side"),
    go: (to: Side) => go(SIDE_HOME[to]),
    // A dot means someone's waiting for you over there.
    sides: [
      { value: "love" as Side, label: t("opt.mode.love"), dot: side === "friends" && !!fresh?.loveChats },
      { value: "friends" as Side, label: t("disc.friends"), dot: side === "love" && !!(fresh?.friendChats || fresh?.waves || fresh?.friends) },
    ],
  };
}

export function SideSwitch({ side, testIds = "tab", className }: { side: Side; testIds?: "tab" | "rail"; className?: string }) {
  const { label, go, sides } = useCrossing(side);
  return (
    <SegmentedControl
      fullWidth
      className={className}
      label={label}
      value={side}
      onChange={go}
      options={sides.map((s) => ({ ...s, testId: `${testIds}-${s.value === "love" ? "love" : "friends-side"}` }))}
    />
  );
}

/** The same switch for the narrow rail on tablets: icons, one above the other. */
export function SideSwitchIcons({ side }: { side: Side }) {
  const { label, go, sides } = useCrossing(side);
  return (
    <div role="radiogroup" aria-label={label} className="mx-auto flex flex-col rounded-full bg-[var(--vf-elevated)] p-1">
      {sides.map((s) => {
        const on = s.value === side;
        const Icon = s.value === "love" ? Heart : Hand;
        return (
          <button
            key={s.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={s.label}
            title={s.label}
            onClick={() => { if (!on) { haptic.tick(); go(s.value); } }}
            className={cn("relative w-10 h-10 rounded-full inline-flex items-center justify-center", on ? "bg-vf-surface vf-e1 border border-vf-line text-vf-text" : "text-vf-muted hover:text-vf-text")}
          >
            <Icon className="w-[18px] h-[18px]" />
            {s.dot && <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-vf-ember" role="img" aria-label="New since you last looked" />}
          </button>
        );
      })}
    </div>
  );
}
