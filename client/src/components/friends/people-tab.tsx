// People: rows of faces to browse, each with the one reason they're there.
import { sized } from "@/lib/photo-url";
import { useState } from "react";
import { Link, useLocation } from "wouter";
import { MoreHorizontal, SlidersHorizontal, UserRound, X } from "lucide-react";
import { EmptyState, IconButton, VfAvatar, VfButton, VfSheet } from "@/components/ui-vf";
import { CardsSkeleton } from "@/components/ui-vf/skeletons";
import { usePass, usePeople, type PeopleFilter } from "@/hooks/use-friends";
import { avatarColor } from "@/lib/avatar-color";
import { UP_FOR, upForLabel, type PeopleRow, type PersonCard } from "@shared/friends-feed";
import { Chip, GoRow, PersonName, WaveButton } from "./bits";
import { MoreSheet } from "./more-sheet";
import { WaveWords } from "./wave-sheet";

const NONE: PeopleFilter = { area: null, upFor: null };

function Face({ p, className }: { p: PersonCard; className: string }) {
  return (
    <span className={`relative block overflow-hidden bg-[var(--vf-elevated)] ${className}`}>
      {p.photoUrl
        ? <img src={sized(p.photoUrl, 800)} alt="" loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover" />
        : <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center font-serif text-[72px] text-white/90" style={{ background: avatarColor(p.userId) }}>{p.name[0]}</span>}
    </span>
  );
}

function Person({ p, className }: { p: PersonCard; className: string }) {
  return (
    <li className={`flex flex-col ${className}`} data-testid={`person-${p.userId}`}>
      <Link href={`/friends/u/${p.userId}`} className="block flex-1">
        <Face p={p} className="aspect-[4/5] w-full rounded-[18px]" />
        <PersonName person={p} className="mt-2.5 text-[16px] font-medium text-vf-text max-w-full" />
        {p.area && <span className="block text-[13px] text-vf-faint truncate">{p.area}</span>}
        {p.reason && <span className="mt-1 block text-[13.5px] leading-[19px] text-vf-muted line-clamp-2">{p.reason}</span>}
      </Link>
      <div className="mt-2.5"><WaveButton person={p} relation={p.relation} fullWidth /></div>
    </li>
  );
}

/** A row of one: beside each other, not a lone card in an empty strip. */
function OnlyPerson({ p }: { p: PersonCard }) {
  return (
    <div className="flex items-center gap-4" data-testid={`person-${p.userId}`}>
      <Link href={`/friends/u/${p.userId}`} className="flex items-center gap-4 flex-1 min-w-0">
        <Face p={p} className="w-[104px] shrink-0 aspect-[4/5] rounded-[18px]" />
        <span className="min-w-0">
          <PersonName person={p} className="text-[16px] font-medium text-vf-text max-w-full" />
          {p.area && <span className="block text-[13px] text-vf-faint truncate">{p.area}</span>}
          {p.reason && <span className="mt-1 block text-[13.5px] leading-[19px] text-vf-muted line-clamp-2">{p.reason}</span>}
        </span>
      </Link>
      <WaveButton person={p} relation={p.relation} />
    </div>
  );
}

/** Someone waiting for an answer: their words lead. */
function Waved({ p, alone }: { p: PersonCard; alone: boolean }) {
  const pass = usePass();
  const [more, setMore] = useState(false);
  const wave = p.wave!;
  return (
    <li className={`snap-start shrink-0 rounded-[20px] border border-vf-line bg-vf-surface p-4 flex flex-col ${alone ? "w-full" : "w-[84%] max-w-[340px]"}`} data-testid={`waved-${p.userId}`}>
      <div className="flex items-center gap-3">
        <Link href={`/friends/u/${p.userId}`} className="flex items-center gap-3 flex-1 min-w-0">
          <VfAvatar size={56} src={p.photoUrl} name={p.name} seed={p.userId} />
          <span className="min-w-0">
            <PersonName person={p} className="text-[16px] font-medium text-vf-text max-w-full" />
            {p.area && <span className="block text-[13px] text-vf-faint truncate">{p.area}</span>}
          </span>
        </Link>
        <IconButton label={`More about ${p.name}`} onClick={() => setMore(true)} className="-mr-2" data-testid={`waved-more-${p.userId}`}><MoreHorizontal className="w-5 h-5" /></IconButton>
      </div>
      <div className="mt-3 flex-1"><WaveWords wave={wave} name={p.name} /></div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <VfButton variant="secondary" loading={pass.isPending} onClick={() => pass.mutate(p.userId)} data-testid={`button-pass-${p.userId}`}>Not now</VfButton>
        <WaveButton person={p} relation="waved_at_you" size="md" primary fullWidth />
      </div>
      <MoreSheet open={more} onOpenChange={setMore} subject={{ type: "friend_wave", id: wave.id, isMine: false, person: p }} />
    </li>
  );
}

const STRIP = "-mx-4 px-4 scroll-px-4 flex gap-3 overflow-x-auto scrollbar-hide snap-x";

function Row({ row }: { row: PeopleRow }) {
  const grid = row.key === "rest" || row.key === "results";
  return (
    <section className="mt-8 first:mt-0" aria-labelledby={`people-${row.key}`} data-testid={`people-row-${row.key}`}>
      <h2 id={`people-${row.key}`} className="text-[17px] font-medium text-vf-text mb-3">{row.title}</h2>
      {row.key === "waved" ? <ul className={STRIP}>{row.people.map((p) => <Waved key={p.userId} p={p} alone={row.people.length === 1} />)}</ul>
        : row.people.length === 1 ? <OnlyPerson p={row.people[0]} />
        : grid ? <ul className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-7">{row.people.map((p) => <Person key={p.userId} p={p} className="min-w-0" />)}</ul>
        : <ul className={STRIP}>{row.people.map((p) => <Person key={p.userId} p={p} className="snap-start shrink-0 w-[44%] max-w-[190px]" />)}</ul>}
    </section>
  );
}

function Filters({ open, onOpenChange, value, areas, onChange }: { open: boolean; onOpenChange: (o: boolean) => void; value: PeopleFilter; areas: string[]; onChange: (f: PeopleFilter) => void }) {
  return (
    <VfSheet open={open} onOpenChange={onOpenChange} title="Find people" data-testid="sheet-people-filters"
      footer={<VfButton fullWidth size="lg" onClick={() => onOpenChange(false)} data-testid="button-show-people">Show people</VfButton>}>
      {areas.length > 0 && (
        <>
          <h3 className="text-[14px] text-vf-muted mb-2.5">Area</h3>
          <div className="flex flex-wrap gap-2">
            {areas.map((a) => <Chip key={a} on={value.area === a} onClick={() => onChange({ ...value, area: value.area === a ? null : a })} testId={`filter-area-${a}`}>{a}</Chip>)}
          </div>
        </>
      )}
      <h3 className="text-[14px] text-vf-muted mt-6 mb-2.5">Up for</h3>
      <div className="flex flex-wrap gap-2">
        {UP_FOR.map((u) => <Chip key={u.value} on={value.upFor === u.value} onClick={() => onChange({ ...value, upFor: value.upFor === u.value ? null : u.value })} testId={`filter-up-for-${u.value}`}>{u.label}</Chip>)}
      </div>
    </VfSheet>
  );
}

export function PeopleTab() {
  const [, go] = useLocation();
  const [filter, setFilter] = useState<PeopleFilter>(NONE);
  const [open, setOpen] = useState(false);
  const { data, isLoading, isError, refetch } = usePeople(filter);
  const filtered = !!(filter.area || filter.upFor);
  const active: { label: string; clear: PeopleFilter }[] = [];
  if (filter.area) active.push({ label: filter.area, clear: { ...filter, area: null } });
  if (filter.upFor) active.push({ label: upForLabel(filter.upFor), clear: { ...filter, upFor: null } });

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-5">
        <h1 className="vf-h1 text-vf-text">People</h1>
        <IconButton label="Filter people" onClick={() => setOpen(true)} className={filtered ? "!text-vf-ember" : undefined} data-testid="button-people-filters"><SlidersHorizontal className="w-5 h-5" /></IconButton>
      </div>
      {active.length > 0 && (
        <div className="-mt-2 mb-6 flex flex-wrap gap-2">
          {active.map((a) => (
            <button key={a.label} type="button" onClick={() => setFilter(a.clear)} aria-label={`Remove ${a.label}`} className="min-h-[40px] pl-4 pr-3 rounded-full border border-vf-ember text-[14px] text-vf-text inline-flex items-center gap-1.5">
              {a.label}<X className="w-4 h-4 text-vf-muted" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
      {isLoading ? <CardsSkeleton /> : isError || !data ? (
        <EmptyState title="People didn't load" body="Check your connection and try again." action={<VfButton variant="secondary" onClick={() => refetch()}>Try again</VfButton>} />
      ) : (
        <>
          {!data.pageReady && !filtered && (
            <div className="-mt-3 mb-6 border-b border-vf-line">
              <GoRow href="/friends/u/me" icon={UserRound} title="Give people something to wave at" note="Add a line or an answer to your page" testId="link-finish-page" />
            </div>
          )}
          {data.rows.map((r) => <Row key={r.key} row={r} />)}
          {!data.rows.length && (
            <div data-testid="friends-empty">
              {filtered
                ? <EmptyState title="Nobody here yet" body="Try another area, or something else to do." action={<VfButton variant="secondary" onClick={() => setFilter(NONE)}>Show everyone</VfButton>} />
                : <EmptyState title="That's everyone for now" body="New people join often. Your friends are in Chats." action={<VfButton variant="secondary" onClick={() => go("/friends/chats")} data-testid="button-open-friend-chats">Open chats</VfButton>} />}
            </div>
          )}
        </>
      )}
      <Filters open={open} onOpenChange={setOpen} value={filter} areas={data?.areas ?? []} onChange={setFilter} />
    </div>
  );
}
