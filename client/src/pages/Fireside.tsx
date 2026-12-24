// Fireside: save a seat, meet three people tonight, then say who you'd keep.
import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Flame } from "lucide-react";
import { BackButton } from "@/components/back-button";
import { Chip } from "@/components/friends/bits";
import { FireChat } from "@/components/friends/fire-chat";
import { FirePicks } from "@/components/friends/fire-picks";
import { FriendsShell } from "@/components/friends/friends-shell";
import { VfButton, VfSkeleton } from "@/components/ui-vf";
import { FIRESIDE_KEY, useFireside, useSeat } from "@/hooks/use-fireside";
import { useProfile } from "@/hooks/use-profiles";
import { FIRESIDE_MINUTES, FIRESIDE_NAME, type FiresideMix, type FiresideView } from "@shared/fireside";

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Harare" });
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** The seat for the next evening. */
function Seat({ v, small }: { v: FiresideView; /** Under something that matters more. */ small: boolean }) {
  const seat = useSeat();
  const [mix, setMix] = useState<FiresideMix>("mixed");
  const day = v.tonight ? "tonight" : "tomorrow";
  const others = v.seats - (v.mine ? 1 : 0);
  if (v.pausedUntil) {
    const back = new Date(v.pausedUntil).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Harare" });
    return (
      <div data-testid="fireside-paused">
        <h2 className="text-[20px] font-medium text-vf-text">Your seat is paused until {back}</h2>
        <p className="vf-small text-vf-muted mt-1">You saved a seat three times and couldn't make it. Groups are small, so an empty place is felt.</p>
      </div>
    );
  }
  const count = v.mine ? (others ? `You and ${others} ${others === 1 ? "other" : "others"} so far` : "You're the first so far") : others ? `${people(others)} ${others === 1 ? "has" : "have"} a seat` : "No seats taken yet";
  if (v.mine) {
    return (
      <div data-testid="fireside-saved">
        <h2 className={small ? "text-[20px] font-medium text-vf-text" : "vf-h1 text-vf-text text-balance"}>You have a seat {day}</h2>
        <p className="vf-body text-vf-muted mt-1.5" data-testid="fireside-count">{count}{v.mine === "women" ? ", in a women-only group" : ""}.</p>
        <p className="vf-body text-vf-text mt-4">Be here at {clock(v.startsAt)}. We'll remind you five minutes before.</p>
        {v.womenOnly && (
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Who's in your group">
            <Chip on={v.mine === "mixed"} onClick={() => v.mine !== "mixed" && seat.mutate("mixed")} testId="fireside-mixed">Everyone</Chip>
            <Chip on={v.mine === "women"} onClick={() => v.mine !== "women" && seat.mutate("women")} testId="fireside-women">Women only</Chip>
          </div>
        )}
        <VfButton variant="secondary" fullWidth className="mt-6" onClick={() => seat.mutate(null)} disabled={seat.isPending} data-testid="button-fireside-give-up">Give up my seat</VfButton>
      </div>
    );
  }
  return (
    <div data-testid="fireside-open">
      <h2 className={small ? "text-[20px] font-medium text-vf-text" : "vf-h1 text-vf-text text-balance"}>{small ? `Come ${v.tonight ? "tonight" : "back tomorrow"}?` : `Meet three people ${day}, at ${clock(v.startsAt)}`}</h2>
      <p className="vf-body text-vf-muted mt-1.5" data-testid="fireside-count">{count}. Save yours until {clock(v.closesAt)}{v.tonight ? "" : " tomorrow"}.</p>
      {v.womenOnly && (
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Who's in your group">
          <Chip on={mix === "mixed"} onClick={() => setMix("mixed")} testId="fireside-mixed">Everyone</Chip>
          <Chip on={mix === "women"} onClick={() => setMix("women")} testId="fireside-women">Women only</Chip>
        </div>
      )}
      <VfButton size={small ? "md" : "lg"} variant={small ? "secondary" : "primary"} fullWidth className="mt-5" loading={seat.isPending} onClick={() => seat.mutate(mix)} data-testid="button-fireside-save">Save me a seat</VfButton>
    </div>
  );
}

function How() {
  return (
    <ul className="mt-8 border-y border-vf-line divide-y divide-vf-line text-[15px] text-vf-text">
      <li className="py-3.5">A group of four, in a chat, for {FIRESIDE_MINUTES} minutes</li>
      <li className="py-3.5">A question every ten minutes, so nobody has to start</li>
      <li className="py-3.5">At the end you privately pick who to stay in touch with</li>
    </ul>
  );
}

function Evening({ v, me }: { v: FiresideView; me: string }) {
  if (v.forming || v.fire?.state === "ready") {
    return (
      <div data-testid="fireside-waiting">
        <h1 className="vf-h1 text-vf-text text-balance">{v.fire ? `Your group of ${v.fire.size} is ready` : "Making tonight's groups"}</h1>
        <p className="vf-body text-vf-muted mt-2">{v.fire ? `The chat opens here at ${clock(v.fire.startsAt)}, with everyone's faces.` : "It takes a moment. This page changes by itself."}</p>
        <How />
      </div>
    );
  }
  if (v.fire) return <><FirePicks id={v.fire.id} me={me} /><div className="mt-10"><Seat v={v} small /></div></>;
  if (v.short) {
    return (
      <div data-testid="fireside-short">
        <h1 className="vf-h1 text-vf-text text-balance">No group for you tonight</h1>
        <p className="vf-body text-vf-muted mt-2">{v.short.seats < 3 ? `Only ${people(v.short.seats)} had a seat, and it takes three.` : `${people(v.short.seats)} had a seat, but we couldn't make a group that suits you.`} There may be people talking in the <Link href="/lounge" className="text-vf-text underline underline-offset-4 decoration-vf-line">Lounge</Link>.</p>
        <div className="mt-8"><Seat v={v} small /></div>
      </div>
    );
  }
  return <><Seat v={v} small={false} />{!v.pausedUntil && <How />}</>;
}

export default function Fireside() {
  const { data: profile } = useProfile();
  const { data: v, error, refetch } = useFireside();
  const qc = useQueryClient();
  const over = () => qc.invalidateQueries({ queryKey: FIRESIDE_KEY, exact: true });
  if (v?.fire?.state === "live" && profile) return <FireChat key={v.fire.id} id={v.fire.id} me={profile.userId} onOver={over} />;
  return (
    <FriendsShell testId="page-fireside">
      {(me) => (
        <>
          <div className="mb-3 flex items-center gap-1">
            <BackButton fallback="/friends" />
            <span className="text-[15px] text-vf-muted">{FIRESIDE_NAME}</span>
          </div>
          {v ? <Evening v={v} me={me} /> : error ? (
            (error as any).status === 404 ? (
              <div data-testid="fireside-closed">
                <Flame className="w-6 h-6 text-vf-muted" aria-hidden="true" />
                <h1 className="vf-h1 text-vf-text mt-3">Not open yet</h1>
                <p className="vf-body text-vf-muted mt-2">{FIRESIDE_NAME} starts once there are enough of us here in the evenings.</p>
              </div>
            ) : (
              <div>
                <p className="vf-body text-vf-muted">{(error as Error).message}</p>
                <VfButton size="sm" variant="secondary" className="mt-3" onClick={() => refetch()}>Try again</VfButton>
              </div>
            )
          ) : <div className="space-y-4"><VfSkeleton className="h-9 w-3/4 rounded-[10px]" /><VfSkeleton className="h-5 w-1/2 rounded-[8px]" /><VfSkeleton className="h-[52px] rounded-full" /></div>}
        </>
      )}
    </FriendsShell>
  );
}
