// A wave with words: something of theirs, a few ready replies, or your own.
// Answering a wave is the same sheet with what they said at the top.
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { VfAvatar, VfButton, VfSheet } from "@/components/ui-vf";
import { VfSkeleton } from "@/components/ui-vf/basics";
import { useFriendPage, useWave, useWaved } from "@/hooks/use-friends";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { useToast } from "@/hooks/use-toast";
import { WAVE_BACK_REPLIES, WAVE_MAX, publicTextProblem, quickReplies, waveTopics, type FriendPerson, type WaveNote, type WaveTopic } from "@shared/friends-feed";

const sameTopic = (a: WaveTopic, b: WaveTopic) => a.kind === b.kind && String(a.id ?? "") === String(b.id ?? "");

/** What someone wrote in their wave. */
export function WaveWords({ wave, name }: { wave: WaveNote; name: string }) {
  return (
    <div>
      <p className="text-[17px] leading-[25px] text-vf-text break-words">{wave.body ?? `${name} waved.`}</p>
      {wave.about && <p className="mt-1 text-[13px] leading-[19px] text-vf-faint line-clamp-2 break-words">{wave.about}</p>}
    </div>
  );
}

export function WaveSheet({ open, onOpenChange, person, about }: { open: boolean; onOpenChange: (o: boolean) => void; person: Pick<FriendPerson, "userId" | "name">; about?: WaveTopic }) {
  const [, go] = useLocation();
  const { toast } = useToast();
  const keyboard = useKeyboardInset();
  const { data: page, isLoading } = useFriendPage(person.userId, open);
  const wave = useWave();
  const waved = useWaved();
  const [body, setBody] = useState("");
  const [picked, setPicked] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [chat, setChat] = useState<number | null>(null);
  useEffect(() => { if (open) { setBody(""); setPicked(0); setError(null); setChat(null); } }, [open]);

  const theirs = page?.wave ?? null;
  const found = page ? waveTopics(page) : [];
  const topics = (about ? [about, ...found.filter((t) => !sameTopic(t, about))] : found).slice(0, 5);
  const topic = theirs ? undefined : topics[picked];
  const replies = theirs ? WAVE_BACK_REPLIES : quickReplies(topic?.kind ?? null);

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o && chat != null) waved(person.userId);
  };
  const send = async () => {
    const problem = publicTextProblem(body);
    if (problem) return setError(problem);
    try {
      const out = await wave.mutateAsync({ userId: person.userId, body: body.trim() || undefined, about: topic });
      if (out.status === "friends" && out.matchId) return setChat(out.matchId);
      onOpenChange(false);
      waved(person.userId);
      toast({ title: `You waved at ${person.name}`, description: "When they wave back, your chat opens." });
    } catch (e: any) {
      setError(e.message); // What they wrote stays put.
    }
  };

  if (chat != null) {
    return (
      <VfSheet open={open} onOpenChange={close} title={`You and ${person.name} are friends`} data-testid="sheet-wave"
        footer={<VfButton fullWidth size="lg" onClick={() => { close(false); go(`/chat/${chat}`); }} data-testid="button-open-new-chat">Open your chat</VfButton>}>
        <div className="flex items-center gap-4 pb-2">
          <VfAvatar size={64} src={page?.person.photoUrl} name={person.name} seed={person.userId} />
          <p className="vf-body text-vf-muted">{theirs?.body || body ? "What you said to each other is already in there." : "Say what you're up to this weekend."}</p>
        </div>
      </VfSheet>
    );
  }
  return (
    <VfSheet open={open} onOpenChange={close} title={theirs ? `${person.name} waved at you` : `Wave at ${person.name}`} data-testid="sheet-wave"
      className={keyboard ? "max-sm:!bottom-[var(--kb)] max-sm:!max-h-[calc(100dvh-var(--kb)-12px)]" : undefined}
      style={{ "--kb": `${keyboard}px` } as React.CSSProperties}
      footer={
        <VfButton fullWidth size="lg" loading={wave.isPending} disabled={isLoading && !about} onClick={send} data-testid="button-send-wave">
          {theirs ? "Wave back" : body.trim() ? "Send wave" : "Just wave"}
        </VfButton>
      }>
      {theirs ? <WaveWords wave={theirs} name={person.name} />
        : isLoading && !about ? <VfSkeleton className="h-[72px] rounded-[12px]" />
        : topic && (
          <>
            {topics.length > 1 && (
              <div className="-mx-6 px-6 mb-1 flex gap-5 overflow-x-auto scrollbar-hide" role="radiogroup" aria-label="What to answer">
                {topics.map((t, i) => (
                  <button key={`${t.kind}-${t.id ?? ""}`} type="button" role="radio" aria-checked={i === picked} onClick={() => setPicked(i)} data-testid={`wave-topic-${i}`}
                    className={`shrink-0 h-11 text-[14px] whitespace-nowrap border-b-2 ${i === picked ? "text-vf-text font-medium border-vf-ember" : "text-vf-muted border-transparent"}`}>
                    {t.label}
                  </button>
                ))}
              </div>
            )}
            <div className="py-3 min-h-[72px] flex items-center" data-testid="wave-about">
              {topic.photo ? <img src={topic.photo} alt={`${person.name}'s photo`} className="h-[132px] max-w-full rounded-[14px] object-cover" />
                : <p className="text-[20px] leading-[28px] text-vf-text break-words line-clamp-4">{topics.length === 1 && <span className="block text-[13px] leading-[20px] text-vf-faint">{topic.label}</span>}{topic.text}</p>}
            </div>
          </>
        )}
      <div className="mt-3 rounded-[14px] border border-vf-line focus-within:border-vf-text/30 px-4 py-3">
        <textarea value={body} rows={2} maxLength={WAVE_MAX} aria-label={`Your words to ${person.name}`} placeholder="Say something back, or just wave"
          onChange={(e) => { setBody(e.target.value.slice(0, WAVE_MAX)); setError(null); }}
          className="block w-full resize-none bg-transparent text-[16px] leading-[24px] text-vf-text placeholder:text-vf-faint outline-none" data-testid="input-wave" />
        {WAVE_MAX - body.length <= 30 && <span className="block text-right vf-figure text-[12px] text-vf-faint">{WAVE_MAX - body.length}</span>}
      </div>
      {error && <p role="alert" className="mt-2 text-[14px] text-[color:var(--vf-danger)]" data-testid="text-wave-error">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {replies.map((r) => (
          <button key={r} type="button" onClick={() => { setBody(r); setError(null); }} data-testid="quick-reply"
            className="vf-press min-h-[40px] px-3.5 rounded-full bg-[var(--vf-elevated)] text-[14px] text-vf-text">
            {r}
          </button>
        ))}
      </div>
    </VfSheet>
  );
}
