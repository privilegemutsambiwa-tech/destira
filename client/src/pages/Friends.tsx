// Friends, Home: a question everyone answers, then what people are saying.
import { useState } from "react";
import { Link, Redirect, useSearch } from "wouter";
import { EmptyState, SegmentedControl, VfAvatar, VfButton } from "@/components/ui-vf";
import { Composer } from "@/components/friends/composer";
import { FeedList } from "@/components/friends/feed-list";
import { FriendsShell } from "@/components/friends/friends-shell";
import { QuestionCard } from "@/components/friends/question-card";
import { useMarkSeen } from "@/hooks/use-activity";
import { useFriendPage } from "@/hooks/use-friends";

function Home({ userId }: { userId: string }) {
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
          <EmptyState title="Nothing from your friends yet" body="Wave at people you'd get on with. When they wave back, their posts show here." action={<Link href="/friends/people"><VfButton variant="secondary">Meet people</VfButton></Link>} />
        )}
      />
      <Composer open={composing} onOpenChange={setComposing} about={about} />
    </div>
  );
}

export default function FriendsHome() {
  const tab = new URLSearchParams(useSearch()).get("tab");
  useMarkSeen("friends");
  // People and Plans used to be tabs in here.
  if (tab === "people" || tab === "plans") return <Redirect to={`/friends/${tab}`} replace />;
  return <FriendsShell title="Friends" hideTitle testId="page-friends">{(userId) => <Home userId={userId} />}</FriendsShell>;
}
