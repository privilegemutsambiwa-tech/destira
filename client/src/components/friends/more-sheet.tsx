// The "..." on a post or a person: delete your own, report or block anyone else's.
import { useState } from "react";
import { VfButton, VfSheet } from "@/components/ui-vf";
import { useToast } from "@/hooks/use-toast";
import { friendsApi, useDeletePost, useForgetPerson } from "@/hooks/use-friends";
import { POST_REPORT_REASONS, type FriendPerson } from "@shared/friends-feed";

export interface MoreSubject {
  type: "friend_post" | "friend_comment" | "friend_wave" | "friend_page" | "board_plan" | "fireside" | "fireside_line";
  /** The post, reply or wave; for a page, whose it is; for a Fireside group, the group. */
  id: number | string;
  isMine: boolean;
  person: Pick<FriendPerson, "userId" | "name">;
  /** Replies only: take it off the post (it's mine, or it's on my post). */
  onRemove?: () => void;
  /** My own post, while it can still change. */
  onEdit?: () => void;
  /** A post that can become a plan: mine, or a friend's. */
  onPlan?: () => void;
}

const NOUN = { friend_post: "post", friend_comment: "reply", friend_wave: "wave", friend_page: "page", board_plan: "plan", fireside: "Fireside group", fireside_line: "message" } as const;

export function MoreSheet({ open, onOpenChange, subject, onGone }: { open: boolean; onOpenChange: (o: boolean) => void; subject: MoreSubject; onGone?: () => void }) {
  const { toast } = useToast();
  const forget = useForgetPerson();
  const del = useDeletePost();
  const [step, setStep] = useState<"menu" | "report" | "block">("menu");
  const [busy, setBusy] = useState(false);
  const { person, type, onRemove, onEdit, onPlan } = subject;
  const change = (o: boolean) => { onOpenChange(o); if (!o) setTimeout(() => setStep("menu"), 250); };

  const act = async (fn: () => Promise<unknown>, title: string, description?: string) => {
    setBusy(true);
    try {
      await fn();
      change(false);
      forget(person.userId);
      toast({ title, description });
      onGone?.();
    } catch (e: any) {
      toast({ title: e.message });
    } finally {
      setBusy(false);
    }
  };
  const report = (r: (typeof POST_REPORT_REASONS)[number]) =>
    act(() => friendsApi("POST", `/api/users/${person.userId}/report`, {
      category: r.value, reason: `Friends ${NOUN[type]}: ${r.label}`, evidence: [{ type, id: subject.id }],
    }), "Reported. Thank you.", `Our team will look. You won't see ${person.name} any more.`);
  const block = () => act(() => friendsApi("POST", `/api/users/block/${person.userId}`), `${person.name} is blocked`, "You won't see each other. Undo it any time in Settings.");

  const title = subject.isMine ? `Your ${NOUN[type]}` : step === "report" ? "What's wrong?" : step === "block" ? `Block ${person.name}?` : person.name;
  const row = "w-full min-h-[52px] text-left text-[16px] text-vf-text border-b border-vf-line last:border-0 disabled:opacity-50";
  return (
    <VfSheet open={open} onOpenChange={change} title={title} data-testid="sheet-friends-more">
      {subject.isMine && onRemove ? (
        <VfButton variant="destructive" fullWidth onClick={() => { change(false); onRemove(); }} data-testid="button-delete-reply">Delete reply</VfButton>
      ) : subject.isMine ? (
        <>
          {onPlan && <VfButton variant="secondary" fullWidth className="mb-2.5" onClick={() => { change(false); onPlan(); }} data-testid="button-post-plan">Make it a plan</VfButton>}
          {onEdit && <VfButton variant="secondary" fullWidth className="mb-2.5" onClick={() => { change(false); onEdit(); }} data-testid="button-edit-post">Edit post</VfButton>}
          <p className="vf-small text-vf-muted mt-3 mb-4">Deleting it removes everything in it, and its replies. It can't be undone.</p>
          <VfButton variant="destructive" fullWidth loading={del.isPending} data-testid="button-delete-post"
            onClick={() => del.mutate(Number(subject.id), { onSuccess: () => { change(false); onGone?.(); } })}>
            Delete post
          </VfButton>
        </>
      ) : step === "menu" ? (
        <div>
          {onPlan && <button type="button" className={row} onClick={() => { change(false); onPlan(); }} data-testid="button-post-plan">Make it a plan</button>}
          {onRemove && (
            <button type="button" className={row} onClick={() => { change(false); onRemove(); }} data-testid="button-remove-reply">Remove from my post</button>
          )}
          <button type="button" className={row} onClick={() => setStep("report")} data-testid="button-report">
            {type === "friend_page" || type === "fireside" ? `Report ${person.name}` : `Report this ${NOUN[type]}`}
          </button>
          <button type="button" className={row} onClick={() => setStep("block")} data-testid="button-block">Block {person.name}</button>
        </div>
      ) : step === "report" ? (
        <div>
          <p className="vf-small text-vf-muted mb-1">{person.name} won't know it was you. They'll be blocked too.</p>
          {POST_REPORT_REASONS.map((r) => (
            <button key={r.value} type="button" disabled={busy} className={row} onClick={() => report(r)} data-testid={`report-${r.value}`}>{r.label}</button>
          ))}
        </div>
      ) : (
        <>
          <p className="vf-small text-vf-muted mb-4">You won't see each other anywhere on Destira, and {person.name} won't be told.</p>
          <VfButton variant="destructive" fullWidth loading={busy} onClick={block} data-testid="button-confirm-block">Block</VfButton>
        </>
      )}
    </VfSheet>
  );
}
