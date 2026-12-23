// A member's show-up deposit on one event (shared/event-deposits.ts): pay it
// with Destira credit, see where it is, and send a returned one to EcoCash.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { depositPrice, type MyDeposit } from "@shared/event-deposits";

const harare = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Harare", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

export function DepositMoney({ event, onPaid }: {
  event: { id: number; status: string; startsAt: string | Date; depositCents?: number | null; myStatus?: string | null };
  /** The deposit is in: now save the seat. */
  onPaid: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const { data: dep } = useQuery<MyDeposit | null>({
    queryKey: ["/api/events", event.id, "my-deposit"],
    queryFn: async () => {
      const res = await fetch(`/api/events/${event.id}/my-deposit`, { credentials: "include" });
      return res.ok ? res.json() : null;
    },
  });
  const { data: credit } = useQuery<{ cents: number }>({
    queryKey: ["/api/me/credit"],
    queryFn: async () => {
      const res = await fetch(`/api/me/credit`, { credentials: "include" });
      return res.ok ? res.json() : { cents: 0 };
    },
  });
  const creditCents = credit?.cents ?? 0;
  const cents = event.depositCents ?? 0;

  const post = async (url: string, done: () => void) => {
    setBusy(true);
    try {
      const res = await fetch(url, { method: "POST", credentials: "include" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return toast({ title: body?.message || "Couldn't do that. Try again.", variant: "destructive" });
      qc.invalidateQueries({ queryKey: ["/api/events", event.id, "my-deposit"] });
      qc.invalidateQueries({ queryKey: ["/api/me/credit"] });
      done();
    } finally {
      setBusy(false);
    }
  };

  const line = "text-[12px] text-vf-faint leading-[1.5]";
  if (dep?.status === "held") {
    return <p className={line} data-testid="deposit-held">Your {depositPrice(dep.amountCents)} deposit is in. It comes back as Destira credit when you're checked in at the door.</p>;
  }
  if (dep?.status === "kept") {
    return <p className={line} data-testid="deposit-kept">Your {depositPrice(dep.amountCents)} deposit went to the host. {dep.reason}</p>;
  }
  if (dep?.status === "refund_due") {
    return <p className={line} data-testid="deposit-refund-due">Your {depositPrice(dep.amountCents)} deposit is on its way to the number you paid with{dep.refundDueBy ? `, by ${harare(dep.refundDueBy)}` : ""}.</p>;
  }
  if (dep?.status === "refunded") {
    return <p className={line} data-testid="deposit-refunded">Your {depositPrice(dep.amountCents)} deposit was sent back to you.</p>;
  }
  const returned = dep?.status === "returned";
  const seatWanted = event.status === "published" && new Date(event.startsAt).getTime() > Date.now() && event.myStatus !== "going" && event.myStatus !== "waitlisted";
  return (
    <>
      {returned && (
        <div className="flex flex-col gap-1.5" data-testid="deposit-returned">
          <p className={line}>Your {depositPrice(dep!.amountCents)} deposit came back as Destira credit. {dep!.reason}</p>
          {creditCents >= dep!.amountCents && (
            <button
              onClick={() => post(`/api/events/${event.id}/my-deposit/ecocash`, () => toast({ title: "We'll send it to your EcoCash", description: "Within 48 hours." }))}
              disabled={busy}
              className="self-start text-[12px] text-vf-mint underline disabled:opacity-50"
              data-testid="button-deposit-ecocash"
            >
              Send it to my EcoCash instead
            </button>
          )}
        </div>
      )}
      {seatWanted && cents > 0 && creditCents >= cents && (
        <button
          onClick={() => post(`/api/events/${event.id}/deposit/credit`, onPaid)}
          disabled={busy}
          className="w-full h-10 rounded-full border border-vf-mint/40 text-vf-mint hover:bg-vf-mint/10 text-[13px] transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
          data-testid="button-deposit-credit"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          Pay the deposit with my Destira credit ({depositPrice(creditCents)})
        </button>
      )}
    </>
  );
}

/** The host's view: deposits in, back, and kept for them. */
export function HostDepositsLine({ eventId }: { eventId: number }) {
  const { data } = useQuery<import("@shared/event-deposits").HostDepositSummary | null>({
    queryKey: ["/api/events", eventId, "deposits"],
    queryFn: async () => {
      const res = await fetch(`/api/events/${eventId}/deposits`, { credentials: "include" });
      return res.ok ? res.json() : null;
    },
  });
  if (!data) return null;
  return (
    <p className="text-[12px] text-vf-faint leading-[1.5]" data-testid="host-deposits">
      {depositPrice(data.depositCents)} show-up deposit · {data.held} in · {data.returned} back
      {data.kept > 0 ? ` · ${data.kept} no-show${data.kept === 1 ? "" : "s"}: ${depositPrice(data.hostCents)} comes to you within 3 days of the event (after Destira's 10%)` : ""}.
      {" "}Check people in at the door so the right deposits come back.
    </p>
  );
}
