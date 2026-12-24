// A run of posts, a page at a time. The next page is asked for, not poured in.
import { Fragment, type ReactNode } from "react";
import { EmptyState, VfButton } from "@/components/ui-vf";
import { ListSkeleton } from "@/components/ui-vf/skeletons";
import { useFriendFeed } from "@/hooks/use-friends";
import { PostCard } from "./post-card";

export function FeedList({ scope, author, empty, end, between }: { scope?: "everyone" | "friends"; author?: string; empty: ReactNode; end?: string; /** Shown once, after the eighth post. */ between?: ReactNode }) {
  const { data, isLoading, isError, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useFriendFeed({ scope, author });
  if (isLoading) return <div className="pt-4"><ListSkeleton /></div>;
  if (isError && !data) {
    return <EmptyState title="Posts didn't load" body="Check your connection and try again." action={<VfButton variant="secondary" onClick={() => refetch()}>Try again</VfButton>} />;
  }
  // A post can move between pages while someone reads; show it once.
  const seen = new Set<number>();
  const posts = (data?.pages ?? []).flatMap((p) => p.posts).filter((p) => !seen.has(p.id) && !!seen.add(p.id));
  if (!posts.length && !hasNextPage) return <>{empty}</>;
  return (
    <div data-testid="friends-feed">
      <div className="divide-y divide-vf-line">{posts.map((p, i) => <Fragment key={p.id}><PostCard post={p} onTheirPage={!!author} />{i === 7 && between}</Fragment>)}</div>
      {hasNextPage ? (
        <div className="py-5 flex justify-center border-t border-vf-line">
          <VfButton variant="secondary" loading={isFetchingNextPage} onClick={() => fetchNextPage()} data-testid="button-more-posts">Show more</VfButton>
        </div>
      ) : end && <p className="py-6 text-center text-[14px] text-vf-faint border-t border-vf-line" data-testid="feed-end">{end}</p>}
    </div>
  );
}
