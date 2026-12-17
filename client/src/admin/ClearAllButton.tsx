// "Mark all reviewed" / "Mark all resolved" on Feedback and Errors. Two taps:
// the first asks, the second does it, so a stray tap on a phone clears
// nothing. The question goes away on its own after a few seconds.
import { useEffect, useState } from "react";
import { MONO, LINE, MUTED, TEXT, ALERT, EMBER } from "./AdminShell";

export function ClearAllButton({
  label,
  confirmLabel,
  onConfirm,
  testId,
}: {
  label: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
  testId: string;
}) {
  const [step, setStep] = useState<"idle" | "confirm" | "working" | "failed">("idle");

  useEffect(() => {
    if (step !== "confirm" && step !== "failed") return;
    const t = setTimeout(() => setStep("idle"), 5000);
    return () => clearTimeout(t);
  }, [step]);

  const run = async () => {
    if (step === "idle" || step === "failed") return setStep("confirm");
    if (step !== "confirm") return;
    setStep("working");
    try {
      await onConfirm();
      setStep("idle");
    } catch {
      setStep("failed");
    }
  };

  const text = step === "confirm" ? confirmLabel : step === "working" ? "Working…" : step === "failed" ? "Didn't work. Try again" : label;
  return (
    <button
      onClick={run}
      disabled={step === "working"}
      style={{
        ...MONO,
        fontSize: 12,
        height: 34,
        padding: "0 12px",
        borderRadius: 6,
        cursor: step === "working" ? "default" : "pointer",
        background: "transparent",
        color: step === "confirm" ? EMBER : step === "failed" ? ALERT : step === "working" ? MUTED : TEXT,
        border: `1px solid ${step === "confirm" ? EMBER : LINE}`,
      }}
      data-testid={testId}
    >
      {text}
    </button>
  );
}
