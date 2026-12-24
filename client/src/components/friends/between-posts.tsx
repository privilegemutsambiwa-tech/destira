// A break in a long feed: three people, each with the reason they're there.
import { Link } from "wouter";
import { VfAvatar } from "@/components/ui-vf";
import { usePeople } from "@/hooks/use-friends";
import { PersonName, WaveButton } from "./bits";

export function PeopleBetween() {
  const { data } = usePeople({ area: null, upFor: null });
  const seen = new Set<string>();
  const people = (data?.rows ?? []).flatMap((r) => r.people)
    .filter((p) => p.relation === "none" && p.reason && !seen.has(p.userId) && !!seen.add(p.userId)).slice(0, 3);
  if (!people.length) return null;
  return (
    <section className="py-5" aria-labelledby="between-people" data-testid="between-people">
      <div className="flex items-center justify-between gap-3">
        <h2 id="between-people" className="text-[15px] font-medium text-vf-text">People you'd get on with</h2>
        <Link href="/friends/people" className="min-h-[44px] -my-2 inline-flex items-center text-[14px] text-vf-muted hover:text-vf-text">See more</Link>
      </div>
      <ul className="mt-1">
        {people.map((p) => (
          <li key={p.userId} className="flex items-center gap-3 py-2.5">
            <Link href={`/friends/u/${p.userId}`} className="flex items-center gap-3 flex-1 min-w-0">
              <VfAvatar size={44} src={p.photoUrl} name={p.name} seed={p.userId} />
              <span className="min-w-0">
                <PersonName person={p} className="text-[15px] text-vf-text max-w-full" />
                <span className="block text-[13px] leading-[18px] text-vf-muted line-clamp-2">{p.reason}</span>
              </span>
            </Link>
            <WaveButton person={p} relation={p.relation} />
          </li>
        ))}
      </ul>
    </section>
  );
}
