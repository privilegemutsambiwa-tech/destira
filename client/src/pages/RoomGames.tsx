// A room's games page: the table that's on, today's five, the six games, a
// question for the chat, the week's board and what's planned.
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { backTo } from "@/lib/back";
import { CalendarCheck2, ChevronRight, MessageCircleQuestion } from "lucide-react";
import { AskRoomSheet } from "@/components/games/ask-room-sheet";
import { Board, GameFrame, GameList } from "@/components/games/parts";
import { GameNightsSection } from "@/components/game-nights";
import { ListSkeleton, VfButton } from "@/components/ui-vf";
import { useAuth } from "@/hooks/use-auth";
import { useGroup } from "@/hooks/use-interactions";
import { useToast } from "@/hooks/use-toast";
import { haptic } from "@/lib/haptics";
import { GameError, useGamesHub, useOpenTable } from "@/lib/room-games";
import { gameName, type DailyQuizView, type RoomGameKind } from "@shared/room-games";

function dailyLine(d: DailyQuizView): string {
  const streak = d.streak > 1 ? ` ${d.streak} days in a row.` : "";
  if (d.done) return `You got ${d.marks.filter(Boolean).length} of ${d.total}.${streak} New ones at midnight.`;
  if (d.answered > 0) return `${d.total - d.answered} questions left.`;
  return `Five questions, one try a day.${streak}`;
}

export default function RoomGames({ params }: { params?: { groupId?: string } }) {
  const groupId = Number(params?.groupId);
  const [, setLocation] = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();
  const { data: group } = useGroup(groupId);
  const { data: hub, error, refetch } = useGamesHub(groupId, Number.isFinite(groupId));
  const open = useOpenTable(groupId);
  const [starting, setStarting] = useState<RoomGameKind | null>(null);
  const [asking, setAsking] = useState(false);
  const room = `/lounge/group/${groupId}`;

  // Someone who opens this from a link goes to the room first, to join.
  const outsider = group?.isMember === false || (error instanceof GameError && error.status === 403);
  useEffect(() => {
    if (outsider) setLocation(room, { replace: true });
  }, [outsider, room, setLocation]);

  const table = hub?.table?.open ? hub.table : null;
  // A table nobody is at is only a table; you can start any game on it.
  const on = table && table.playing > 0 ? table : null;
  const pick = async (kind: RoomGameKind) => {
    haptic.tick();
    if (on) {
      toast({ title: `${gameName(on.kind)} is on now. Pick the next game at the table.` });
      setLocation(`${room}/games/${on.id}`);
      return;
    }
    setStarting(kind);
    try {
      const { id } = await open.mutateAsync(kind);
      setLocation(`${room}/games/${id}`);
    } catch (e: any) {
      setStarting(null);
      toast({ title: e?.message || "Couldn't start that. Try again.", variant: "destructive" });
    }
  };

  return (
    <GameFrame
      back={() => backTo(room)}
      backLabel="Back to the chat"
      eyebrow={group?.name || "Room"}
      title="Games"
      right={hub && <span className="pr-2 text-[14px] text-vf-muted shrink-0" data-testid="here-now">{hub.hereNow === 1 ? "Just you here" : `${hub.hereNow} here now`}</span>}
      testId="room-games"
    >
      {!hub && error && !outsider ? (
        <div className="py-16 text-center">
          <p className="text-[16px]">Couldn't load the games.</p>
          <VfButton variant="secondary" className="mt-4" onClick={() => void refetch()}>Try again</VfButton>
        </div>
      ) : !hub ? (
        <div className="py-6"><ListSkeleton /></div>
      ) : (
        <div className="pb-12">
          {on && (
            <div className="flex items-center gap-4 py-5 border-b border-vf-line" data-testid="live-table">
              <div className="flex-1 min-w-0">
                <p className="vf-h2">{gameName(on.kind)}</p>
                <p className="mt-1 text-[14px] text-vf-muted">{on.status} · {on.playing} playing</p>
              </div>
              <VfButton onClick={() => setLocation(`${room}/games/${on.id}`)} data-testid="button-join-table">Join</VfButton>
            </div>
          )}
          <button
            type="button"
            onClick={() => setLocation(`${room}/games/daily`)}
            className="vf-press w-full flex items-start gap-4 py-5 text-left border-b border-vf-line"
            data-testid="row-daily"
          >
            <CalendarCheck2 className="w-[22px] h-[22px] mt-0.5 shrink-0 text-vf-ember" strokeWidth={1.75} aria-hidden="true" />
            <span className="flex-1 min-w-0">
              <span className="block text-[16px] leading-6 font-semibold">Today's five</span>
              <span className="block text-[14px] leading-5 text-vf-muted">{dailyLine(hub.daily)}</span>
            </span>
            <ChevronRight className="w-5 h-5 mt-0.5 shrink-0 text-vf-faint" aria-hidden="true" />
          </button>

          <h2 className="vf-h3 mt-8">Play together</h2>
          {hub.cantPlay && <p className="mt-1 text-[14px] text-vf-muted" data-testid="cant-play">{hub.cantPlay}.</p>}
          <GameList onPick={pick} busy={starting} disabled={!!hub.cantPlay && !on} />

          <button
            type="button"
            onClick={() => setAsking(true)}
            disabled={!!hub.cantPlay}
            className="vf-press w-full flex items-start gap-4 py-5 text-left border-y border-vf-line disabled:opacity-50"
            data-testid="row-ask-room"
          >
            <MessageCircleQuestion className="w-[22px] h-[22px] mt-0.5 shrink-0 text-vf-muted" strokeWidth={1.75} aria-hidden="true" />
            <span className="flex-1 min-w-0">
              <span className="block text-[16px] leading-6 font-semibold">Ask the room</span>
              <span className="block text-[14px] leading-5 text-vf-muted">Nobody around? Leave a question in the chat.</span>
            </span>
            <ChevronRight className="w-5 h-5 mt-0.5 shrink-0 text-vf-faint" aria-hidden="true" />
          </button>

          {hub.week.length > 0 && (
            <section className="mt-8">
              <h2 className="vf-h3">Most points this week</h2>
              <Board rows={hub.week} me={user?.id} testId="week-board" />
            </section>
          )}
          <GameNightsSection groupId={groupId} />
        </div>
      )}
      <AskRoomSheet groupId={groupId} open={asking} onOpenChange={setAsking} onAsked={() => backTo(room)} />
    </GameFrame>
  );
}
