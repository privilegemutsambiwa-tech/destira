// One post on Friends: who, what, and the three ways to join in.
import { useState } from "react";
import { Link } from "wouter";
import { Check, Equal, Laugh, Lock, MessageCircle, MoreHorizontal, ThumbsUp, type LucideIcon } from "lucide-react";
import { PhotoLightbox } from "@/components/photo-lightbox";
import { VfAvatar } from "@/components/ui-vf";
import { useReact, useVote } from "@/hooks/use-friends";
import { REACTIONS, splitLabel, type FriendPostView, type Reaction } from "@shared/friends-feed";
import { PersonName, WaveButton, ago } from "./bits";
import { MoreSheet } from "./more-sheet";

const ICON: Record<Reaction, LucideIcon> = { haha: Laugh, same: Equal, bigup: ThumbsUp };

function Photos({ post }: { post: FriendPostView }) {
  const [open, setOpen] = useState<number | null>(null);
  const ps = post.photos;
  if (!ps.length) return null;
  const one = ps.length === 1;
  return (
    <>
      <div className={`mt-3 grid gap-1 rounded-[16px] overflow-hidden ${one ? "" : "grid-cols-2"}`}>
        {ps.map((p, i) => (
          <button
            key={p.url}
            type="button"
            onClick={() => setOpen(i)}
            aria-label={one ? `Open ${post.author.name}'s photo` : `Open photo ${i + 1} of ${ps.length}`}
            className={`relative block w-full bg-[var(--vf-elevated)] ${ps.length === 3 && i === 0 ? "col-span-2" : ""}`}
            // The space is held before the photo arrives, so nothing jumps.
            style={{ aspectRatio: one ? String(Math.min(1.91, Math.max(0.8, p.width / p.height || 1))) : ps.length === 3 && i === 0 ? "2 / 1" : "1 / 1" }}
          >
            <img
              src={p.thumb}
              srcSet={`${p.thumb} 480w, ${p.url} 1080w`}
              sizes={one ? "(max-width: 600px) 92vw, 560px" : "(max-width: 600px) 46vw, 280px"}
              alt=""
              loading="lazy"
              decoding="async"
              className="absolute inset-0 w-full h-full object-cover"
            />
          </button>
        ))}
      </div>
      {open != null && <PhotoLightbox photos={ps} initialIndex={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Poll({ post }: { post: FriendPostView }) {
  const vote = useVote(post);
  const poll = post.poll!;
  const total = poll.counts?.reduce((a, b) => a + b, 0) ?? 0;
  return (
    <div className="mt-3 flex flex-col gap-1.5" role="radiogroup" aria-label="Poll">
      {poll.options.map((o, i) => {
        const n = poll.counts?.[i] ?? 0;
        const picked = poll.mine === i;
        return (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={picked}
            disabled={vote.isPending}
            onClick={() => { if (!picked) vote.mutate(i); }}
            className={`relative overflow-hidden min-h-[44px] rounded-[10px] border px-3.5 py-2 text-left flex items-center gap-2.5 ${picked ? "border-vf-ember" : "border-vf-line hover:border-vf-text/25"}`}
            data-testid={`poll-${post.id}-${i}`}
          >
            {poll.counts && (
              <span aria-hidden="true" className={`absolute inset-y-0 left-0 ${picked ? "bg-vf-ember/[0.14]" : "bg-vf-text/[0.05]"}`} style={{ width: `${total ? (n / total) * 100 : 0}%` }} />
            )}
            <span className="relative flex-1 text-[14.5px] text-vf-text break-words min-w-0">{o}</span>
            {picked && <Check className="relative w-4 h-4 text-vf-ember shrink-0" aria-hidden="true" />}
            {poll.counts && <span className="relative vf-figure text-[12.5px] text-vf-muted">{splitLabel(n, total)}</span>}
          </button>
        );
      })}
      <p className="text-[12.5px] text-vf-faint">{poll.counts ? `${total} ${total === 1 ? "vote" : "votes"}` : "Vote to see the result"}</p>
    </div>
  );
}

export function PostCard({ post, open = false, onTheirPage = false, onGone }: { post: FriendPostView; /** On its own page. */ open?: boolean; /** Their page has its own Wave button. */ onTheirPage?: boolean; onGone?: () => void }) {
  const react = useReact(post);
  const [more, setMore] = useState(false);
  const href = `/friends/post/${post.id}`;
  const text = post.body && <p className={`whitespace-pre-wrap break-words text-vf-text ${open || post.body.length < 90 ? "text-[17px] leading-[26px]" : "vf-body"}`}>{post.body}</p>;
  return (
    <article className="py-5" data-testid={`friend-post-${post.id}`} aria-label={`Post by ${post.author.name}`}>
      <div className="flex items-center gap-3">
        <Link href={`/friends/u/${post.author.userId}`} className="flex items-center gap-3 flex-1 min-w-0" data-testid={`post-author-${post.id}`}>
          <VfAvatar size={40} src={post.author.photoUrl} name={post.author.name} seed={post.author.userId} />
          <span className="min-w-0 flex-1">
            <PersonName person={post.author} className="text-[15px] font-medium text-vf-text max-w-full" />
            <span className="flex items-center gap-1 text-[13px] text-vf-faint">
              {post.author.area && <><span className="truncate">{post.author.area}</span><span aria-hidden="true">·</span></>}
              <span className="shrink-0">{ago(post.createdAt)}</span>
              {post.audience === "friends" && <Lock className="w-3 h-3 shrink-0" role="img" aria-label="Only friends see this" />}
            </span>
          </span>
        </Link>
        {!onTheirPage && (
          <WaveButton person={post.author} relation={post.relation} about={
            post.body ? { kind: "post", id: post.id, label: "Their post", text: post.body.replace(/\s+/g, " ").slice(0, 140) }
              : post.photos[0] && { kind: "photo", id: post.id, label: "Their photo", text: "", photo: post.photos[0].thumb }
          } />
        )}
        <button
          type="button"
          onClick={() => setMore(true)}
          aria-label="More about this post"
          className="w-11 h-11 -mr-3 inline-flex items-center justify-center rounded-full text-vf-faint hover:text-vf-text"
          data-testid={`post-more-${post.id}`}
        >
          <MoreHorizontal className="w-5 h-5" />
        </button>
      </div>

      {post.hidden && (
        <p className="mt-3 rounded-[10px] bg-[var(--vf-elevated)] px-3.5 py-2.5 text-[13px] text-vf-muted">
          Several people reported this, so only you can see it while our team takes a look.
        </p>
      )}
      <div className="mt-3">
        {post.question && (
          <p className="mb-2 pl-3 border-l-2 border-vf-line text-[13.5px] leading-[20px] text-vf-muted">
            {post.question.text} <span className="text-vf-text">{post.question.answer}.</span>
          </p>
        )}
        {text && (open ? text : <Link href={href} className="block">{text}</Link>)}
        {post.poll && <Poll post={post} />}
        <Photos post={post} />
      </div>

      <div className="mt-2 -ml-2.5 flex items-center">
        {REACTIONS.map((r) => {
          const Icon = ICON[r.value];
          const on = post.myReaction === r.value;
          const n = post.reactions[r.value];
          return (
            <button
              key={r.value}
              type="button"
              aria-pressed={on}
              aria-label={`${r.label}${n ? `, ${n}` : ""}`}
              disabled={react.isPending}
              onClick={() => react.mutate(on ? null : r.value)}
              className={`vf-press h-11 px-2.5 inline-flex items-center gap-1.5 rounded-full text-[13px] ${on ? "text-vf-ember font-medium" : "text-vf-muted hover:text-vf-text"}`}
              data-testid={`react-${r.value}-${post.id}`}
            >
              <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
              <span>{r.label}</span>
              {n > 0 && <span className="vf-figure text-[12.5px]">{n}</span>}
            </button>
          );
        })}
        <Link
          href={href}
          aria-label={post.comments ? `${post.comments} ${post.comments === 1 ? "reply" : "replies"}` : "Reply"}
          className="ml-auto h-11 px-2.5 -mr-2.5 inline-flex items-center gap-1.5 rounded-full text-[13px] text-vf-muted hover:text-vf-text"
          data-testid={`post-replies-${post.id}`}
        >
          <MessageCircle className="w-[18px] h-[18px]" aria-hidden="true" />
          {post.comments > 0 && <span className="vf-figure text-[12.5px]">{post.comments}</span>}
        </Link>
      </div>
      <MoreSheet
        open={more}
        onOpenChange={setMore}
        subject={{ type: "friend_post", id: post.id, isMine: post.isMine, person: post.author }}
        onGone={onGone}
      />
    </article>
  );
}
