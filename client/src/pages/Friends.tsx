// Friends, Home: what's on, a question everyone answers, then what people are saying.
import { useState } from "react";
import { Link, Redirect, useSearch } from "wouter";
import { BarChart3, ImagePlus, Mic } from "lucide-react";
import { EmptyState, IconButton, SegmentedControl, VfAvatar, VfButton } from "@/components/ui-vf";
import { PeopleBetween } from "@/components/friends/between-posts";
import { Composer, type Start } from "@/components/friends/composer";
import { FeedList } from "@/components/friends/feed-list";
import { FriendsShell } from "@/components/friends/friends-shell";
import { QuestionCard } from "@/components/friends/question-card";
import { ThemeToday, TodayStrip } from "@/components/friends/today";
import { useMarkSeen } from "@/hooks/use-activity";
import { useFriendPage, useToday } from "@/hooks/use-friends";
import { canRecordVoice } from "@/lib/dm-media";

function Home({ userId }: { userId: string }) {
  const [scope, setScope] = useState<"everyone" | "friends">("everyone");
  const [composing, setComposing] = useState(false);
  const [start, setStart] = useState<Start>({});
  const { data: me } = useFriendPage(userId);
  const { data: now } = useToday();
  const write = (s: Start = {}) => { setStart(s); setComposing(true); };
  return (
    <div>
      <TodayStrip tiles={now?.tiles ?? []} />
      <QuestionCard onSayWhy={(about) => write({ about })} />
      <div className="mt-5 flex items-center border-y border-vf-line py-1.5">
        <button type="button" onClick={() => write()} className="flex-1 min-w-0 min-h-[52px] flex items-center gap-3 text-left text-[15px] text-vf-muted hover:text-vf-text" data-testid="button-new-post">
          <VfAvatar size={36} src={me?.person.photoUrl} name={me?.person.name ?? ""} seed={userId} />
          <span className="truncate">What's on your mind?</span>
        </button>
        <span className="flex -mr-2.5">
          <IconButton label="Post a photo" onClick={() => write({ with: "photo" })} className="!w-10" data-testid="button-post-photo"><ImagePlus className="w-5 h-5" /></IconButton>
          {canRecordVoice() && <IconButton label="Post your voice" onClick={() => write({ with: "voice" })} className="!w-10" data-testid="button-post-voice"><Mic className="w-5 h-5" /></IconButton>}
          <IconButton label="Ask with a poll" onClick={() => write({ with: "poll" })} className="!w-10" data-testid="button-post-poll"><BarChart3 className="w-5 h-5" /></IconButton>
        </span>
      </div>
      {now?.theme && <ThemeToday theme={now.theme} onAdd={() => write({ with: "photo", theme: now.theme! })} />}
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
        between={scope === "everyone" ? <PeopleBetween /> : undefined}
        empty={scope === "everyone" ? (
          <EmptyState title="Quiet in here" body="Say something and get it going." action={<VfButton variant="secondary" onClick={() => write()}>Write a post</VfButton>} />
        ) : (
          <EmptyState title="Nothing from your friends yet" body="Wave at people you'd get on with. When they wave back, their posts show here." action={<Link href="/friends/people"><VfButton variant="secondary">Meet people</VfButton></Link>} />
        )}
      />
      <Composer open={composing} onOpenChange={setComposing} start={start} />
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
