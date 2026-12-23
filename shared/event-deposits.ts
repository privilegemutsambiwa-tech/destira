// Show-up deposits (Events Phase 3, owner's call 23 Dec 2026).
//
// Free events lose about a third of the people who say yes. A host of an
// event without tickets can ask for a small deposit to hold a seat:
//   - it comes back as Destira credit when they're checked in at the door,
//     when they give up the seat at least DEPOSIT_FREE_CANCEL_HOURS before,
//     when they never got a seat (waitlist), or when the event is off;
//   - a no-show's deposit goes to the host, less Destira's 10% (as on
//     tickets), paid out with their other money within HOST_PAYOUT_DAYS of
//     the event (shared/event-tickets.ts).
// If the host checked nobody in, nobody is counted as a no-show.
// Credit can be sent to EcoCash instead on request.
// server/event-deposits.ts takes and settles them.

export const PURCHASE_KIND_DEPOSIT = "event_deposit";
export const DEPOSIT_CHOICES_CENTS = [100, 200, 500] as const;
export const DEPOSIT_FREE_CANCEL_HOURS = 6;

export const depositPrice = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/** The rule in one line, for the event page and the host form. */
export const depositLine = (cents: number) =>
  `${depositPrice(cents)} show-up deposit · back when you're checked in · goes to the host if you don't come`;

export const DEPOSIT_HOST_NEEDS_VERIFIED = "Verify your profile before you take deposits. No-shows' deposits are paid to you.";

export type DepositStatus = "held" | "returned" | "kept" | "refund_due" | "refunded";

/** A member's own deposit for one event (GET /api/events/:id/my-deposit). */
export interface MyDeposit {
  status: DepositStatus;
  amountCents: number;
  reason: string | null;
  /** When a refund_due deposit's money is promised by. */
  refundDueBy: string | null;
  creditCents: number;
}

/** What the host sees (GET /api/events/:id/deposits). */
export interface HostDepositSummary {
  depositCents: number;
  held: number;
  returned: number;
  kept: number;
  keptCents: number;
  /** What the host gets of it, after Destira's 10%. */
  hostCents: number;
}
