// "I'm free": tap the parts of the week you have, and what you're up for.
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { SegmentedControl, VfButton, VfSheet } from "@/components/ui-vf";
import { useSaveFree } from "@/hooks/use-plans";
import { haptic } from "@/lib/haptics";
import { AUDIENCES, UP_FOR, UP_FOR_MAX, type Audience } from "@shared/friends-feed";
import { DAY_PARTS, dayName, planDays, slotName, slotOpen, type FreeView, type Slot } from "@shared/plans";
import { Chip } from "./bits";

export function FreeSheet({ free, open, onOpenChange }: { free: FreeView; open: boolean; onOpenChange: (o: boolean) => void }) {
  const save = useSaveFree();
  const [slots, setSlots] = useState<Set<Slot>>(new Set());
  const [audience, setAudience] = useState<Audience>("friends");
  const [upFor, setUpFor] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) { setSlots(new Set(free.slots)); setAudience(free.audience); setUpFor(free.upFor); setError(null); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const flip = (s: Slot) => { haptic.tick(); setSlots((old) => { const next = new Set(old); if (!next.delete(s)) next.add(s); return next; }); };
  const submit = async () => {
    try {
      await save.mutateAsync({ slots: Array.from(slots), audience, upFor: upFor.join() === free.upFor.join() ? undefined : upFor });
      onOpenChange(false);
    } catch (e: any) { setError(e.message); }
  };
  return (
    <VfSheet open={open} onOpenChange={onOpenChange} title="When are you free?" data-testid="sheet-free"
      footer={<>
        {error && <p role="alert" className="mb-3 text-[14px] text-[color:var(--vf-danger)]">{error}</p>}
        <VfButton fullWidth size="lg" loading={save.isPending} onClick={submit} data-testid="button-save-free">Save</VfButton>
      </>}>
      <div className="flex flex-col gap-1.5">
        {planDays().map((day) => (
          <div key={day} className="flex items-center gap-1.5" role="group" aria-label={dayName(day)}>
            <span className="w-[84px] shrink-0 text-[14px] text-vf-text">{dayName(day)}</span>
            {DAY_PARTS.map((p) => {
              const slot = `${day}:${p.value}` as Slot;
              const on = slots.has(slot);
              const over = !slotOpen(slot);
              return (
                <button key={slot} type="button" aria-pressed={on} disabled={over} onClick={() => flip(slot)} aria-label={slotName(slot)} data-testid={`slot-${slot}`}
                  className={`vf-press flex-1 min-w-0 h-11 rounded-[12px] border text-[13px] inline-flex items-center justify-center gap-1 disabled:opacity-30 ${on ? "border-vf-ember bg-vf-ember/[0.1] text-vf-text font-medium" : "border-vf-line text-vf-muted"}`}>
                  <span className="truncate">{p.value === "am" ? "Morning" : p.value === "pm" ? "Afternoon" : "Evening"}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <h3 className="mt-7 text-[15px] font-medium text-vf-text">What are you up for?</h3>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {UP_FOR.map((u) => {
          const on = upFor.includes(u.value);
          return (
            <Chip key={u.value} on={on} testId={`free-up-${u.value}`} onClick={() => { if (on || upFor.length < UP_FOR_MAX) setUpFor(on ? upFor.filter((x) => x !== u.value) : [...upFor, u.value]); }}>{u.label}</Chip>
          );
        })}
      </div>
      <p className="mt-2 text-[13px] text-vf-faint">Up to {UP_FOR_MAX}. These show on your Friends page.</p>
      <h3 className="mt-7 mb-2.5 text-[15px] font-medium text-vf-text">Who can see when you're free?</h3>
      <SegmentedControl fullWidth label="Who can see it" value={audience} onChange={(v) => setAudience(v as Audience)}
        options={[...AUDIENCES].reverse().map((a) => ({ value: a.value, label: a.value === "friends" ? "My friends" : "Everyone", testId: `free-${a.value}` }))} />
      <p className="mt-2 flex items-start gap-1.5 text-[13px] leading-[18px] text-vf-faint">
        <Check className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
        {audience === "friends" ? "Only your friends. It clears itself as the days pass." : "Your friends, and people in your city who are free at the same time."}
      </p>
    </VfSheet>
  );
}
