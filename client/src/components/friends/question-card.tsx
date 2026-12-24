// The question of the day: pick first, then see how everyone else answered
// and who picked the same as you. Once answered, it's one line on later visits.
import { useRef, useState } from "react";
import { Check, ChevronDown, Share2 } from "lucide-react";
import { Link } from "wouter";
import { VfAvatar, VfButton, VfSkeleton } from "@/components/ui-vf";
import { useAnswerQuestion, useFriendQuestion } from "@/hooks/use-friends";
import { useToast } from "@/hooks/use-toast";
import { isNativeApp, nativeShareLink } from "@/lib/native";
import { PERCENT_FROM, splitLabel, type QuestionView } from "@shared/friends-feed";
import { PersonName, WaveButton } from "./bits";

const SHARE_URL = "https://destira.date/?utm_source=share&utm_campaign=friends-question";

async function shareQuestion(q: QuestionView): Promise<void> {
  const text = `${q.text}\n${q.choices.map((c) => `- ${c}`).join("\n")}\nWhat's yours? Answer on Destira:`;
  if (isNativeApp()) return void (await nativeShareLink("Question of the day", text, SHARE_URL));
  if (navigator.share) {
    try { return await navigator.share({ text, url: SHARE_URL }); } catch (e: any) { if (e?.name === "AbortError") return; }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${SHARE_URL}`)}`, "_blank", "noopener");
}

export function QuestionCard({ onSayWhy }: { onSayWhy: (about: { text: string; answer: string }) => void }) {
  const { data: q, isError, refetch } = useFriendQuestion();
  const answer = useAnswerQuestion();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  // Which day's answer was already in when this screen opened: that one starts small.
  const before = useRef<string | null>(null);
  if (q && before.current === null) before.current = q.mine != null ? q.day : "";

  if (isError) {
    return (
      <section>
        <p className="vf-small text-vf-muted">Today's question didn't load.</p>
        <VfButton size="sm" variant="secondary" className="mt-3" onClick={() => refetch()}>Try again</VfButton>
      </section>
    );
  }
  if (!q) return <VfSkeleton className="h-[260px] rounded-[16px]" />;

  // The tap shows at once; the numbers follow from the server.
  const mine = answer.isPending ? answer.variables.choice : q.mine;
  const total = q.counts?.reduce((a, b) => a + b, 0) ?? 0;
  const done = q.counts != null;

  if (done && !open && before.current === q.day) {
    return (
      <section data-testid="friends-question">
        <button type="button" onClick={() => setOpen(true)} aria-expanded={false} className="w-full min-h-[56px] py-2 flex items-center gap-3 text-left" data-testid="button-open-question">
          <span className="flex-1 min-w-0">
            <span className="block truncate text-[15px] text-vf-text">{q.text}</span>
            <span className="block text-[13.5px] text-vf-muted">You said {q.choices[q.mine!]}. {total > 1 ? `So did ${splitLabel(q.counts![q.mine!] - (total < PERCENT_FROM ? 1 : 0), total)}${total < PERCENT_FROM ? ` of ${total - 1} others` : ""}.` : "You're the first to answer."}</span>
          </span>
          <ChevronDown className="w-5 h-5 text-vf-faint shrink-0" aria-hidden="true" />
        </button>
      </section>
    );
  }

  return (
    <section aria-labelledby="friends-question" data-testid="friends-question">
      <div className="flex items-center justify-between gap-3 min-h-[36px]">
        <p className="text-[13.5px] text-vf-muted">Question of the day</p>
        <button
          type="button"
          onClick={() => shareQuestion(q).catch(() => toast({ title: "Couldn't open sharing" }))}
          className="w-11 h-11 -mr-3 -my-2 inline-flex items-center justify-center rounded-full text-vf-muted hover:text-vf-text"
          aria-label="Share this question"
          data-testid="button-share-question"
        >
          <Share2 className="w-[18px] h-[18px]" />
        </button>
      </div>
      <h2 id="friends-question" className="vf-h1 text-vf-text mt-1 text-balance">{q.text}</h2>

      <div className="mt-4 flex flex-col gap-2" role="radiogroup" aria-labelledby="friends-question">
        {q.choices.map((c, i) => {
          const n = q.counts?.[i] ?? 0;
          const picked = mine === i;
          return (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={picked}
              disabled={answer.isPending}
              onClick={() => { if (q.mine !== i) answer.mutate({ day: q.day, choice: i }); }}
              className={`relative overflow-hidden min-h-[48px] rounded-[12px] border px-4 py-2.5 text-left flex items-center gap-3 transition-colors ${
                picked ? "border-vf-ember" : "border-vf-line hover:border-vf-text/25"
              }`}
              data-testid={`question-choice-${i}`}
            >
              {done && (
                <span
                  aria-hidden="true"
                  className={`absolute inset-y-0 left-0 transition-[width] duration-500 motion-reduce:transition-none ${picked ? "bg-vf-ember/[0.14]" : "bg-vf-text/[0.05]"}`}
                  style={{ width: `${total ? (n / total) * 100 : 0}%` }}
                />
              )}
              <span className="relative flex-1 text-[15px] text-vf-text">{c}</span>
              {picked && <Check className="relative w-4 h-4 text-vf-ember shrink-0" aria-hidden="true" />}
              {done && <span className="relative vf-figure text-[13px] text-vf-muted" data-testid={`question-count-${i}`}>{splitLabel(n, total)}</span>}
            </button>
          );
        })}
      </div>

      {!done && (
        <p className="text-[13px] text-vf-faint mt-3">
          Pick one to see what everyone said. People who pick the same will see you there.
        </p>
      )}

      {done && (
        <>
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-[13px] text-vf-faint">
              {total === 1 ? "You're the first to answer" : `${total} answers`}
            </span>
            <button
              type="button"
              onClick={() => onSayWhy({ text: q.text, answer: q.choices[q.mine!] })}
              className="min-h-[44px] -my-2 text-[14px] font-medium text-vf-ember"
              data-testid="button-say-why"
            >
              Say why
            </button>
          </div>
          {q.same.length > 0 && (
            <div className="mt-3 pt-4 border-t border-vf-line" data-testid="same-answer">
              <h3 className="text-[14px] font-medium text-vf-text">Picked the same as you</h3>
              <ul className="mt-1">
                {q.same.slice(0, 3).map((p) => (
                  <li key={p.userId} className="flex items-center gap-3 py-2">
                    <Link href={`/friends/u/${p.userId}`} className="flex items-center gap-3 flex-1 min-w-0" data-testid={`same-${p.userId}`}>
                      <VfAvatar size={36} src={p.photoUrl} name={p.name} seed={p.userId} />
                      <span className="min-w-0">
                        <PersonName person={p} className="text-[15px] text-vf-text max-w-full" />
                        {p.area && <span className="block text-[13px] text-vf-faint truncate">{p.area}</span>}
                      </span>
                    </Link>
                    <WaveButton person={p} relation="none" about={{ kind: "answer", id: q.day, label: "You both said", text: q.choices[q.mine!] }} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {q.yesterday && (
        <p className="mt-4 pt-3 border-t border-vf-line text-[13px] text-vf-faint" data-testid="question-yesterday">
          Yesterday: {q.yesterday.text} Most said <span className="text-vf-muted">{q.yesterday.top}</span> ({q.yesterday.count} of {q.yesterday.total}).
        </p>
      )}
    </section>
  );
}
