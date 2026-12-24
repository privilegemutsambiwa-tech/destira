// Small pieces the Friends screens share.
import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { BadgeCheck, ChevronRight, type LucideIcon } from "lucide-react";
import { VfButton } from "@/components/ui-vf";
import type { FriendPerson, Relation, WaveTopic } from "@shared/friends-feed";
import { WaveSheet } from "./wave-sheet";

export function PersonName({ person, className = "" }: { person: FriendPerson; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 min-w-0 ${className}`}>
      <span className="truncate">{person.name}</span>
      {person.isVerified && <BadgeCheck className="w-4 h-4 shrink-0 text-vf-muted" aria-label="Verified" />}
    </span>
  );
}

/** The one button between two people here: it always says where they stand. It opens the wave sheet. */
export function WaveButton({ person, relation, about, size = "sm", primary = false, fullWidth = false }: {
  person: Pick<FriendPerson, "userId" | "name">; relation: Relation; /** What the wave is about, when it's clear from where it was tapped. */ about?: WaveTopic;
  size?: "sm" | "md"; primary?: boolean; fullWidth?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (relation === "self" || (relation === "friends" && !open)) return null;
  const waved = relation === "waved";
  return (
    <>
      <VfButton
        size={size}
        fullWidth={fullWidth}
        variant={primary && !waved ? "primary" : "secondary"}
        disabled={waved}
        onClick={() => setOpen(true)}
        aria-label={waved ? `You waved at ${person.name}` : relation === "waved_at_you" ? `Wave back at ${person.name}` : `Wave at ${person.name}`}
        data-testid={`button-wave-${person.userId}`}
      >
        {waved ? "Waved" : relation === "waved_at_you" ? "Wave back" : "Wave"}
      </VfButton>
      <WaveSheet open={open} onOpenChange={setOpen} person={person} about={about} />
    </>
  );
}

/** A pill you can turn on and off. */
export function Chip({ on, onClick, children, testId }: { on: boolean; onClick: () => void; children: ReactNode; testId?: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} data-testid={testId}
      className={`vf-press min-h-[44px] px-4 rounded-full border text-[14.5px] whitespace-nowrap ${on ? "border-vf-ember text-vf-text font-medium bg-vf-ember/[0.1]" : "border-vf-line text-vf-muted hover:text-vf-text"}`}>
      {children}
    </button>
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
