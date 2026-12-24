// Today's five: five questions, one try, at your own pace between them.
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { backTo } from "@/lib/back";
import { useQueryClient } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { AnswerRow, Board, Clock, GameFrame } from "@/components/games/parts";
import { VfButton, VfSkeleton } from "@/components/ui-vf";
import { useAuth } from "@/hooks/use-auth";
import { useGroup, useSendGroupMessage } from "@/hooks/use-interactions";
import { useToast } from "@/hooks/use-toast";
import { haptic } from "@/lib/haptics";
import { nextDailyQuestion, sendDailyAnswer, useDailyQuiz } from "@/lib/room-games";
import type { DailyAnswer, DailyQuestion } from "@shared/room-games";

export default function DailyQuiz({ params }: { params?: { groupId?: string } }) {
  const groupId = Number(params?.groupId);
  const [, setLocation] = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data: group } = useGroup(groupId);
  const quiz = useDailyQuiz(groupId);
  const say = useSendGroupMessage(groupId);
  const [q, setQ] = useState<(DailyQuestion & { offset: number }) | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [answer, setAnswer] = useState<DailyAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState(false);
  const sending = useRef(false);
  const d = quiz.data;
  const games = `/lounge/group/${groupId}/games`;

  const next = async () => {
    setBusy(true);
    try {
      const got = await nextDailyQuestion();
      sending.current = false;
      setPicked(null);
      setAnswer(null);
      setQ({ ...got, offset: got.now - Date.now() });
    } catch (e: any) {
      toast({ title: e?.message || "Couldn't load that. Try again.", variant: "destructive" });
      setQ(null);
      void quiz.refetch();
    } finally {
      setBusy(false);
    }
  };
  const send = async (choice: number) => {
    if (!q || sending.current) return;
    sending.current = true;
    setPicked(choice);
    try {
      const a = await sendDailyAnswer(q.index, choice);
      if (choice === a.correct) haptic.tick();
      setAnswer(a);
      void quiz.refetch();
      void qc.invalidateQueries({ queryKey: ["/api/groups", groupId, "play"] });
    } catch (e: any) {
      sending.current = false;
      setPicked(null);
      if (choice >= 0) toast({ title: e?.message || "No connection. Try again.", variant: "destructive" });
      else void next();
    }
  };
  const sendRef = useRef(send);
  sendRef.current = send;
  // Out of time counts as a miss, and shows the answer.
  useEffect(() => {
    if (!q || answer) return;
    const t = setTimeout(() => void sendRef.current(-1), Math.max(0, q.endsAt - Date.now() - q.offset) + 150);
    return () => clearTimeout(t);
  }, [q, answer]);

  const right = d?.marks.filter(Boolean).length ?? 0;
  const tell = async () => {
    if (!d) return;
    try {
      await say.mutateAsync({ content: `I got ${right} of ${d.total} on Today's five, ${d.points} points. Your turn: Games, then Today's five.`, contentType: "text" });
      setTold(true);
    } catch (e: any) {
      toast({ title: e?.message || "Couldn't post that. Try again.", variant: "destructive" });
    }
  };

  const playing = !!q;
  const last = answer?.done;
  const footer = playing
    ? <VfButton size="lg" fullWidth className={answer ? "" : "invisible"} loading={busy} onClick={() => (last ? setQ(null) : void next())} data-testid="button-daily-next">{last ? "See how you did" : "Next question"}</VfButton>
    : d?.done
      ? <VfButton size="lg" fullWidth variant={told ? "secondary" : "primary"} disabled={told} loading={say.isPending} onClick={tell} data-testid="button-daily-tell">{told ? "Posted in the chat" : "Tell the room"}</VfButton>
      : d ? <VfButton size="lg" fullWidth loading={busy} onClick={() => void next()} data-testid="button-daily-start">{d.answered ? "Carry on" : "Start"}</VfButton> : null;

  return (
    <GameFrame back={() => backTo(games)} backLabel="Back to games" eyebrow={group?.name || "Room"} title="Today's five" footer={footer} testId="daily-quiz">
      {playing ? (
        <div className="pt-6 pb-8">
          <p className="text-[14px] text-vf-muted mb-3" data-testid="daily-progress">Question {q.index + 1} of {q.total}</p>
          {answer ? <div className="h-6" /> : <Clock startsAt={q.startsAt} endsAt={q.endsAt} offset={q.offset} />}
          <h2 className="vf-h2 mt-6 min-h-[84px] text-balance" data-testid="daily-question">{q.text}</h2>
          <div className="mt-6 space-y-2.5">
            {q.options.map((o, i) => (
              <AnswerRow
                key={o}
                state={!answer ? (picked === i ? "mine" : "open") : i === answer.correct ? "right" : picked === i ? "wrong" : "plain"}
                disabled={picked !== null}
                onPick={answer ? undefined : () => void send(i)}
                testId={`daily-option-${i}`}
              >
                {o}
              </AnswerRow>
            ))}
          </div>
          <p className="mt-5 min-h-[24px] text-[16px]" role="status" data-testid="daily-verdict">
            {answer && (answer.points ? `Right. ${answer.points} points.` : picked === -1 ? `Time's up. It was ${q.options[answer.correct]}.` : `It was ${q.options[answer.correct]}.`)}
          </p>
        </div>
      ) : quiz.isError && !d ? (
        <div className="py-16 text-center">
          <p className="text-[16px]">Couldn't load today's quiz.</p>
          <VfButton variant="secondary" className="mt-4" onClick={() => void quiz.refetch()}>Try again</VfButton>
        </div>
      ) : !d ? (
        <div className="pt-8 space-y-4"><VfSkeleton className="h-10 w-2/3" /><VfSkeleton className="h-24" /></div>
      ) : (
        <div className="pt-8 pb-8">
          <h2 className="vf-h1" data-testid="daily-headline">{d.done ? `${right} of ${d.total}` : "Five questions, one try"}</h2>
          <p className="mt-2 text-[16px] leading-6 text-vf-muted">
            {d.done
              ? `${d.points} points.${d.streak > 1 ? ` ${d.streak} days in a row.` : ""} New questions at midnight.`
              : `Fifteen seconds each. Everyone on Destira gets the same five, and faster right answers score more.${d.streak > 0 ? ` You're on ${d.streak} ${d.streak === 1 ? "day" : "days"} in a row.` : ""}`}
          </p>
          {d.marks.length > 0 && (
            <ul className="mt-5 flex gap-2" aria-label="Your answers">
              {Array.from({ length: d.total }, (_, i) => d.marks[i]).map((m, i) => (
                <li key={i} className="w-10 h-10 rounded-[10px] border flex items-center justify-center"
                  style={{ borderColor: m === undefined ? "var(--vf-line)" : m ? "var(--vf-success)" : "var(--vf-danger)", color: m ? "var(--vf-success)" : "var(--vf-danger)" }}>
                  {m === true && <Check className="w-5 h-5" aria-label={`Question ${i + 1}: right`} />}
                  {m === false && <X className="w-5 h-5" aria-label={`Question ${i + 1}: wrong`} />}
                </li>
              ))}
            </ul>
          )}
          <section className="mt-8">
            <h3 className="vf-h3">{group?.name ? `${group.name} today` : "This room today"}</h3>
            {d.board.length ? <Board rows={d.board} me={user?.id} testId="daily-board" /> : <p className="mt-1 text-[15px] text-vf-muted">Nobody here has played yet. You'd be the first.</p>}
          </section>
        </div>
      )}
    </GameFrame>
  );
}
