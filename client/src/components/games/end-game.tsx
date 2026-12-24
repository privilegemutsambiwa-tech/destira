// Ending a game for everyone: asked once, unless you're the only one there.
import { useState } from "react";
import { VfButton, VfSheet } from "@/components/ui-vf";
import { useToast } from "@/hooks/use-toast";
import { useStopTable } from "@/lib/room-games";

/** `others`: how many people besides you are at the table. */
export function useEndGame(groupId: number, onEnded?: () => void) {
  const stop = useStopTable(groupId);
  const { toast } = useToast();
  const [asking, setAsking] = useState<number | null>(null);
  const end = async (id: number) => {
    try {
      await stop.mutateAsync(id);
      setAsking(null);
      onEnded?.();
    } catch (e: any) {
      toast({ title: e?.message || "Couldn't end it. Try again.", variant: "destructive" });
    }
  };
  const ask = (id: number, others: number) => (others > 0 ? setAsking(id) : void end(id));
  const sheet = (
    <VfSheet
      open={asking !== null}
      onOpenChange={(v) => { if (!v) setAsking(null); }}
      title="End the game?"
      description="It stops for everyone at the table, and the chat shows it as over."
      data-testid="sheet-end-game"
      footer={
        <div className="flex gap-3">
          <VfButton variant="secondary" className="flex-1" onClick={() => setAsking(null)}>Keep playing</VfButton>
          <VfButton variant="destructive" className="flex-1" loading={stop.isPending} onClick={() => asking !== null && void end(asking)} data-testid="button-confirm-end">End game</VfButton>
        </div>
      }
    />
  );
  return { ask, sheet, busy: stop.isPending };
}
