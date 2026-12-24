// One post and its replies.
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { ArrowUp, MoreHorizontal } from "lucide-react";
import { BackButton } from "@/components/back-button";
import { LayoutShell } from "@/components/layout-shell";
import { PersonName, ago } from "@/components/friends/bits";
import { MoreSheet } from "@/components/friends/more-sheet";
import { PostCard } from "@/components/friends/post-card";
import { EmptyState, VfAvatar, VfButton } from "@/components/ui-vf";
import { CardsSkeleton } from "@/components/ui-vf/skeletons";
import { useAddComment, useDeleteComment, useFriendPost } from "@/hooks/use-friends";
import { COMMENT_MAX, publicTextProblem, type FriendCommentView } from "@shared/friends-feed";

function Reply({ c, postId }: { c: FriendCommentView; postId: number }) {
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
        <p className="text-[15px] leading-[22px] text-vf-text whitespace-pre-wrap break-words mt-0.5">{c.body}</p>
      </div>
      <button type="button" onClick={() => setMore(true)} aria-label="More about this reply" className="w-11 h-11 -mr-3 -mt-2 inline-flex items-center justify-center text-vf-faint hover:text-vf-text shrink-0" data-testid={`reply-more-${c.id}`}>
        <MoreHorizontal className="w-[18px] h-[18px]" />
      </button>
      <MoreSheet open={more} onOpenChange={setMore} subject={{ type: "friend_comment", id: c.id, isMine: c.isMine, person: c.author, onRemove: c.canRemove ? () => del.mutate(c.id) : undefined }} />
    </li>
  );
}

function ReplyBox({ postId, onSent }: { postId: number; onSent: () => void }) {
  const add = useAddComment(postId);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 120)}px`; }
  }, [text]);
  const send = async () => {
    if (!text.trim() || add.isPending) return;
    const problem = publicTextProblem(text);
    if (problem) return setError(problem);
    try { await add.mutateAsync(text); setText(""); onSent(); } catch (e: any) { setError(e.message); }
  };
  return (
    <div className="py-3">
      <div className="flex items-end gap-2 rounded-[22px] border border-vf-line pl-4 pr-1.5 py-1.5 focus-within:border-vf-text/30">
        <textarea
          ref={box}
          rows={1}
          value={text}
          onChange={(e) => { setText(e.target.value.slice(0, COMMENT_MAX)); setError(null); }}
          placeholder="Reply"
          aria-label="Your reply"
          className="flex-1 min-w-0 resize-none bg-transparent py-1.5 text-[16px] leading-[22px] text-vf-text placeholder:text-vf-faint outline-none"
          data-testid="input-reply"
        />
        <button type="button" onClick={send} disabled={!text.trim() || add.isPending} aria-label="Send reply" className="w-9 h-9 shrink-0 rounded-full bg-vf-ember text-vf-ink inline-flex items-center justify-center disabled:opacity-40" data-testid="button-send-reply">
          <ArrowUp className="w-[18px] h-[18px]" />
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-[13.5px] text-[color:var(--vf-danger)]" data-testid="text-reply-error">{error}</p>}
    </div>
  );
}

export default function FriendPostPage() {
  const id = Number(useParams<{ id: string }>().id);
  const [, go] = useLocation();
  const { data, isLoading, isError, error, refetch } = useFriendPost(id);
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
              {!data.post.hidden && <ReplyBox postId={id} onSent={() => setTimeout(() => end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 50)} />}
              {data.comments.length ? (
                <ul aria-label="Replies">{data.comments.map((c) => <Reply key={c.id} c={c} postId={id} />)}</ul>
              ) : <p className="py-3 text-[14px] text-vf-faint">No replies yet.</p>}
              <div ref={end} />
            </div>
          </>
        )}
      </div>
    </LayoutShell>
  );
}
