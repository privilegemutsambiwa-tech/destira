// "Ask the room": one tap puts a Would You Rather in the chat, as a poll.
import { useEffect, useState } from "react";
import { VfButton, VfSheet, VfSkeleton } from "@/components/ui-vf";
import { useCreatePoll } from "@/hooks/use-interactions";
import { useToast } from "@/hooks/use-toast";
import { fetchAskIdea } from "@/lib/room-games";

export function AskRoomSheet({ groupId, open, onOpenChange, onAsked }: { groupId: number; open: boolean; onOpenChange: (v: boolean) => void; onAsked: () => void }) {
  const [idea, setIdea] = useState<{ a: string; b: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const post = useCreatePoll(groupId);
  const { toast } = useToast();
  const load = () => {
    setLoading(true);
    setFailed(false);
    fetchAskIdea(groupId).then(setIdea, () => setFailed(true)).finally(() => setLoading(false));
  };
  useEffect(() => {
    if (open) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const ask = async () => {
    if (!idea) return;
    try {
      await post.mutateAsync({ question: "Would you rather", options: [idea.a, idea.b], allowMultiple: false });
      onOpenChange(false);
      onAsked();
    } catch {
      toast({ title: "Couldn't post that. Try again.", variant: "destructive" });
    }
  };
  return (
    <VfSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Ask the room"
      description="Goes in the chat as a poll. People answer when they like."
      data-testid="sheet-ask-room"
      footer={
        <div className="flex gap-3">
          <VfButton variant="secondary" className="flex-1" onClick={load} disabled={loading || post.isPending} data-testid="button-another-idea">Another one</VfButton>
          <VfButton className="flex-1" onClick={ask} disabled={!idea || loading} loading={post.isPending} data-testid="button-ask-room">Post it</VfButton>
        </div>
      }
    >
      <div className="min-h-[148px] pt-2" aria-live="polite">
        {failed ? (
          <p className="text-[15px] text-vf-muted">Couldn't load a question. Tap Another one to try again.</p>
        ) : !idea ? (
          <VfSkeleton className="h-[120px]" />
        ) : (
          <>
            <p className="text-[14px] text-vf-muted">Would you rather</p>
            <p className="vf-h2 mt-1" data-testid="ask-a">{idea.a}</p>
            <p className="text-[14px] text-vf-muted my-1">or</p>
            <p className="vf-h2" data-testid="ask-b">{idea.b}</p>
          </>
        )}
      </div>
    </VfSheet>
  );
}
