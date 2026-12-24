// Editing your own Friends page, one part at a time, where it sits.
import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { VfButton, VfSheet } from "@/components/ui-vf";
import { useSavePage } from "@/hooks/use-friends";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { useProfile, useUpdateProfile } from "@/hooks/use-profiles";
import { lookingForOf } from "@shared/friends";
import { LINE_MAX, PAGE_PROMPTS, PROMPT_MAX, UP_FOR, UP_FOR_MAX, publicTextProblem, type FriendPageView } from "@shared/friends-feed";
import { Chip } from "./bits";

interface EditProps { page: FriendPageView; open: boolean; onOpenChange: (o: boolean) => void }

/** Clear of the on-screen keyboard, for sheets you type in. */
function useAboveKeyboard() {
  const keyboard = useKeyboardInset();
  return {
    className: keyboard ? "max-sm:!bottom-[var(--kb)] max-sm:!max-h-[calc(100dvh-var(--kb)-12px)]" : undefined,
    style: { "--kb": `${keyboard}px` } as React.CSSProperties,
  };
}
const Problem = ({ text }: { text: string | null }) => (text ? <p role="alert" className="mt-2 text-[14px] text-[color:var(--vf-danger)]" data-testid="text-page-error">{text}</p> : null);
const FIELD = "w-full rounded-[14px] border border-vf-line bg-transparent px-4 text-[16px] leading-[24px] text-vf-text placeholder:text-vf-faint outline-none focus:border-vf-text/30";

function Check({ checked, onChange, title, note, testId }: { checked: boolean; onChange: (v: boolean) => void; title: string; note: string; testId: string }) {
  return (
    <label className="flex items-start gap-3 py-3.5 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 w-5 h-5 shrink-0 accent-[hsl(var(--vf-ember))]" data-testid={testId} />
      <span>
        <span className="block text-[15px] text-vf-text">{title}</span>
        <span className="block text-[13px] text-vf-muted mt-0.5">{note}</span>
      </span>
    </label>
  );
}

export function EditAbout({ page, open, onOpenChange }: EditProps) {
  const above = useAboveKeyboard();
  const { data: profile } = useProfile();
  const update = useUpdateProfile();
  const save = useSavePage();
  const dating = lookingForOf((profile as any)?.lookingFor) === "both";
  const [line, setLine] = useState("");
  const [taken, setTaken] = useState(false);
  const [hide, setHide] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setLine(page.line ?? ""); setTaken(page.taken); setHide(false); setError(null); } }, [open, page]);
  const submit = async () => {
    const problem = publicTextProblem(line);
    if (problem) return setError(problem);
    try {
      await save.mutateAsync({ line, taken });
      if (taken && hide && dating) await update.mutateAsync({ userId: page.person.userId, data: { lookingFor: "friends" } as any });
      onOpenChange(false);
    } catch (e: any) { setError(e.message); }
  };
  return (
    <VfSheet open={open} onOpenChange={onOpenChange} title="About you" data-testid="sheet-edit-friend-page" {...above}
      footer={<VfButton fullWidth size="lg" loading={save.isPending || update.isPending} onClick={submit} data-testid="button-save-friend-page">Save</VfButton>}>
      <label className="block text-[14px] text-vf-muted" htmlFor="friend-line">A line about you</label>
      <input id="friend-line" value={line} onChange={(e) => { setLine(e.target.value.slice(0, LINE_MAX)); setError(null); }} placeholder="Always down for a road trip" className={`mt-1.5 h-12 ${FIELD}`} data-testid="input-friend-line" />
      <Problem text={error} />
      <div className="mt-3 divide-y divide-vf-line">
        <Check checked={taken} onChange={setTaken} title="I'm in a relationship" note="Shows on your page, so everyone knows you're just here for friends." testId="check-taken" />
        {taken && dating && <Check checked={hide} onChange={setHide} title="Hide my dating profile" note="You'll stop showing in Discover. Your chats stay. You can turn dating back on in Settings." testId="check-hide-dating" />}
      </div>
    </VfSheet>
  );
}

/** Pick one to finish, or change one you've finished. */
export function EditPrompt({ page, open, onOpenChange, promptKey }: EditProps & { /** null: choose first. */ promptKey: string | null }) {
  const above = useAboveKeyboard();
  const save = useSavePage();
  const [key, setKey] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) { setKey(promptKey); setText(page.prompts.find((p) => p.key === promptKey)?.text ?? ""); setError(null); }
  }, [open, promptKey, page]);
  const prompt = PAGE_PROMPTS.find((p) => p.key === key);
  const had = page.prompts.some((p) => p.key === key);
  const put = async (words: string) => {
    const problem = publicTextProblem(words);
    if (problem) return setError(problem);
    const next = had ? page.prompts.map((p) => (p.key === key ? { key: p.key, text: words } : p)) : [...page.prompts, { key: key!, text: words }];
    try { await save.mutateAsync({ prompts: next.filter((p) => p.text) }); onOpenChange(false); } catch (e: any) { setError(e.message); }
  };
  if (!prompt) {
    return (
      <VfSheet open={open} onOpenChange={onOpenChange} title="Finish a sentence" data-testid="sheet-pick-prompt">
        <div className="divide-y divide-vf-line -mt-1">
          {PAGE_PROMPTS.filter((p) => !page.prompts.some((x) => x.key === p.key)).map((p) => (
            <button key={p.key} type="button" onClick={() => { setKey(p.key); setText(""); }} className="w-full min-h-[54px] flex items-center justify-between gap-3 text-left text-[16px] text-vf-text" data-testid={`pick-prompt-${p.key}`}>
              {p.label}<ChevronRight className="w-4 h-4 text-vf-faint shrink-0" aria-hidden="true" />
            </button>
          ))}
        </div>
      </VfSheet>
    );
  }
  return (
    <VfSheet open={open} onOpenChange={onOpenChange} title={prompt.label} data-testid="sheet-edit-prompt" {...above}
      footer={
        <div className="flex gap-2">
          {had && <VfButton variant="secondary" size="lg" disabled={save.isPending} onClick={() => put("")} data-testid="button-remove-prompt">Remove</VfButton>}
          <VfButton fullWidth size="lg" disabled={!text.trim()} loading={save.isPending} onClick={() => put(text.trim())} data-testid="button-save-prompt">Save</VfButton>
        </div>
      }>
      <textarea autoFocus rows={3} value={text} onChange={(e) => { setText(e.target.value.slice(0, PROMPT_MAX)); setError(null); }} aria-label={prompt.label} placeholder={prompt.example} className={`block py-3 resize-none ${FIELD}`} data-testid="input-prompt" />
      {PROMPT_MAX - text.length <= 30 && <span className="mt-1 block text-right vf-figure text-[12px] text-vf-faint">{PROMPT_MAX - text.length}</span>}
      <Problem text={error} />
    </VfSheet>
  );
}

export function EditUpFor({ page, open, onOpenChange }: EditProps) {
  const save = useSavePage();
  const [picks, setPicks] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setPicks(page.upFor); setError(null); } }, [open, page]);
  const toggle = (v: string) => {
    setError(null);
    if (picks.includes(v)) return setPicks(picks.filter((p) => p !== v));
    if (picks.length >= UP_FOR_MAX) return setError(`Up to ${UP_FOR_MAX}. Take one off first.`);
    setPicks([...picks, v]);
  };
  return (
    <VfSheet open={open} onOpenChange={onOpenChange} title="What are you up for?" description="People can find you by these." data-testid="sheet-edit-up-for"
      footer={<VfButton fullWidth size="lg" loading={save.isPending} onClick={() => save.mutate({ upFor: picks }, { onSuccess: () => onOpenChange(false), onError: (e: Error) => setError(e.message) })} data-testid="button-save-up-for">Save</VfButton>}>
      <div className="flex flex-wrap gap-2">
        {UP_FOR.map((u) => <Chip key={u.value} on={picks.includes(u.value)} onClick={() => toggle(u.value)} testId={`up-for-${u.value}`}>{u.label}</Chip>)}
      </div>
      <Problem text={error} />
    </VfSheet>
  );
}
