// Plans: ways to be in the same place as other people this week.
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, CircleDot, Utensils } from "lucide-react";
import { VfAvatar, VfSkeleton } from "@/components/ui-vf";
import type { BoardMe } from "@shared/board";
import { GoRow } from "./bits";

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Harare" });

export function PlansTab() {
  const { data, isLoading } = useQuery<BoardMe>({ queryKey: ["/api/board"], staleTime: 30_000 });
  const plans = [...(data?.mine ?? []), ...(data?.asked ?? []), ...(data?.open ?? [])]
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, 4);
  return (
    <div>
      <section aria-labelledby="whos-in">
        <div className="flex items-center justify-between gap-3">
          <h2 id="whos-in" className="vf-h2 text-vf-text">Who's in?</h2>
          <Link href="/plans-board" className="min-h-[44px] inline-flex items-center text-[14px] font-medium text-vf-ember" data-testid="link-plans-board">
            {plans.length ? "See all or post" : "Post a plan"}
          </Link>
        </div>
        {isLoading ? <VfSkeleton className="h-[130px] rounded-[16px] mt-2" /> : plans.length ? (
          <ul className="mt-1 divide-y divide-vf-line">
            {plans.map((p) => (
              <li key={p.id}>
                <Link href="/plans-board" className="flex items-center gap-3.5 py-3.5" data-testid={`friends-plan-${p.id}`}>
                  <VfAvatar size={40} src={p.host.photoUrl} name={p.host.name} seed={p.host.userId} />
                  <span className="flex-1 min-w-0">
                    <span className="block text-[15px] font-medium text-vf-text truncate">{p.title}</span>
                    <span className="block vf-small text-vf-muted truncate">{when(p.startsAt)} · {p.place.name}</span>
                  </span>
                  <span className="text-[13px] text-vf-faint whitespace-nowrap">
                    {p.isMine ? "Yours" : p.myStatus === "approved" ? "Going" : p.myStatus === "pending" ? "Asked" : p.seats > p.taken ? `${p.seats - p.taken} ${p.seats - p.taken === 1 ? "seat" : "seats"}` : "Full"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="vf-body text-vf-muted mt-1">No plans up yet this week. Gym before work, coffee in Avondale, the match on Sunday: post one and see who's in.</p>
        )}
      </section>
      <div className="mt-6 border-t border-vf-line divide-y divide-vf-line">
        <GoRow href="/tables" icon={Utensils} title="The Sunday Table" note="Lunch with five new people near you" testId="link-sunday-table" />
        <GoRow href="/circles" icon={CircleDot} title="Your circles" note="Small groups of friends, with plans and a shared album" testId="link-circles" />
        <GoRow href="/events" icon={CalendarDays} title="Events" note="What's on, and who's going" testId="link-friends-events" />
      </div>
    </div>
  );
}
