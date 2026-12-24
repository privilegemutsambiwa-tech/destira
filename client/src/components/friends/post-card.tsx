// One post on Friends: who, what, and the three ways to join in.
import { useState } from "react";
import { Link } from "wouter";
import { CalendarDays, Check, Equal, Laugh, Lock, MessageCircle, MoreHorizontal, ThumbsUp, type LucideIcon } from "lucide-react";
import { PhotoLightbox } from "@/components/photo-lightbox";
import { VfAvatar } from "@/components/ui-vf";
import { useReact, useVote } from "@/hooks/use-friends";
import { REACTIONS, splitLabel, type FriendPostView, type Reaction } from "@shared/friends-feed";
import { PersonName, WaveButton, ago } from "./bits";
import { EditPost } from "./edit-post";
import { MakePlan } from "./make-plan";
import { MoreSheet } from "./more-sheet";
import { JoinButton, planWhen } from "./plan-bits";
import { ReactorsSheet } from "./reactors-sheet";
import { ReplyBox } from "./reply-box";
import { VoicePlayer } from "./voice";

const ICON: Record<Reaction, LucideIcon> = { haha: Laugh, same: Equal, bigup: ThumbsUp };

/** Edge to edge on a phone. Several swipe sideways, with a count. */
function Photos({ post }: { post: FriendPostView }) {
  const [open, setOpen] = useState<number | null>(null);
  const [at, setAt] = useState(0);
  const ps = post.photos;
  if (!ps.length) return null;
  // One height for all of them, set by the first, and held before it arrives so nothing jumps.
  const shape = String(Math.min(1.91, Math.max(0.8, ps[0].width / ps[0].height || 1)));
  return (
    <>
      <div className="relative mt-3 -mx-4 sm:mx-0 sm:rounded-[16px] overflow-hidden" data-testid={`post-photos-${post.id}`}>
        <div className="flex overflow-x-auto snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
          {ps.map((p, i) => (
            <button
              key={p.url}
              type="button"
              onClick={() => setOpen(i)}
              aria-label={ps.length === 1 ? `Open ${post.author.name}'s photo` : `Open photo ${i + 1} of ${ps.length}`}
              className="relative block w-full shrink-0 snap-center bg-[var(--vf-elevated)]"
              style={{ aspectRatio: shape }}
            >
              <img
                src={p.thumb}
                srcSet={`${p.thumb} 480w, ${p.url} 1080w`}
                sizes="(max-width: 640px) 100vw, 560px"
                alt=""
                loading="lazy"
                decoding="async"
                className="absolute inset-0 w-full h-full object-cover"
              />
            </button>
          ))}
        </div>
        {ps.length > 1 && <span aria-hidden="true" className="absolute top-3 right-3 h-7 px-2.5 rounded-full bg-black/60 text-white vf-figure text-[12.5px] inline-flex items-center">{at + 1} of {ps.length}</span>}
      </div>
      {open != null && <PhotoLightbox photos={ps} initialIndex={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** The plan someone made from it. */
function Planned({ post }: { post: FriendPostView }) {
  const p = post.plan!;
  return (
    <div className="mt-3 flex items-center gap-3 rounded-[16px] border border-vf-line pl-3.5 pr-3 py-2.5" data-testid={`post-plan-${post.id}`}>
      <Link href={`/friends/plan/${p.id}`} className="flex-1 min-w-0 flex items-center gap-3 min-h-[44px]">
        <CalendarDays className="w-5 h-5 text-vf-muted shrink-0" aria-hidden="true" />
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-medium text-vf-text">{p.title}</span>
          <span className="block truncate text-[13px] text-vf-muted">{planWhen(p.startsAt)} · {p.left ? `${p.left} ${p.left === 1 ? "seat" : "seats"} left` : "Full"}</span>
        </span>
      </Link>
      <JoinButton item={{ ...p, kind: "plan" }} />
    </div>
  );
}

/** One reply, small, under the post it answers. */
function TopReply({ post, href }: { post: FriendPostView; href: string }) {
  const r = post.topReply!;
  return (
    <div className="mt-1 flex gap-2.5" data-testid={`top-reply-${post.id}`}>
      <Link href={`/friends/u/${r.author.userId}`} aria-label={r.author.name} className="shrink-0 mt-0.5"><VfAvatar size={26} src={r.author.photoUrl} name={r.author.name} seed={r.author.userId} /></Link>
      <Link href={href} className="min-w-0 text-[14.5px] leading-[21px]">
        <span className="line-clamp-2 break-words text-vf-text"><span className="font-medium">{r.author.name}</span> {r.body}</span>
        {post.comments > 1 && <span className="block mt-0.5 text-[13px] text-vf-faint" data-testid={`all-replies-${post.id}`}>See all {post.comments} replies</span>}
      </Link>
    </div>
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

/** Its words, when they're short enough to be a plan's name and already public to whoever would read it. */
const planTitle = (post: FriendPostView) => (post.body.length <= 60 && (post.isMine || post.audience === "everyone") ? post.body.replace(/\s+/g, " ") : undefined);

export function PostCard({ post, open = false, onTheirPage = false, onGone }: { post: FriendPostView; /** On its own page. */ open?: boolean; /** Their page has its own Wave button. */ onTheirPage?: boolean; onGone?: () => void }) {
  const react = useReact(post);
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState(false);
  const [replying, setReplying] = useState(false);
  const [who, setWho] = useState(false);
  const [planning, setPlanning] = useState(false);
  const reacted = REACTIONS.filter((x) => post.reactions[x.value] > 0);
  const canEdit = !!post.editableUntil && new Date(post.editableUntil) > new Date();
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
              <span className="shrink-0">{ago(post.createdAt)}{post.edited && " · Edited"}</span>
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
        {(post.isFirst || post.theme) && <p className="mb-1.5 text-[13.5px] text-vf-muted" data-testid={`post-note-${post.id}`}>{[post.isFirst && "First post", post.theme].filter(Boolean).join(" · ")}</p>}
        {post.question && (
          <p className="mb-2 pl-3 border-l-2 border-vf-line text-[13.5px] leading-[20px] text-vf-muted">
            {post.question.text} <span className="text-vf-text">{post.question.answer}.</span>
          </p>
        )}
        {text && (open ? text : <Link href={href} className="block">{text}</Link>)}
        {post.poll && <Poll post={post} />}
        {post.voice && <div className={post.body ? "mt-3" : ""}><VoicePlayer url={post.voice.url} durationMs={post.voice.durationMs} peaks={post.voice.peaks} label={`${post.author.name}'s voice post`} /></div>}
        <Photos post={post} />
        {post.plan && <Planned post={post} />}
      </div>

      {reacted.length > 0 && (
        <button type="button" onClick={() => setWho(true)} className="mt-1.5 -mb-2 min-h-[44px] text-left text-[13px] text-vf-faint hover:text-vf-text" data-testid={`post-reacted-${post.id}`}>
          {reacted.map((x) => `${post.reactions[x.value]} ${x.label}`).join(" · ")}<span className="sr-only">. See who</span>
        </button>
      )}
      <div className="mt-1 -ml-2.5 flex items-center">
        {REACTIONS.map((r) => {
          const Icon = ICON[r.value];
          const on = post.myReaction === r.value;
          return (
            <button
              key={r.value}
              type="button"
              aria-pressed={on}
              aria-label={r.label}
              disabled={react.isPending}
              onClick={() => react.mutate(on ? null : r.value)}
              className={`vf-press h-11 px-2.5 inline-flex items-center gap-1.5 rounded-full text-[13px] ${on ? "text-vf-ember font-medium" : "text-vf-muted hover:text-vf-text"}`}
              data-testid={`react-${r.value}-${post.id}`}
            >
              <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
              <span>{r.label}</span>
            </button>
          );
        })}
        {!open && !post.hidden && (
          <button
            type="button"
            aria-expanded={replying}
            onClick={() => setReplying(!replying)}
            className="vf-press ml-auto h-11 px-2.5 -mr-2.5 inline-flex items-center gap-1.5 rounded-full text-[13px] text-vf-muted hover:text-vf-text"
            data-testid={`post-replies-${post.id}`}
          >
            <MessageCircle className="w-[18px] h-[18px]" aria-hidden="true" />
            Reply
          </button>
        )}
      </div>
      {!open && post.topReply && <TopReply post={post} href={href} />}
      {replying && <ReplyBox postId={post.id} autoFocus onSent={() => setReplying(false)} />}
      <ReactorsSheet postId={post.id} open={who} onOpenChange={setWho} />
      {post.isMine && <EditPost post={post} open={editing} onOpenChange={setEditing} />}
      {planning && <MakePlan open onOpenChange={setPlanning} start={{ postId: post.id, title: planTitle(post) }} />}
      <MoreSheet
        open={more}
        onOpenChange={setMore}
        subject={{ type: "friend_post", id: post.id, isMine: post.isMine, person: post.author, onEdit: canEdit ? () => setEditing(true) : undefined, onPlan: post.canPlan ? () => setPlanning(true) : undefined }}
        onGone={onGone}
      />
    </article>
  );
}
