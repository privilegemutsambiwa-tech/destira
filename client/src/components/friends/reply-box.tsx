// Where a reply is written: under a post in the feed, or on the post's page.
import { useEffect, useRef, useState } from "react";
import { ArrowUp, X } from "lucide-react";
import { useAddComment } from "@/hooks/use-friends";
import { COMMENT_MAX, publicTextProblem } from "@shared/friends-feed";

export function ReplyBox({ postId, to = null, onClearTo, autoFocus = false, onSent }: {
  postId: number; /** The person being answered, when it isn't just the post. */ to?: { userId: string; name: string } | null;
  onClearTo?: () => void; autoFocus?: boolean; onSent?: () => void;
}) {
  const add = useAddComment(postId);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 120)}px`; }
  }, [text]);
  useEffect(() => { if (to || autoFocus) box.current?.focus(); }, [to, autoFocus]);

  const send = async () => {
    if (!text.trim() || add.isPending) return;
    const problem = publicTextProblem(text);
    if (problem) return setError(problem);
    try {
      await add.mutateAsync({ body: text, to: to?.userId });
      setText("");
      onClearTo?.();
      onSent?.();
    } catch (e: any) {
      setError(e.message); // What they wrote stays put.
    }
  };
  return (
    <div className="py-3">
      {to && (
        <p className="mb-1.5 flex items-center gap-1 text-[13px] text-vf-muted" data-testid="replying-to">
          Answering {to.name}
          <button type="button" onClick={onClearTo} aria-label={`Stop answering ${to.name}`} className="w-11 h-11 -my-3.5 inline-flex items-center justify-center text-vf-faint hover:text-vf-text"><X className="w-4 h-4" /></button>
        </p>
      )}
      <div className="flex items-end gap-2 rounded-[22px] border border-vf-line pl-4 pr-1.5 py-1.5 focus-within:border-vf-text/30">
        <textarea
          ref={box}
          rows={1}
          value={text}
          onChange={(e) => { setText(e.target.value.slice(0, COMMENT_MAX)); setError(null); }}
          placeholder="Reply"
          aria-label={to ? `Your reply to ${to.name}` : "Your reply"}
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
