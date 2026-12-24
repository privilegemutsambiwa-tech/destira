// Change the words of a post while it's still fresh.
import { useEffect, useState } from "react";
import { VfButton, VfSheet } from "@/components/ui-vf";
import { useEditPost } from "@/hooks/use-friends";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { POST_EDIT_MINUTES, POST_MAX, publicTextProblem, type FriendPostView } from "@shared/friends-feed";

export function EditPost({ post, open, onOpenChange }: { post: FriendPostView; open: boolean; onOpenChange: (o: boolean) => void }) {
  const edit = useEditPost();
  const keyboard = useKeyboardInset();
  const [body, setBody] = useState(post.body);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setBody(post.body); setError(null); } }, [open, post.body]);
  const save = async () => {
    const problem = publicTextProblem(body);
    if (problem) return setError(problem);
    try {
      await edit.mutateAsync({ id: post.id, body });
      onOpenChange(false);
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <VfSheet open={open} onOpenChange={onOpenChange} title="Edit post" data-testid="sheet-edit-post"
      className={keyboard ? "max-sm:!bottom-[var(--kb)] max-sm:!max-h-[calc(100dvh-var(--kb)-12px)]" : undefined}
      style={{ "--kb": `${keyboard}px` } as React.CSSProperties}
      footer={<VfButton fullWidth size="lg" disabled={body.trim() === post.body} loading={edit.isPending} onClick={save} data-testid="button-save-post">Save</VfButton>}>
      <textarea autoFocus rows={5} value={body} onChange={(e) => { setBody(e.target.value.slice(0, POST_MAX)); setError(null); }} aria-label="Your post"
        className="w-full resize-none bg-transparent text-[17px] leading-[26px] text-vf-text outline-none" data-testid="input-edit-post" />
      {error ? <p role="alert" className="text-[14px] text-[color:var(--vf-danger)]">{error}</p>
        : <p className="text-[13px] text-vf-faint">You can change a post for {POST_EDIT_MINUTES} minutes. It will say Edited.</p>}
    </VfSheet>
  );
}
