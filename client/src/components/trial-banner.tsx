import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Sparkles, X } from "lucide-react";
import { useSubscription } from "@/hooks/use-interactions";
import { withFrom } from "@/lib/from-route";

const DISMISS_KEY = "vf_trial_banner_dismissed";

// Sits at the top of the authenticated app shell, so it's visible from
// Discover/Lounge/Events without every page having to render it itself.
// Only ever renders for a free trial (isTrial from GET /api/subscription):
// the 7 days of full access every new account gets, never a real purchase.
// It's how a new member learns they have everything for now, and that it
// drops to Free after unless they pick a plan.
export function TrialBanner() {
  const [location] = useLocation();
  const { data: sub } = useSubscription();
  // Only if it's known when the screen first paints: arriving later, it would
  // push the whole page down. Otherwise it shows from the next screen on.
  const [knownAtFirstPaint] = useState(() => sub !== undefined);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });

  if (!knownAtFirstPaint || dismissed || !sub?.isTrial || sub.daysRemaining == null) return null;

  const days = sub.daysRemaining as number;
  const dayLabel = days <= 0 ? "expires today" : days === 1 ? "1 day left" : `${days} days left`;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* noop */
    }
  };

  return (
    <div
      className="vf-card relative rounded-[18px] border border-vf-ember/25 px-4 py-3.5 pr-11 sm:pr-4 mb-6 sm:flex sm:items-center sm:gap-4"
      style={{ background: "linear-gradient(135deg, hsl(var(--vf-ember) / 0.1), var(--vf-surface2) 78%)" }}
      data-testid="trial-banner"
    >
      <div className="flex items-start gap-3 sm:items-center min-w-0">
        <span
          className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center"
          style={{ background: "hsl(var(--vf-ember) / 0.14)" }}
          aria-hidden="true"
        >
          <Sparkles className="w-4.5 h-4.5 text-vf-ember" />
        </span>
        <div className="min-w-0">
          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-vf-ember">
            Full access, free · {dayLabel}
          </div>
          <p className="text-[13.5px] text-vf-text leading-snug mt-0.5">
            Everything on Destira is unlocked for you, free while it lasts. After that you're on Free
            unless you pick a plan.
          </p>
        </div>
      </div>
      <Link href={withFrom("/plans", location)} asChild>
        <a
          className="mt-2.5 sm:mt-0 sm:ml-auto inline-flex items-center gap-1 shrink-0 text-[12.5px] font-semibold text-vf-ember hover:text-[var(--vf-ember-soft)] transition-colors whitespace-nowrap"
          data-testid="trial-banner-explore"
        >
          See plans
        </a>
      </Link>
      <button
        onClick={dismiss}
        className="absolute top-3.5 right-3.5 sm:static sm:top-auto sm:right-auto text-vf-faint hover:text-vf-text transition-colors shrink-0 rounded-full p-0.5 hover:bg-[var(--vf-elevated)]"
        aria-label="Dismiss trial banner"
        data-testid="trial-banner-dismiss"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
