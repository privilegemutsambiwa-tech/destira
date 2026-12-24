// One post and its replies.
import { useRef, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { MoreHorizontal } from "lucide-react";
import { BackButton } from "@/components/back-button";
import { LayoutShell } from "@/components/layout-shell";
import { PersonName, ago } from "@/components/friends/bits";
import { MoreSheet } from "@/components/friends/more-sheet";
import { PostCard } from "@/components/friends/post-card";
import { ReplyBox } from "@/components/friends/reply-box";
import { EmptyState, VfAvatar, VfButton } from "@/components/ui-vf";
import { CardsSkeleton } from "@/components/ui-vf/skeletons";
import { useDeleteComment, useFriendPost } from "@/hooks/use-friends";
import type { FriendCommentView } from "@shared/friends-feed";

function Reply({ c, postId, onAnswer }: { c: FriendCommentView; postId: number; onAnswer?: () => void }) {
  const [more, setMore] = useState(false);
  const del = useDeleteComment(postId);
  return (
    <li className="flex gap-3 py-3" data-testid={`friend-reply-${c.id}`}>
      <Link href={`/friends/u/${c.author.userId}`} aria-label={c.author.name} className="shrink-0"><VfAvatar size={32} src={c.author.photoUrl} name={c.author.name} seed={c.author.userId} /></Link>
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline gap-2 min-w-0">
          <PersonName person={c.author} className="text-[14px] font-medium text-vf-text" />
          <span className="text-[12.5px] text-vf-faint shrink-0">{ago(c.createdAt)}</span>
        </div>
        <p className="text-[15px] leading-[22px] text-vf-text whitespace-pre-wrap break-words mt-0.5">{c.to && <Link href={`/friends/u/${c.to.userId}`} className="font-medium">{c.to.name}, </Link>}{c.body}</p>
        {onAnswer && <button type="button" onClick={onAnswer} aria-label={`Answer ${c.author.name}`} className="min-h-[44px] -mb-3 text-[13px] text-vf-muted hover:text-vf-text" data-testid={`button-answer-${c.id}`}>Reply</button>}
      </div>
      <button type="button" onClick={() => setMore(true)} aria-label="More about this reply" className="w-11 h-11 -mr-3 -mt-2 inline-flex items-center justify-center text-vf-faint hover:text-vf-text shrink-0" data-testid={`reply-more-${c.id}`}>
        <MoreHorizontal className="w-[18px] h-[18px]" />
      </button>
      <MoreSheet open={more} onOpenChange={setMore} subject={{ type: "friend_comment", id: c.id, isMine: c.isMine, person: c.author, onRemove: c.canRemove ? () => del.mutate(c.id) : undefined }} />
    </li>
  );
}

export default function FriendPostPage() {
  const id = Number(useParams<{ id: string }>().id);
  const [, go] = useLocation();
  const { data, isLoading, isError, error, refetch } = useFriendPost(id);
  const [to, setTo] = useState<{ userId: string; name: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const missing = (error as any)?.status === 404;
  return (
    <LayoutShell>
      <div className="max-w-[560px] mx-auto pb-6" data-testid="page-friend-post">
        <BackButton fallback="/friends" />
        {isLoading ? <CardsSkeleton /> : isError || !data ? (
          <EmptyState
            title={missing ? "This post is gone" : "This post didn't load"}
            body={missing ? "It may have been deleted, or it's only for friends." : error?.message ?? "Try again."}
            action={missing ? <VfButton variant="secondary" onClick={() => go("/friends")}>Go to Friends</VfButton> : <VfButton variant="secondary" onClick={() => refetch()}>Try again</VfButton>}
          />
        ) : (
          <>
            <PostCard post={data.post} open onGone={() => go("/friends", { replace: true })} />
            <div className="border-t border-vf-line">
              {!data.post.hidden && <ReplyBox postId={id} to={to} onClearTo={() => setTo(null)} onSent={() => setTimeout(() => end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 50)} />}
              {data.comments.length ? (
                <ul aria-label="Replies">{data.comments.map((c) => <Reply key={c.id} c={c} postId={id} onAnswer={c.isMine || data.post.hidden ? undefined : () => setTo({ userId: c.author.userId, name: c.author.name })} />)}</ul>
              ) : <p className="py-3 text-[14px] text-vf-faint">No replies yet.</p>}
              <div ref={end} />
            </div>
          </>
        )}
      </div>
    </LayoutShell>
  );
}
