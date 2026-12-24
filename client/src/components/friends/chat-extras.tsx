// What a friends' chat has that a match's doesn't: starters made from what
// you share, and the plus button.
import { useState } from "react";
import { CalendarDays, Dices, ImagePlus, Mic, Plus, X, type LucideIcon } from "lucide-react";
import { IconButton, VfSheet } from "@/components/ui-vf";
import { useStarters } from "@/hooks/use-chats";

function Questions({ questions, onPick }: { questions: string[]; onPick: (text: string) => void }) {
  return (
    <ul className="border-y border-vf-line divide-y divide-vf-line text-left">
      {questions.map((q, i) => (
        <li key={q}><button type="button" onClick={() => onPick(q)} className="vf-press w-full min-h-[48px] py-3 text-left text-[15.5px] leading-[21px] text-vf-text" data-testid={`starter-${i}`}>{q}</button></li>
      ))}
    </ul>
  );
}

/** An empty chat: what you share, and three questions a tap puts in the box. */
export function EmptyStarters({ matchId, onPick }: { matchId: number; onPick: (text: string) => void }) {
  const { data } = useStarters(matchId, true);
  if (!data) return null;
  return (
    <div className="mt-6" data-testid="chat-starters">
      {data.shares.length > 0 && <ul className="mb-6 text-[15px] leading-[24px] text-vf-text">{data.shares.map((s) => <li key={s}>{s}</li>)}</ul>}
      <Questions questions={data.questions} onPick={onPick} />
    </div>
  );
}

/** The same questions above the box, for a chat that's gone quiet. */
export function HiStarters({ matchId, other, onPick, onClose }: { matchId: number; other: string; onPick: (text: string) => void; onClose: () => void }) {
  const { data } = useStarters(matchId, true);
  if (!data) return null;
  return (
    <div className="mb-2" data-testid="hi-starters">
      <div className="flex items-center justify-between">
        <h2 className="text-[14px] text-vf-muted">Something to ask {other}</h2>
        <IconButton label="Close" onClick={onClose} className="-mr-2"><X className="w-4 h-4" /></IconButton>
      </div>
      <Questions questions={data.questions} onPick={onPick} />
    </div>
  );
}

export function PlusMenu({ onPhoto, onVoice, onPlan, onGame, disabled }: { onPhoto: () => void; /** Left out where the phone can't record. */ onVoice?: () => void; onPlan: () => void; onGame: () => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const rows: { key: string; icon: LucideIcon; label: string; go: () => void }[] = [
    { key: "photo", icon: ImagePlus, label: "Photo", go: onPhoto },
    ...(onVoice ? [{ key: "voice", icon: Mic, label: "Voice note", go: onVoice }] : []),
    { key: "plan", icon: CalendarDays, label: "Make a plan", go: onPlan },
    { key: "game", icon: Dices, label: "Play five questions", go: onGame },
  ];
  return (
    <>
      <IconButton label="Add to this chat" onClick={() => setOpen(true)} disabled={disabled} data-testid="button-chat-plus"><Plus className="w-6 h-6" /></IconButton>
      <VfSheet open={open} onOpenChange={setOpen} title="Add to this chat" data-testid="sheet-chat-plus">
        <ul className="-mt-1 divide-y divide-vf-line">
          {rows.map((r) => (
            <li key={r.key}>
              {/* The action first: a phone only opens its photos straight from the tap. */}
              <button type="button" onClick={() => { r.go(); setOpen(false); }} className="w-full min-h-[56px] flex items-center gap-4 text-left text-[16px] text-vf-text" data-testid={`plus-${r.key}`}>
                <r.icon className="w-5 h-5 text-vf-muted" aria-hidden="true" />{r.label}
              </button>
            </li>
          ))}
        </ul>
      </VfSheet>
    </>
  );
}
