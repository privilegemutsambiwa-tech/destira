import { useState, useMemo, useEffect } from "react";
import { LayoutShell } from "@/components/layout-shell";
import { useChatThreads, useMarkStoryRepliesRead } from "@/hooks/use-interactions";
import { useProfile } from "@/hooks/use-profiles";
import { Redirect, useLocation, useSearch } from "wouter";
import { ThreadRow, ThreadRowsSkeleton } from "@/components/thread-row";
import { ChevronRight } from "lucide-react";
import { PeopleWhoFit } from "@/components/suggestions";
import { EmptyState as VfEmptyState, PageHeader, SearchField, SegmentedControl, VfButton } from "@/components/ui-vf";
import { lookingForOf, wantsFriends } from "@shared/friends";

type FilterType = "all" | "matches" | "ai_twin" | "story_replies";

function initialFilterFromSearch(search: string): FilterType {
  const value = new URLSearchParams(search).get("filter");
  return value === "matches" || value === "ai_twin" || value === "story_replies" ? value : "all";
}

export default function Interviews() {
  const { data: profile } = useProfile();
  const [, setLocation] = useLocation();
  const search = useSearch();
  const [activeFilter, setActiveFilter] = useState<FilterType>(() => initialFilterFromSearch(search));
  const [searchQuery, setSearchQuery] = useState("");
  const friendsToo = wantsFriends((profile as any)?.lookingFor);
  const friendsOnly = lookingForOf((profile as any)?.lookingFor) === "friends";

  const { data: threads, isLoading } = useChatThreads(activeFilter);
  // Prefetched regardless of the active tab so the filter pill's unread badge
  // is visible without having to switch to it first.
  const { data: replyThreads } = useChatThreads("story_replies");
  const repliesUnreadCount = (replyThreads || []).filter((t: any) => t.unreadCount > 0).length;
  const markRepliesRead = useMarkStoryRepliesRead();

  useEffect(() => {
    if (activeFilter === "story_replies") markRepliesRead.mutate();
    // Fires once per tab activation, not on every unread-count recompute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFilter]);

  const filteredThreads = useMemo(() => {
    if (!threads) return [];
    // Friends' chats are on the Friends side, for anyone who has one.
    const here = friendsToo ? threads.filter((t: any) => t.kind !== "friends") : threads;
    if (!searchQuery.trim()) return here;
    return here.filter((t: any) =>
      t.name?.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [threads, searchQuery, friendsToo]);

  const filters: { label: string; value: FilterType }[] = [
    { label: "All", value: "all" },
    { label: "Matches", value: "matches" },
    { label: "Twin", value: "ai_twin" },
    { label: "Story replies", value: "story_replies" },
  ];

  // Old links and older notifications.
  if (friendsOnly || (friendsToo && new URLSearchParams(search).get("filter") === "friends")) return <Redirect to="/friends/chats" replace />;

  return (
    <LayoutShell>
      {/* Header */}
      <PageHeader title="Chats" subtitle="Everyone you're talking to, and your twin." />

      {/* Your twin: one slim row, not a big card (§7.8). It's the only row
          here that isn't a conversation with another person. */}
      {profile?.onboardingCompleted && (
        <button
          onClick={() => setLocation("/twin-chat?from=/chats")}
          className="vf-press group w-full mb-5 flex items-center gap-3.5 rounded-[18px] border border-vf-mint/25 bg-vf-mint/[0.06] px-4 py-3 text-left hover:border-vf-mint/45 transition-colors"
          data-testid="card-my-twin"
        >
          <span className="relative w-10 h-10 shrink-0" aria-hidden="true">
            <span
              className="absolute -inset-1 rounded-full motion-safe:animate-[vf-breathe_5s_ease-in-out_infinite]"
              style={{ background: "radial-gradient(circle, color-mix(in srgb, var(--vf-mint-vivid) 40%, transparent), transparent 70%)" }}
            />
            <span
              className="absolute inset-0 rounded-full"
              style={{ background: "radial-gradient(circle at 35% 30%, #D8F6EA, var(--vf-mint-vivid) 38%, #2E7F6B 100%)" }}
            />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block font-display text-[19px] leading-tight text-vf-text">Your twin</span>
            <span className="block vf-small text-vf-muted truncate">Private. Talk it through, or teach it more about you.</span>
          </span>
          <ChevronRight className="w-4 h-4 text-vf-mint shrink-0 transition-transform group-hover:translate-x-0.5" />
        </button>
      )}

      {/* Search bar */}
      <SearchField
        className="mb-4"
        label="Search chats"
        value={searchQuery}
        onChange={setSearchQuery}
        data-testid="input-search-chats"
      />

      {/* Filter tabs */}
      <SegmentedControl
        className="mb-5"
        label="Show"
        value={activeFilter}
        onChange={setActiveFilter}
        options={filters.map((f) => ({
          value: f.value,
          label: f.label,
          count: f.value === "story_replies" ? repliesUnreadCount : undefined,
          testId: `filter-${f.value}`,
        }))}
      />

      {/* Thread list */}
      {isLoading ? (
        <ThreadRowsSkeleton />
      ) : filteredThreads.length > 0 ? (
        <div className="flex flex-col -mx-2">
          {filteredThreads.map((thread: any) => <ThreadRow key={thread.id} thread={thread} from="/chats" />)}
        </div>
      ) : (
        <EmptyState />
      )}
    </LayoutShell>
  );
}

function EmptyState() {
  const [, setLocation] = useLocation();
  return (
    <div className="pb-6">
      <VfEmptyState
        className="pb-8"
        title="No chats yet."
        body="When you and someone both say yes, you can talk here. Asking someone's twin a question starts a chat too, so pick someone below and ask."
        action={
          <VfButton onClick={() => setLocation("/discover")} data-testid="button-go-discover">
            Go to Discover
          </VfButton>
        }
      />
      <PeopleWhoFit from="/chats" />
    </div>
  );
}
