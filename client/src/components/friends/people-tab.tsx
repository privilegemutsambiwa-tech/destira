// People: one person at a time, wave or not now. Two waves make friends.
import { useState } from "react";
import { Link, useLocation } from "wouter";
import { HeartHandshake, MapPin, Quote } from "lucide-react";
import { EmptyState, VfAvatar, VfButton } from "@/components/ui-vf";
import { CardsSkeleton } from "@/components/ui-vf/skeletons";
import { useToast } from "@/hooks/use-toast";
import { friendsApi, useFriendsDeck, useWave } from "@/hooks/use-friends";
import type { FriendCard } from "@shared/friends";
import { GoRow, PersonName } from "./bits";

function Card({ c }: { c: FriendCard }) {
  const shared = new Set(c.shared.map((s) => s.toLowerCase()));
  const likes = [...c.interests].sort((a, b) => Number(shared.has(b.toLowerCase())) - Number(shared.has(a.toLowerCase())));
  return (
    <article className="rounded-[24px] border border-vf-line overflow-hidden bg-vf-surface" data-testid={`friend-card-${c.userId}`}>
      <Link href={`/friends/u/${c.userId}`} className="relative block aspect-[4/5] max-h-[42svh] w-full bg-[var(--vf-elevated)]" aria-label={`Open ${c.name}'s page`}>
        {c.photoUrl ? (
          <img src={c.photoUrl} alt="" className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center"><VfAvatar size={120} name={c.name} seed={c.userId} /></span>
        )}
        <span className="absolute inset-x-0 bottom-0 p-5 pt-20 bg-gradient-to-t from-black/75 to-transparent text-white">
          {c.wavedAtYou && <span className="block text-[14px] font-medium mb-1" data-testid="label-waved-at-you">Waved at you</span>}
          <PersonName person={c} className="vf-h1 max-w-full [&_svg]:!text-white" />
          {c.area && <span className="flex items-center gap-1 text-[14px] opacity-90 mt-1"><MapPin className="w-3.5 h-3.5" aria-hidden="true" /> {c.area}</span>}
        </span>
      </Link>
      {(c.bio || likes.length > 0) && (
        <div className="p-5">
          {c.bio && <p className="vf-body text-vf-text">{c.bio}</p>}
          {likes.length > 0 && (
            <p className={`text-[14px] leading-[21px] text-vf-muted ${c.bio ? "mt-2.5" : ""}`}>
              {likes.slice(0, 6).map((i, n) => (
                <span key={i}>{n > 0 && " · "}<span className={shared.has(i.toLowerCase()) ? "text-vf-text font-medium" : undefined}>{i}</span></span>
              ))}
            </p>
          )}
          {c.shared.length > 0 && <p className="text-[13px] text-vf-faint mt-1.5">You both like {c.shared.slice(0, 2).join(" and ")}.</p>}
        </div>
      )}
    </article>
  );
}

export function PeopleTab() {
  const [, go] = useLocation();
  const { toast } = useToast();
  const { data, isLoading, isError, refetch } = useFriendsDeck();
  const wave = useWave();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [passing, setPassing] = useState(false);
  const [made, setMade] = useState<{ name: string; matchId: number } | null>(null);

  const c = (data?.cards ?? []).find((x) => !gone.has(x.userId));
  const drop = (id: string) => setGone((g) => new Set(g).add(id));
  const busy = passing || wave.isPending;

  const doWave = () => c && wave.mutate(c, {
    onSuccess: (out) => {
      drop(c.userId);
      if (out.status === "friends" && out.matchId) setMade({ name: c.name, matchId: out.matchId });
    },
  });
  const pass = async () => {
    if (!c) return;
    setPassing(true);
    try { await friendsApi("POST", `/api/friends/pass/${c.userId}`); drop(c.userId); }
    catch (e: any) { toast({ title: e.message }); }
    finally { setPassing(false); }
  };

  return (
    <div>
      {made && (
        <div className="mb-4 rounded-[16px] border border-vf-line bg-vf-surface p-4 flex items-center gap-3" data-testid="banner-new-friend">
          <p className="flex-1 text-[15px] text-vf-text">You and {made.name} are friends.</p>
          <VfButton size="sm" onClick={() => go(`/chat/${made.matchId}`)} data-testid="button-say-hi">Say hi</VfButton>
        </div>
      )}
      {isLoading ? <CardsSkeleton /> : isError ? (
        <EmptyState title="People didn't load" body="Check your connection and try again." action={<VfButton variant="secondary" onClick={() => refetch()}>Try again</VfButton>} />
      ) : c ? (
        <>
          <Card c={c} />
          <div className="grid grid-cols-2 gap-3 mt-4">
            <VfButton variant="secondary" size="lg" disabled={busy} onClick={pass} data-testid="button-friend-pass">Not now</VfButton>
            <VfButton size="lg" disabled={busy} loading={wave.isPending} onClick={doWave} data-testid="button-friend-wave">{c.wavedAtYou ? "Wave back" : "Wave"}</VfButton>
          </div>
        </>
      ) : (
        <div data-testid="friends-empty">
          <EmptyState
            title="That's everyone for now"
            body="New people join often. Your friends are in Chats, under Friends."
            action={<VfButton variant="secondary" onClick={() => go("/chats?filter=friends")} data-testid="button-open-friend-chats">Open Friends chats</VfButton>}
          />
        </div>
      )}
      <div className="mt-8 border-t border-vf-line divide-y divide-vf-line">
        <GoRow href="/vouches" icon={Quote} title="Vouches" note="Vouch for people you've met, and see who vouched for you" testId="link-vouches" />
        <GoRow href="/wingman" icon={HeartHandshake} title="Wingman" note="People your circle friends think you'd like" testId="link-wingman" />
      </div>
    </div>
  );
}
