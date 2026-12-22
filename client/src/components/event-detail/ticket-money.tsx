// The buyer's side of ticket money (Events Phase 3, shared/event-tickets.ts):
// where their refund is and when it's promised by, taking it now as Destira
// credit, and paying for a ticket with credit they hold.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { ticketPrice, type MyTicket } from "@shared/event-tickets";

const harare = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Harare", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

async function getJson<T>(url: string, fallback: T): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) return fallback;
  return res.json();
}

export function TicketMoney({ event, onSeated }: {
  event: { id: number; status: string; startsAt: string | Date; ticketCents?: number | null; myStatus?: string | null };
  onSeated: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const { data: ticket } = useQuery<MyTicket | null>({
    queryKey: ["/api/events", event.id, "my-ticket"],
    queryFn: () => getJson<MyTicket | null>(`/api/events/${event.id}/my-ticket`, null),
  });
  const { data: credit } = useQuery<{ cents: number }>({
    queryKey: ["/api/me/credit"],
    queryFn: () => getJson(`/api/me/credit`, { cents: 0 }),
  });
  const creditCents = credit?.cents ?? 0;

  const post = async (url: string, done: (body: any) => void) => {
    setBusy(true);
    try {
      const res = await fetch(url, { method: "POST", credentials: "include" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return toast({ title: body?.message || "Couldn't do that. Try again.", variant: "destructive" });
      qc.invalidateQueries({ queryKey: ["/api/events", event.id, "my-ticket"] });
      qc.invalidateQueries({ queryKey: ["/api/me/credit"] });
      done(body);
    } finally {
      setBusy(false);
    }
  };

  if (ticket?.status === "refund_due") {
    return (
      <div className="rounded-[14px] border border-vf-gold/30 bg-vf-gold/5 p-3.5 flex flex-col gap-2" data-testid="ticket-refund-due">
        <p className="text-[13.5px] text-vf-text leading-[1.5]">
          Your {ticketPrice(ticket.amountCents)} ticket is being refunded in full.
          {ticket.refundDueBy && ` It comes back to the number you paid with by ${harare(ticket.refundDueBy)}.`}
        </p>
        {ticket.refundReason && <p className="text-[12px] text-vf-faint leading-[1.5]">{ticket.refundReason}</p>}
        <button
          onClick={() => post(`/api/events/${event.id}/my-ticket/credit`, () => toast({ title: `${ticketPrice(ticket.amountCents)} is now Destira credit`, description: "It pays for your next ticket." }))}
          disabled={busy}
          className="h-10 rounded-full border border-vf-line text-vf-soft hover:border-vf-text/25 text-[13px] transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
          data-testid="button-refund-to-credit"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          Don't wait: take it now as Destira credit
        </button>
      </div>
    );
  }

  if (ticket?.status === "refunded") {
    return (
      <p className="text-[12px] text-vf-faint leading-[1.5]" data-testid="ticket-refunded">
        {ticket.refundedAsCredit
          ? `Your ${ticketPrice(ticket.amountCents)} came back as Destira credit.`
          : `Your ${ticketPrice(ticket.amountCents)} refund was sent${ticket.refundedAt ? ` on ${harare(ticket.refundedAt)}` : ""}.`}
        {creditCents > 0 && ` You have ${ticketPrice(creditCents)} credit for your next ticket.`}
      </p>
    );
  }

  // Not holding a ticket: offer to pay with credit when it covers the price.
  const onSale = event.status === "published" && new Date(event.startsAt).getTime() > Date.now() && event.ticketCents != null;
  const holding = ticket?.status === "paid";
  if (!onSale || holding || event.myStatus === "going" || creditCents <= 0) return null;
  if (creditCents < event.ticketCents!) {
    return (
      <p className="text-[12px] text-vf-faint leading-[1.5]" data-testid="ticket-credit-short">
        You have {ticketPrice(creditCents)} Destira credit. It pays for a ticket that costs that much or less.
      </p>
    );
  }
  return (
    <button
      onClick={() => post(`/api/events/${event.id}/tickets/credit`, () => { onSeated(); toast({ title: "You have a ticket", description: "Paid with your Destira credit. Your seat is saved." }); })}
      disabled={busy}
      className="w-full h-10 rounded-full border border-vf-mint/40 text-vf-mint hover:bg-vf-mint/10 text-[13px] transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
      data-testid="button-pay-with-credit"
    >
      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
      Pay with my Destira credit ({ticketPrice(creditCents)})
    </button>
  );
}
