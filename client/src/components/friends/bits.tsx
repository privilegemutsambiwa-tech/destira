// Small pieces the Friends screens share.
import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { BadgeCheck, ChevronRight, type LucideIcon } from "lucide-react";
import { SegmentedControl, VfButton } from "@/components/ui-vf";
import { useNewSince } from "@/hooks/use-activity";
import { useWave } from "@/hooks/use-friends";
import { useT } from "@/lib/i18n";
import type { FriendPerson, Relation } from "@shared/friends-feed";

/** Love | Friends, at the top of Discover and of Friends. The way between Destira's two sides. */
export function SideSwitch({ side }: { side: "love" | "friends" }) {
  const [, go] = useLocation();
  const { t } = useT();
  const { data: fresh } = useNewSince();
  return (
    <SegmentedControl
      fullWidth
      className="max-w-[320px] mx-auto"
      label={t("disc.side")}
      value={side}
      onChange={(v) => go(v === "friends" ? "/friends" : "/discover")}
      options={[
        { value: "love", label: t("opt.mode.love"), testId: "tab-love" },
        { value: "friends", label: t("disc.friends"), testId: "tab-friends-side", dot: side === "love" && !!fresh?.friends },
      ]}
    />
  );
}

export function PersonName({ person, className = "" }: { person: FriendPerson; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 min-w-0 ${className}`}>
      <span className="truncate">{person.name}</span>
      {person.isVerified && <BadgeCheck className="w-4 h-4 shrink-0 text-vf-muted" aria-label="Verified" />}
    </span>
  );
}

/** The one button between two people here: it always says where they stand. */
export function WaveButton({ person, relation, size = "sm", primary = false }: { person: Pick<FriendPerson, "userId" | "name">; relation: Relation; size?: "sm" | "md"; primary?: boolean }) {
  const wave = useWave();
  if (relation === "self" || relation === "friends") return null;
  const waved = relation === "waved";
  return (
    <VfButton
      size={size}
      variant={primary && !waved ? "primary" : "secondary"}
      disabled={waved}
      loading={wave.isPending}
      onClick={() => wave.mutate(person)}
      aria-label={waved ? `You waved at ${person.name}` : relation === "waved_at_you" ? `Wave back at ${person.name}` : `Wave at ${person.name}`}
      data-testid={`button-wave-${person.userId}`}
    >
      {waved ? "Waved" : relation === "waved_at_you" ? "Wave back" : "Wave"}
    </VfButton>
  );
}

/** One line in a plain list of places to go. */
export function GoRow({ href, icon: Icon, title, note, testId }: { href: string; icon: LucideIcon; title: string; note: ReactNode; testId: string }) {
  return (
    <Link href={href} className="flex items-center gap-4 py-4 group" data-testid={testId}>
      <Icon className="w-5 h-5 text-vf-muted shrink-0" aria-hidden="true" />
      <span className="flex-1 min-w-0">
        <span className="block text-[15px] font-medium text-vf-text">{title}</span>
        <span className="block vf-small text-vf-muted">{note}</span>
      </span>
      <ChevronRight className="w-4 h-4 text-vf-faint group-hover:text-vf-text shrink-0" aria-hidden="true" />
    </Link>
  );
}

export function ago(iso: string): string {
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  if (min < 24 * 60) return `${Math.floor(min / 60)}h`;
  if (min < 7 * 24 * 60) return `${Math.floor(min / 1440)}d`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
