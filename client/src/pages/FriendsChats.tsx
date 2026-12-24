// Friends, Chats: the people you've made friends with. Matches and your twin
// stay on the Love side.
import { useState } from "react";
import { useLocation } from "wouter";
import { FriendsShell } from "@/components/friends/friends-shell";
import { ThreadRow, ThreadRowsSkeleton } from "@/components/thread-row";
import { EmptyState, SearchField, VfButton } from "@/components/ui-vf";
import { useChatThreads } from "@/hooks/use-interactions";
import { useProfile } from "@/hooks/use-profiles";
import { lookingForOf } from "@shared/friends";

/** Long enough that finding someone by eye gets slow. */
const SEARCH_FROM = 8;

function Chats({ friendsOnly }: { friendsOnly: boolean }) {
  const [, go] = useLocation();
  const [q, setQ] = useState("");
  // Someone who has left Love keeps the chats they had there.
  const { data, isLoading } = useChatThreads(friendsOnly ? "all" : "friends");
  const all = ((data ?? []) as any[]).filter((t) => t.type === "match");
  const shown = all.filter((t) => t.name?.toLowerCase().includes(q.trim().toLowerCase()));
  if (isLoading) return <ThreadRowsSkeleton />;
  if (!all.length) {
    return (
      <EmptyState
        testId="friends-chats-empty"
        title="No chats yet"
        body="Wave at someone you'd get on with. When they wave back, your chat opens here."
        action={<VfButton onClick={() => go("/friends/people")}>Meet people</VfButton>}
      />
    );
  }
  return (
    <>
      {all.length >= SEARCH_FROM && <SearchField className="mb-4" label="Search chats" value={q} onChange={setQ} data-testid="input-search-chats" />}
      <div className="flex flex-col -mx-2">
        {shown.map((t) => <ThreadRow key={t.id} thread={t} from="/friends/chats" labelFriend={false} />)}
      </div>
      {!shown.length && <p className="py-6 text-center vf-small text-vf-muted">No one by that name.</p>}
    </>
  );
}

export default function FriendsChats() {
  const { data: profile } = useProfile();
  return (
    <FriendsShell title="Chats" testId="page-friends-chats">
      {() => <Chats friendsOnly={lookingForOf((profile as any)?.lookingFor) === "friends"} />}
    </FriendsShell>
  );
}
