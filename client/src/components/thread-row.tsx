// One conversation in a list of them, on either side's Chats.
import { Link } from "wouter";
import { TwinGlyph, VfAvatar, VfSkeleton } from "@/components/ui-vf";

function formatRelativeTime(dateStr: string): string {
  const now = Date.now();
  const date = new Date(dateStr).getTime();
  const diffMs = now - date;
  const diffMin = Math.floor(diffMs / 60000);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);

  if (diffMin < 1) return "now";
  if (diffHr < 1) return `${diffMin}m`;
  if (diffDay < 1) return `${diffHr}h`;
  if (diffDay < 7) return `${diffDay}d`;
  return new Date(dateStr).toLocaleDateString();
}

export function ThreadRow({ thread, from, labelFriend = true }: { thread: any; /** Where Back returns to. */ from: string; labelFriend?: boolean }) {
  const isTwin = thread.type === "ai_twin_interview";
  const unread = thread.unreadCount > 0;
  const threadHref = `${thread.href}${thread.href.includes("?") ? "&" : "?"}from=${from}`;
  return (
    <Link href={threadHref}>
      <div
        className="vf-press flex items-center gap-3.5 px-2 py-3 cursor-pointer rounded-[16px] hover:bg-vf-surface transition-colors duration-150"
        data-testid={`card-thread-${thread.id}`}
      >
        <span className="relative shrink-0">
          <VfAvatar size={52} name={thread.name} seed={thread.partnerId || thread.id} src={thread.avatar ?? undefined} />
          {isTwin && (
            <span
              className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-vf-ink flex items-center justify-center"
              aria-label="Twin conversation"
            >
              <TwinGlyph size={14} className="text-vf-mint" />
            </span>
          )}
        </span>

        <div className="flex-1 min-w-0">
          <div className="flex items-baseline justify-between gap-2">
            <span className="flex items-baseline gap-2 min-w-0">
              <span className={`font-display text-[18px] leading-tight truncate ${unread ? "text-vf-text" : "text-vf-soft"}`}>{thread.name}</span>
              {labelFriend && thread.kind === "friends" && (
                <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.12em] text-vf-mint" data-testid={`label-friend-${thread.id}`}>Friend</span>
              )}
            </span>
            {thread.lastMessageAt && (
              <span className={`font-mono text-[11px] shrink-0 ${unread ? "text-vf-ember" : "text-vf-faint"}`}>
                {formatRelativeTime(thread.lastMessageAt)}
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 mt-0.5">
            <p className={`text-[14px] truncate ${unread ? "text-vf-text font-medium" : "text-vf-muted"}`}>
              {thread.lastMessage || "No messages yet"}
            </p>
            {unread && (
              <span
                className="shrink-0 font-mono text-[10.5px] rounded-full px-1.5 min-w-[20px] h-5 inline-flex items-center justify-center bg-vf-ember text-vf-ink"
                data-testid={`badge-unread-${thread.id}`}
              >
                {thread.unreadCount}
              </span>
            )}
          </div>
        </div>
      </div>
    </Link>
  );
}

export function ThreadRowsSkeleton() {
  return (
    <div className="flex flex-col gap-2.5" aria-busy="true" aria-label="Loading chats">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-3 p-3">
          <VfSkeleton className="w-12 h-12 rounded-full" />
          <div className="flex-1 space-y-2">
            <VfSkeleton className="h-4 w-1/3" />
            <VfSkeleton className="h-3 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  );
}
