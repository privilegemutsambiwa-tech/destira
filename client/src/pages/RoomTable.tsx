// The room's table: sit down, play, play again. The server says which moment
// it is (shared/room-games.ts TablePhase); this shows it.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { backTo } from "@/lib/back";
import { Pause, WifiOff } from "lucide-react";
import { useEndGame } from "@/components/games/end-game";
import { Board, GameFrame, GameList, Players } from "@/components/games/parts";
import { CountIn, QuestionView, WriteThree } from "@/components/games/table-play";
import { IconButton, VfAvatar, VfButton, VfSheet, VfSkeleton } from "@/components/ui-vf";
import { useGroup } from "@/hooks/use-interactions";
import { useToast } from "@/hooks/use-toast";
import { LiveRegion } from "@/lib/a11y";
import { haptic } from "@/lib/haptics";
import { useLiveTable, type LiveTable } from "@/lib/room-games";
import { ROOM_GAMES, TABLE_REACTIONS, gameName, type RoomGameKind, type TableQuestion, type TableView } from "@shared/room-games";

export default function RoomTable({ params }: { params?: { groupId?: string; gameId?: string } }) {
  const groupId = Number(params?.groupId);
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { data: group } = useGroup(groupId);
  const { table: t, offset, offline, gone, move } = useLiveTable(Number(params?.gameId));
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState<"start" | "pause" | RoomGameKind | null>(null);
  const room = `/lounge/group/${groupId}`;
  const ending = useEndGame(groupId, () => backTo(room));

  useEffect(() => {
    if (gone === "notMember") setLocation(room, { replace: true });
  }, [gone, room, setLocation]);
  // Someone else pressed start while the list was open.
  const waiting = t?.phase === "lobby" || t?.phase === "end";
  useEffect(() => {
    if (!waiting) setChoosing(false);
  }, [waiting]);

  const onError = useCallback((e: any) => toast({ title: e?.message || "Something went wrong. Try again.", variant: "destructive" }), [toast]);
  const start = async () => {
    haptic.tick();
    setBusy("start");
    try { await move("start"); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  const hold = async (path: "pause" | "resume") => {
    haptic.tick();
    setBusy("pause");
    try { await move(path); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  const change = async (kind: RoomGameKind) => {
    setBusy(kind);
    try {
      await move("game", { kind });
      setChoosing(false);
    } catch (e) { onError(e); } finally { setBusy(null); }
  };

  const spoken = useMemo(() => (t ? speak(t) : ""), [t]);
  const back = () => backTo(room);

  if (gone === "closed") {
    return (
      <GameFrame back={back} backLabel="Back to the chat" eyebrow={group?.name || "Room"} title="Games" testId="table-closed">
        <div className="flex-1 flex flex-col justify-center items-center text-center pb-24">
          <h2 className="vf-h2">{t?.notice && t.phase === "closed" ? t.notice : "This game is over"}</h2>
          <p className="mt-2 text-[16px] text-vf-muted">Start a new one whenever you like.</p>
          <VfButton className="mt-6" onClick={() => setLocation(`${room}/games`, { replace: true })} data-testid="button-new-table">See the games</VfButton>
        </div>
      </GameFrame>
    );
  }
  if (!t) {
    return (
      <GameFrame back={back} backLabel="Back to the chat" eyebrow={group?.name || "Room"} title="Games" testId="table-loading">
        <div className="pt-6 space-y-4">
          {offline ? <Offline /> : <><VfSkeleton className="h-14" /><VfSkeleton className="h-10 w-2/3" /><VfSkeleton className="h-40" /></>}
        </div>
      </GameFrame>
    );
  }

  const info = ROOM_GAMES[t.kind];
  const here = t.players.filter((p) => p.here).length;
  const need = Math.max(0, info.minPlayers - here);
  const asking = t.phase === "ask" || t.phase === "show";
  const footer = t.paused ? (
    t.me.canResume
      ? <VfButton size="lg" fullWidth onClick={() => void hold("resume")} loading={busy === "pause"} data-testid="button-resume">Carry on</VfButton>
      : undefined
  ) : waiting ? (
    <div>
      <Reactions t={t} move={move} />
      <VfButton size="lg" fullWidth onClick={start} disabled={need > 0 || !t.me.seated} loading={busy === "start"} data-testid="button-start">
        {need > 0 ? `Needs ${need} more ${need === 1 ? "person" : "people"}` : t.phase === "end" ? "Play again" : "Start"}
      </VfButton>
      <VfButton variant="quiet" fullWidth className="mt-1" onClick={() => setChoosing(true)} disabled={!t.me.seated} data-testid="button-change-game">
        {t.phase === "end" ? "Play something else" : "Change the game"}
      </VfButton>
    </div>
  ) : asking ? <Reactions t={t} move={move} /> : undefined;

  return (
    <GameFrame
      back={back}
      backLabel="Back to the chat"
      eyebrow={asking ? <span className="tabular-nums" data-testid="progress">Question {t.round + 1} of {t.rounds}</span> : group?.name || "Room"}
      title={info.name}
      right={t.me.canRun && (
        <div className="flex items-center gap-1 shrink-0">
          {!waiting && !t.paused && (
            <IconButton label="Pause the game" onClick={() => void hold("pause")} disabled={busy === "pause"} data-testid="button-pause"><Pause className="w-5 h-5" /></IconButton>
          )}
          <VfButton size="sm" variant="secondary" className="h-11" onClick={() => ending.ask(t.id, t.players.filter((p) => p.here && p.id !== t.me.id).length)} loading={ending.busy} data-testid="button-end">End</VfButton>
        </div>
      )}
      footer={footer}
      testId="room-table"
    >
      <LiveRegion text={spoken} />
      {offline && <Offline />}
      {!t.me.seated && <p className="mt-3 text-[14px] text-vf-muted" data-testid="table-full">The table is full. You're watching until a seat frees up.</p>}
      {t.phase !== "end" && t.phase !== "lobby" && <Players players={t.players} me={t.me.id} scored={info.scored} asking={t.phase === "ask" || t.phase === "write"} />}
      {ending.sheet}
      {t.paused && (
        <div className="flex-1 flex flex-col justify-center pb-24" role="status" data-testid="paused">
          <h2 className="vf-h1">Paused</h2>
          <p className="mt-2 text-[16px] leading-6 text-vf-muted">
            {t.me.canResume ? "Everyone keeps their place and their score." : `${t.paused.by} paused the game. It carries on from here when they're ready.`}
          </p>
        </div>
      )}
      {t.phase === "lobby" && <Lobby t={t} />}
      {/* Out of sight while paused, not gone: nobody loses what they were typing. */}
      <div className={t.paused ? "hidden" : "contents"}>
        {t.phase === "write" && <WriteThree t={t} offset={offset} move={move} onError={onError} />}
        {t.phase === "count" && <CountIn t={t} offset={offset} />}
        {asking && t.question && <QuestionView key={t.round} t={t} offset={offset} move={move} onError={onError} />}
      </div>
      {t.phase === "end" && <TheEnd t={t} onMeet={(id) => setLocation(`${room}?member=${encodeURIComponent(id)}`)} />}
      <VfSheet open={choosing} onOpenChange={setChoosing} title="Pick a game" description="Everyone at the table moves with you." data-testid="sheet-pick-game">
        <GameList onPick={change} current={t.kind} busy={busy === "start" || busy === "pause" ? null : busy} />
      </VfSheet>
    </GameFrame>
  );
}

const Offline = () => (
  <p className="mt-3 flex items-center gap-2 text-[14px] text-vf-muted" role="status" data-testid="table-offline">
    <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" /> No connection. Your seat and score are kept.
  </p>
);

function Lobby({ t }: { t: TableView }) {
  const info = ROOM_GAMES[t.kind];
  const here = t.players.filter((p) => p.here);
  return (
    <div className="pt-8 pb-8" data-testid="lobby">
      <h2 className="vf-h1 text-balance">{info.how}</h2>
      <p className="mt-3 text-[16px] leading-6 text-vf-muted">{info.win}</p>
      {t.notice && <p className="mt-4 text-[16px] leading-6" role="status" data-testid="table-notice">{t.notice}</p>}
      <h3 className="vf-h3 mt-10">At the table</h3>
      <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3" data-testid="lobby-players">
        {here.map((p) => (
          <li key={p.id} className="flex items-center gap-3 min-w-0">
            <VfAvatar name={p.name} seed={p.id} size={36} />
            <span className="min-w-0 truncate text-[16px]">{p.id === t.me.id ? "You" : p.name}</span>
          </li>
        ))}
      </ul>
      {here.length < 2 && <p className="mt-4 text-[14px] leading-5 text-vf-muted">The room can see this table in the chat. People land here when they tap it.</p>}
    </div>
  );
}

function TheEnd({ t, onMeet }: { t: TableView; onMeet: (id: string) => void }) {
  const end = t.end;
  if (!end) return null;
  if (ROOM_GAMES[t.kind].scored) {
    const top = end.ranking.filter((r) => r.place === 1 && r.score > 0);
    const mine = end.ranking.find((r) => r.id === t.me.id);
    const iWon = top.some((r) => r.id === t.me.id);
    const line = end.ranking.length === 1 ? `${mine?.score ?? 0} points`
      : !top.length ? "Nobody scored"
        : top.length > 1 ? (iWon ? "You shared the win" : "It's a tie")
          : iWon ? "You won" : `${top[0].name} won`;
    return (
      <div className="pt-8 pb-8" data-testid="the-end">
        <h2 className="vf-h1" data-testid="end-headline">{line}</h2>
        {mine && !iWon && end.ranking.length > 1 && <p className="mt-2 text-[16px] text-vf-muted">You came {ordinal(mine.place)} with {mine.score}.</p>}
        {end.ranking.length > 1 && <div className="mt-4"><Board rows={end.ranking.map((r) => ({ ...r, points: r.score }))} me={t.me.id} testId="end-board" /></div>}
      </div>
    );
  }
  if (t.kind === "would_you_rather") {
    return (
      <div className="pt-8 pb-8" data-testid="the-end">
        {end.alike ? (
          <>
            <p className="text-[16px] text-vf-muted">Most like you</p>
            <div className="mt-3 flex items-center gap-4">
              <VfAvatar name={end.alike.name} seed={end.alike.id} size={56} />
              <div className="min-w-0">
                <h2 className="vf-h1 break-words" data-testid="end-headline">{end.alike.name}</h2>
              </div>
            </div>
            <p className="mt-4 text-[16px]">You picked the same side {end.alike.same} times out of {end.alike.of}.</p>
            <VfButton variant="secondary" className="mt-5" onClick={() => onMeet(end.alike!.id)} data-testid="button-meet">Say hello</VfButton>
          </>
        ) : (
          <>
            <h2 className="vf-h1" data-testid="end-headline">That's all of them</h2>
            <p className="mt-2 text-[16px] text-vf-muted">Answer at least three with someone else to see who's most like you.</p>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="pt-8 pb-8" data-testid="the-end">
      <h2 className="vf-h1" data-testid="end-headline">{end.titles.length ? "The room has spoken" : "No votes this time"}</h2>
      <ul className="mt-5 divide-y divide-[color:var(--vf-line)]" data-testid="end-titles">
        {end.titles.map((x) => (
          <li key={x.text} className="py-3.5">
            <span className="block text-[16px] font-semibold">{x.names.join(", ")}</span>
            <span className="block text-[14px] leading-5 text-vf-muted">Most likely to {x.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const ordinal = (n: number) => {
  const tail = n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${tail}`;
};

/** Five quick reactions, and who just sent one. */
function Reactions({ t, move }: { t: TableView; move: LiveTable["move"] }) {
  const last = t.reactions.slice(-3);
  const send = (r: string) => {
    haptic.tick();
    move("react", { r }).catch(() => {});
  };
  if (!t.me.seated || t.players.filter((p) => p.here).length < 2) return null;
  return (
    <div className="flex items-center gap-1 -mx-1 pb-1" data-testid="reactions">
      {TABLE_REACTIONS.map((r) => (
        <button key={r} type="button" onClick={() => send(r)} aria-label={`React ${r}`} className="vf-press w-11 h-11 shrink-0 rounded-full text-[20px] hover:bg-[var(--vf-elevated)]" data-testid={`react-${r}`}>{r}</button>
      ))}
      <span className="flex-1 min-w-0 text-right text-[14px] text-vf-muted truncate" data-testid="reaction-feed">
        {last.length > 0 && `${last[last.length - 1].name} ${last.map((x) => x.r).join("")}`}
      </span>
    </div>
  );
}

const ask = (q: TableQuestion): string => {
  switch (q.type) {
    case "choice": return `${q.text} ${q.options.join(", ")}`;
    case "sides": return `Would you rather ${q.a}, or ${q.b}?`;
    case "people": return `Who's most likely to ${q.text}`;
    case "word": return q.text;
    case "emoji": return `${q.category}: ${q.emoji}`;
    case "statements": return `${q.authorName}: ${q.statements.join(". ")}`;
  }
};
/** What a screen reader hears as the game moves on. */
function speak(t: TableView): string {
  if (t.paused) return "The game is paused.";
  if (t.phase === "count") return `${gameName(t.kind)} is starting.`;
  if (t.phase === "ask" && t.question) return `Question ${t.round + 1} of ${t.rounds}. ${ask(t.question)}`;
  if (t.phase === "end") return "The game is over.";
  return "";
}
