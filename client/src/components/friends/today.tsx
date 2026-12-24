// What's on right now, and the photo theme some days have. Both are only
// there when there's something true to show.
import { CalendarDays, Clock, Dices, Flame, MessagesSquare, type LucideIcon } from "lucide-react";
import { Link } from "wouter";
import { VfButton } from "@/components/ui-vf";
import type { TodayTile, TodayView } from "@shared/friends-feed";
import { harareDay } from "@shared/friend-questions";

const ICON: Record<TodayTile["kind"], LucideIcon> = { fireside: Flame, free: Clock, plan: CalendarDays, event: CalendarDays, room: MessagesSquare, game: Dices };
const SCROLL = "-mx-4 px-4 flex gap-2.5 overflow-x-auto snap-x scroll-px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

function when(iso: string): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Harare" });
  const day = harareDay(at);
  if (day === harareDay()) return `Today, ${time}`;
  if (day === harareDay(new Date(Date.now() + 86_400_000))) return `Tomorrow, ${time}`;
  return `${at.toLocaleDateString("en-GB", { weekday: "long", timeZone: "Africa/Harare" })}, ${time}`;
}
const note = (t: TodayTile) => t.note ?? (t.startsAt ? when(t.startsAt) : t.kind === "game" ? `${t.people} playing now` : `${t.people} people talking`);

export function TodayStrip({ tiles }: { tiles: TodayTile[] }) {
  if (!tiles.length) return null;
  return (
    <nav aria-label="On now" className="mb-6" data-testid="today-strip">
      <ul className={SCROLL}>
        {tiles.map((t) => {
          const Icon = ICON[t.kind];
          return (
            <li key={t.key} className={`snap-start shrink-0 ${tiles.length === 1 ? "w-full" : "w-[72%] max-w-[260px]"}`}>
              <Link href={t.href} className="vf-press flex items-center gap-3 min-h-[60px] rounded-[16px] border border-vf-line px-3.5 py-2.5" data-testid={`today-${t.kind}`}>
                <Icon className="w-5 h-5 text-vf-muted shrink-0" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block truncate text-[15px] font-medium text-vf-text">{t.title}</span>
                  <span className="block truncate text-[13px] text-vf-muted">{note(t)}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function ThemeToday({ theme, onAdd }: { theme: NonNullable<TodayView["theme"]>; onAdd: () => void }) {
  return (
    <section className="mt-6" aria-labelledby="photo-theme" data-testid="photo-theme">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 id="photo-theme" className="text-[13.5px] font-normal text-vf-muted">{theme.title}</h2>
          <p className="text-[17px] leading-[24px] font-medium text-vf-text text-balance">{theme.ask}</p>
        </div>
        {!theme.posted && <VfButton size="sm" variant="secondary" onClick={onAdd} data-testid="button-theme-add">Add yours</VfButton>}
      </div>
      {theme.photos.length > 0 && (
        <ul className={`mt-3 ${SCROLL}`}>
          {theme.photos.map((p) => (
            <li key={p.postId} className="snap-start shrink-0 w-[112px]">
              <Link href={`/friends/post/${p.postId}`} className="block" data-testid={`theme-photo-${p.postId}`}>
                <img src={p.thumb} alt={`${p.name}'s photo`} loading="lazy" decoding="async" className="w-full aspect-[4/5] object-cover rounded-[14px] bg-[var(--vf-elevated)]" />
                <span className="mt-1.5 block truncate text-[13px] text-vf-muted">{p.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
