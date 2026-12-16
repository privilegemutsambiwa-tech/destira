import { Reply } from "lucide-react";
import { useSwipeReply } from "@/hooks/use-swipe-reply";

/** A message row that replies to its message when swiped to the right. */
export function SwipeReplyRow({ onReply, enabled = true, children }: { onReply: () => void; enabled?: boolean; children: React.ReactNode }) {
  const swipe = useSwipeReply(onReply, enabled);
  return (
    <div className="relative" {...swipe.handlers}>
      {swipe.offset > 0 && (
        <span
          className="absolute left-0 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center bg-vf-surface border border-vf-line text-vf-muted"
          style={{ opacity: Math.min(1, swipe.offset / 56) }}
          aria-hidden
        >
          <Reply className="w-4 h-4" />
        </span>
      )}
      <div style={swipe.offset ? { transform: `translateX(${swipe.offset}px)` } : { transition: "transform 160ms ease-out" }}>
        {children}
      </div>
    </div>
  );
}
