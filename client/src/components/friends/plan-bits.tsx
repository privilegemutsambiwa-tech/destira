// What the timeline, a plan's page and a post's plan all share.
import { VfAvatar, VfButton } from "@/components/ui-vf";
import { useJoin } from "@/hooks/use-plans";
import type { FriendPerson } from "@shared/friends-feed";
import { dayName, harareDayOf, type PlanItem } from "@shared/plans";

export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Harare" });
const dated = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Africa/Harare" });

/** "Today, 15:00", "Saturday, 15:00"; with the date once a weekday alone could be wrong. */
export function planWhen(iso: string, withDate = false): string {
  const day = harareDayOf(iso);
  const far = Math.abs(new Date(iso).getTime() - Date.now()) > 6 * 86_400_000;
  return `${dayName(day)}${withDate || far || new Date(iso) < new Date() ? ` ${dated(iso)}` : ""}, ${clock(iso)}`;
}

export function Faces({ people, size = 24, max = 4 }: { people: FriendPerson[]; size?: number; max?: number }) {
  if (!people.length) return null;
  return (
    <span className="flex -space-x-1.5 shrink-0" aria-hidden="true">
      {people.slice(0, max).map((p) => (
        <span key={p.userId} className="rounded-full ring-2 ring-[hsl(var(--vf-ink))]"><VfAvatar size={size} src={p.photoUrl} name={p.name} seed={p.userId} /></span>
      ))}
    </span>
  );
}

const STATE = { mine: "Yours", going: "Going", asked: "Asked", invited: null } as const;

/** Always says where you stand. One tap when there's something to say yes to. */
export function JoinButton({ item, primary = false }: { item: Pick<PlanItem, "kind" | "id" | "title" | "join" | "state" | "left">; primary?: boolean }) {
  const join = useJoin();
  if (item.join) {
    return (
      <VfButton size="sm" variant={primary ? "primary" : "secondary"} loading={join.isPending} onClick={() => join.mutate(item)} aria-label={`I'm in for ${item.title}`} data-testid={`join-${item.kind}-${item.id}`}>
        I'm in
      </VfButton>
    );
  }
  const said = item.state && STATE[item.state];
  const text = said || (item.left === 0 ? "Full" : null);
  return text ? <span className={`shrink-0 text-[13.5px] ${said ? "font-medium text-vf-text" : "text-vf-faint"}`} data-testid={`state-${item.kind}-${item.id}`}>{text}</span> : null;
}
