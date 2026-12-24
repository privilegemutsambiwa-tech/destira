// Back to wherever the member came from; the fallback when they landed here
// directly (a notification, a shared link) and there is nothing to go back to.
import { goBack } from "@/lib/back";
import { ArrowLeft } from "lucide-react";

export function BackButton({ fallback, label = "Back" }: { fallback: string; label?: string }) {
  return (
    <button
      type="button"
      onClick={() => goBack(fallback)}
      className="inline-flex items-center gap-1.5 min-h-[44px] -ml-1 pr-3 text-[14px] text-vf-muted hover:text-vf-text"
      data-testid="button-back"
    >
      <ArrowLeft className="w-5 h-5" />
      {label}
    </button>
  );
}
