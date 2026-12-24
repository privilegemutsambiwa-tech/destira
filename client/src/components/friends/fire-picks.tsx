// After Fireside: who would you like to stay in touch with? Private, both ways.
import { useState } from "react";
import { Check, MoreHorizontal } from "lucide-react";
import { Link, useLocation } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PersonName } from "@/components/friends/bits";
import { MoreSheet } from "@/components/friends/more-sheet";
import { IconButton, VfAvatar, VfButton, VfSkeleton } from "@/components/ui-vf";
import { useFire, useFireAct } from "@/hooks/use-fireside";
import { friendsApi } from "@/hooks/use-friends";
import { useToast } from "@/hooks/use-toast";
import type { FireView } from "@shared/fireside";

const PILL = "vf-press min-h-[44px] px-4 inline-flex items-center gap-1.5 rounded-full border text-[14.5px] font-medium shrink-0";

/** Everyone who came has become a friend: one tap makes it a circle. */
function MakeCircle({ id }: { id: number }) {
  const [, go] = useLocation();
  const qc = useQueryClient();
  const { toast } = useToast();
  const make = useMutation({
    mutationFn: () => friendsApi<{ id: number }>("POST", "/api/circles", { fromFiresideId: id }),
    onSuccess: (c) => { qc.invalidateQueries({ queryKey: ["/api/circles"] }); go(`/circles/${c.id}`); },
    onError: (e: any) => toast({ title: e.message }),
  });
  return (
    <div className="mt-6" data-testid="fire-circle">
      <p className="text-[17px] font-medium text-vf-text">You all get on</p>
      <p className="mt-0.5 vf-small text-vf-muted">Keep the group going in a circle of your own.</p>
      <VfButton className="mt-3" fullWidth loading={make.isPending} onClick={() => make.mutate()} data-testid="button-fire-circle">Make a circle</VfButton>
    </div>
  );
}

export function FirePicks({ id, me }: { id: number; me: string }) {
  const { data: fire, error } = useFire(id, () => false);
  const act = useFireAct(id, me);
  const [more, setMore] = useState<{ open: boolean; person: FireView["people"][number] | null }>({ open: false, person: null });
  const [reading, setReading] = useState(false);
  if (error && !fire) return <p className="vf-body text-vf-muted">{(error as Error).message}</p>;
  if (!fire) return <div className="space-y-3"><VfSkeleton className="h-8 w-3/4 rounded-[10px]" />{[0, 1, 2].map((i) => <VfSkeleton key={i} className="h-[64px] rounded-[16px]" />)}</div>;

  const came = fire.people.filter((p) => p.came);
  const friendOf = (u: string) => fire.friends.find((f) => f.userId === u);
  if (!came.length) {
    return (
      <div data-testid="fire-nobody">
        <h1 className="vf-h1 text-vf-text text-balance">Nobody else came tonight</h1>
        <p className="vf-body text-vf-muted mt-2">Sorry about that. Your seat tomorrow is one tap away.</p>
      </div>
    );
  }
  return (
    <div data-testid="fire-picks">
      <h1 className="vf-h1 text-vf-text text-balance">Who would you stay in touch with?</h1>
      <p className="vf-small text-vf-muted mt-2">Only you see this. If they pick you too, your chat opens.</p>
      <ul className="mt-4 border-y border-vf-line divide-y divide-vf-line">
        {came.map((p) => {
          const friend = friendOf(p.userId);
          const on = fire.picks.includes(p.userId);
          return (
            <li key={p.userId} className="flex items-center gap-3 py-3" data-testid={`fire-pick-${p.userId}`}>
              <VfAvatar size={48} src={p.photoUrl} name={p.name} seed={p.userId} />
              <span className="flex-1 min-w-0">
                <PersonName person={p} className="max-w-full text-[16px] font-medium text-vf-text" />
                <span className="block truncate text-[13.5px] text-vf-muted">{friend ? "You're friends" : p.area}</span>
              </span>
              {friend ? (
                <Link href={`/chat/${friend.matchId}`} className={`${PILL} border-vf-line text-vf-text`} data-testid={`button-fire-chat-${p.userId}`}>Say hi</Link>
              ) : (
                <button type="button" aria-pressed={on} aria-label={`Stay in touch with ${p.name}`} onClick={() => act.mutate({ do: "pick", userId: p.userId, on: !on })} data-testid={`button-fire-pick-${p.userId}`}
                  className={`${PILL} ${on ? "border-vf-ember bg-vf-ember/[0.1] text-vf-text" : "border-vf-line text-vf-text"}`}>
                  {on && <Check className="w-4 h-4 text-vf-ember" aria-hidden="true" />}{on ? "Picked" : "Pick"}
                </button>
              )}
              <IconButton label={`More about ${p.name}`} onClick={() => setMore({ open: true, person: p })} className="-ml-2 -mr-2.5" data-testid={`button-fire-more-${p.userId}`}><MoreHorizontal className="w-5 h-5" /></IconButton>
            </li>
          );
        })}
      </ul>
      {fire.canCircle && <MakeCircle id={id} />}
      <button type="button" aria-expanded={reading} onClick={() => setReading(!reading)} className="mt-3 min-h-[44px] text-[14.5px] text-vf-muted hover:text-vf-text" data-testid="button-fire-read">{reading ? "Hide the chat" : "Read the chat again"}</button>
      {reading && (
        <ol className="mt-1 space-y-2.5" data-testid="fire-words">
          {fire.lines.map((l) => (
            <li key={l.id} className={`text-[15px] leading-[21px] whitespace-pre-wrap break-words ${l.from ? "text-vf-text" : "text-vf-muted"}`}>
              {l.from && <span className="font-medium">{l.from === me ? "You" : fire.people.find((p) => p.userId === l.from)?.name ?? "Someone"}: </span>}{l.body}
            </li>
          ))}
        </ol>
      )}
      <p className="mt-2 text-[13.5px] text-vf-faint">This closes 24 hours after your chat ended.</p>
      {more.person && <MoreSheet open={more.open} onOpenChange={(open) => setMore((m) => ({ ...m, open }))} subject={{ type: "fireside", id, isMine: false, person: more.person }} />}
    </div>
  );
}
