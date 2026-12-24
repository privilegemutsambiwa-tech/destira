// Destira Friends: the side of Destira for everyone, whether or not they're
// looking for love. Three rooms: Today (a question and what people are
// saying), People (wave at someone), Plans (meet up).
import { useEffect, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { LayoutShell } from "@/components/layout-shell";
import { EmptyState, SegmentedControl, UnderlineTabs, VfAvatar, VfButton } from "@/components/ui-vf";
import { CardsSkeleton } from "@/components/ui-vf/skeletons";
import { SideSwitch } from "@/components/friends/bits";
import { Composer } from "@/components/friends/composer";
import { FeedList } from "@/components/friends/feed-list";
import { PeopleTab } from "@/components/friends/people-tab";
import { PlansTab } from "@/components/friends/plans-tab";
import { QuestionCard } from "@/components/friends/question-card";
import { useMarkSeen } from "@/hooks/use-activity";
import { useFriendPage, useFriendsDeck } from "@/hooks/use-friends";
import { useProfile, useUpdateProfile } from "@/hooks/use-profiles";
import { useToast } from "@/hooks/use-toast";
import { lookingForOf, wantsFriends } from "@shared/friends";

const TABS = ["today", "people", "plans"] as const;
type Tab = (typeof TABS)[number];

function TurnOn({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const update = useUpdateProfile();
  const turnOn = async () => {
    try {
      await update.mutateAsync({ userId, data: { lookingFor: "both" } as any });
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/friends") });
    } catch (e: any) {
      toast({ title: e?.message || "Couldn't turn on Friends. Try again." });
    }
  };
  return (
    <div className="mt-10" data-testid="friends-off">
      <h1 className="vf-h1 text-vf-text text-balance">The other side of Destira</h1>
      <p className="vf-body text-vf-muted mt-3">
        A question to argue about every day, people nearby to laugh with, and plans you can actually join. Never romantic, and free.
      </p>
      <ul className="mt-6 border-y border-vf-line divide-y divide-vf-line text-[15px] text-vf-text">
        <li className="py-3.5">Your dating side stays exactly as it is</li>
        <li className="py-3.5">People here see your photo, first name and area</li>
        <li className="py-3.5">Turn it off any time in Settings</li>
      </ul>
      <VfButton size="lg" fullWidth className="mt-6" loading={update.isPending} onClick={turnOn} data-testid="button-friends-on">Turn on Friends</VfButton>
    </div>
  );
}

function Today({ userId }: { userId: string }) {
  const [scope, setScope] = useState<"everyone" | "friends">("everyone");
  const [composing, setComposing] = useState(false);
  const [about, setAbout] = useState<{ text: string; answer: string } | null>(null);
  const { data: me } = useFriendPage(userId);
  const write = (a: typeof about) => { setAbout(a); setComposing(true); };
  return (
    <div>
      <QuestionCard onSayWhy={write} />
      <button
        type="button"
        onClick={() => write(null)}
        className="mt-5 w-full min-h-[56px] flex items-center gap-3 rounded-full border border-vf-line pl-2 pr-5 text-left text-[15px] text-vf-faint hover:border-vf-text/25"
        data-testid="button-new-post"
      >
        <VfAvatar size={40} src={me?.person.photoUrl} name={me?.person.name ?? ""} seed={userId} />
        What's on your mind?
      </button>
      <SegmentedControl
        className="mt-5"
        label="Whose posts"
        value={scope}
        onChange={(v) => setScope(v as typeof scope)}
        options={[{ value: "everyone", label: "Everyone", testId: "feed-everyone" }, { value: "friends", label: "My friends", testId: "feed-friends" }]}
      />
      <FeedList
        key={scope}
        scope={scope}
        end="You're all caught up"
        empty={scope === "everyone" ? (
          <EmptyState title="Quiet in here" body="Say something and get it going." action={<VfButton variant="secondary" onClick={() => write(null)}>Write a post</VfButton>} />
        ) : (
          <EmptyState title="Nothing from your friends yet" body="Wave at people you'd get on with. When they wave back, their posts show here." action={<Link href="/friends?tab=people"><VfButton variant="secondary">Meet people</VfButton></Link>} />
        )}
      />
      <Composer open={composing} onOpenChange={setComposing} about={about} />
    </div>
  );
}

export default function FriendsPage() {
  const [, go] = useLocation();
  const search = useSearch();
  const asked = new URLSearchParams(search).get("tab") as Tab;
  const tab: Tab = TABS.includes(asked) ? asked : "today";
  const { data: profile } = useProfile();
  const mode = lookingForOf((profile as any)?.lookingFor);
  const on = !!profile && wantsFriends(mode);
  useMarkSeen("friends");

  return (
    <LayoutShell>
      <div className="max-w-[560px] mx-auto pb-6" data-testid="page-friends">
        {mode !== "friends" && profile && <div className="mb-5"><SideSwitch side="friends" /></div>}
        {!profile ? <CardsSkeleton /> : !on ? <TurnOn userId={profile.userId} /> : <On userId={profile.userId} tab={tab} go={(t) => go(t === "today" ? "/friends" : `/friends?tab=${t}`, { replace: true })} />}
      </div>
    </LayoutShell>
  );
}

function On({ userId, tab, go }: { userId: string; tab: Tab; go: (t: Tab) => void }) {
  const { data: deck } = useFriendsDeck();
  const { data: me } = useFriendPage(userId);
  const waves = deck?.cards.filter((c) => c.wavedAtYou).length ?? 0;
  useEffect(() => { window.scrollTo(0, 0); }, [tab]);
  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <h1 className="vf-h1 text-vf-text">Friends</h1>
        <Link href="/friends/u/me" aria-label="My Friends page" className="w-11 h-11 -mr-1 flex items-center justify-center" data-testid="link-my-friends-page">
          <VfAvatar size={36} src={me?.person.photoUrl} name={me?.person.name ?? ""} seed={userId} />
        </Link>
      </div>
      <UnderlineTabs
        className="mt-2 mb-5"
        label="Friends"
        value={tab}
        onChange={(t) => go(t as Tab)}
        options={[
          { value: "today", label: "Today", testId: "friends-tab-today" },
          { value: "people", label: "People", count: waves, testId: "friends-tab-people" },
          { value: "plans", label: "Plans", testId: "friends-tab-plans" },
        ]}
      />
      {tab === "today" ? <Today userId={userId} /> : tab === "people" ? <PeopleTab /> : <PlansTab />}
    </>
  );
}
