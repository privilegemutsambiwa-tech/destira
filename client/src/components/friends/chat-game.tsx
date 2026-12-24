// Five questions for two, inside a friends' chat: the card in the
// conversation, the sheet you answer in, and where you agreed.
import { useState } from "react";
import { Check } from "lucide-react";
import { VfButton, VfSheet } from "@/components/ui-vf";
import { useAnswerGame, useStartGame } from "@/hooks/use-chats";
import { gameVerdict, sameAnswers, type ChatGameView } from "@shared/chats";

function Answering({ game, matchId, other, onDone }: { game: ChatGameView; matchId: number; other: string; onDone: () => void }) {
  const save = useAnswerGame(matchId);
  const [picks, setPicks] = useState<number[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const at = Math.min(picks.length, game.questions.length - 1);
  const q = game.questions[at];
  const send = (answers: number[]) => {
    setFailed(null);
    save.mutate({ id: game.id, answers }, { onSuccess: (g) => { if (!g.theirs) onDone(); }, onError: (e: Error) => setFailed(e.message) });
  };
  const pick = (i: number) => {
    const next = [...picks.slice(0, at), i];
    setPicks(next);
    if (next.length === game.questions.length) send(next);
  };
  return (
    <div data-testid="game-answering">
      <div className="flex gap-1.5" role="img" aria-label={`Question ${at + 1} of ${game.questions.length}`}>
        {game.questions.map((_, i) => <span key={i} className={`h-1 flex-1 rounded-full ${i <= at ? "bg-vf-ember" : "bg-vf-line"}`} />)}
      </div>
      <p className="mt-6 min-h-[56px] text-[20px] leading-[28px] font-medium text-vf-text text-balance" aria-live="polite">{q.text}</p>
      <div className="mt-4 flex flex-col gap-2">
        {q.choices.map((c, i) => (
          <button key={`${at}-${c}`} type="button" disabled={save.isPending} onClick={() => pick(i)} data-testid={`game-choice-${i}`}
            className={`vf-press min-h-[52px] px-4 rounded-[14px] border text-left text-[16px] text-vf-text ${picks[at] === i ? "border-vf-ember bg-vf-ember/[0.1]" : "border-vf-line"}`}>{c}</button>
        ))}
      </div>
      {failed ? (
        <div className="mt-4 flex items-center justify-between gap-3">
          <p role="alert" className="text-[14px] text-[color:var(--vf-danger)]">{failed}</p>
          <VfButton size="sm" variant="secondary" loading={save.isPending} onClick={() => send(picks)}>Try again</VfButton>
        </div>
      ) : (
        <div className="mt-4 min-h-[44px] flex items-center justify-between text-[13.5px] text-vf-faint">
          <span>{other} sees your answers once you've both finished.</span>
          {at > 0 && !save.isPending && <button type="button" onClick={() => setPicks(picks.slice(0, -1))} className="min-h-[44px] pl-4 text-vf-muted">Back</button>}
        </div>
      )}
    </div>
  );
}

function Results({ game, other }: { game: ChatGameView; other: string }) {
  return (
    <ul className="divide-y divide-vf-line" data-testid="game-results">
      {game.questions.map((q, i) => {
        const mine = q.choices[game.mine![i]];
        const theirs = q.choices[game.theirs![i]];
        return (
          <li key={q.text} className="py-3.5 first:pt-0">
            <p className="text-[14px] text-vf-muted">{q.text}</p>
            {mine === theirs ? (
              <p className="mt-1 flex items-center gap-2 text-[16px] font-medium text-vf-text"><Check className="w-4 h-4 text-vf-ember shrink-0" aria-hidden="true" /> Both: {mine}</p>
            ) : (
              <p className="mt-1 text-[16px] text-vf-text">You: {mine}<br />{other}: {theirs}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function GameCard({ game, matchId, other, newest }: { game: ChatGameView; matchId: number; other: string; /** The chat's latest game: the only one that offers another. */ newest: boolean }) {
  const [open, setOpen] = useState(false);
  const again = useStartGame(matchId);
  const done = !!game.mine && !!game.theirs;
  const same = done ? sameAnswers(game.mine!, game.theirs!) : 0;
  return (
    <div className="w-[264px] max-w-full rounded-[20px] border border-vf-line bg-vf-surface p-4" data-testid={`game-${game.id}`}>
      {done ? (
        <>
          <p className="text-[13.5px] text-vf-muted">You agreed on</p>
          <p className="text-[26px] leading-[32px] font-medium text-vf-text">{same} of {game.questions.length}</p>
          <p className="mt-0.5 text-[15px] text-vf-text">{gameVerdict(same)}</p>
        </>
      ) : (
        <>
          <p className="text-[16.5px] font-medium text-vf-text">Five questions for two</p>
          <p className="mt-0.5 text-[14px] text-vf-muted">{game.mine ? `You're done. Waiting for ${other}.` : game.theirsIn ? `${other} has answered. Your turn.` : "Answer alone, then see where you agree."}</p>
        </>
      )}
      {!(game.mine && !done) && (
        <div className="mt-3.5 flex gap-2">
          <VfButton size="sm" variant={done ? "secondary" : "primary"} fullWidth onClick={() => setOpen(true)} data-testid={`button-game-${game.id}`}>{done ? "See answers" : "Answer"}</VfButton>
          {done && newest && <VfButton size="sm" variant="secondary" fullWidth loading={again.isPending} onClick={() => again.mutate()} data-testid="button-game-again">Play again</VfButton>}
        </div>
      )}
      <VfSheet open={open} onOpenChange={setOpen} title={done ? `You and ${other}` : "Five questions"} data-testid="sheet-game">
        {done ? <Results game={game} other={other} /> : <Answering game={game} matchId={matchId} other={other} onDone={() => setOpen(false)} />}
      </VfSheet>
    </div>
  );
}
