// Pieces of a room that both sides' Lounge pages use: its cover, the join
// button, and the sheet that makes a new one.
import { sized } from "@/lib/photo-url";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { VfButton, VfSheet } from "@/components/ui-vf";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCreateGroup, useJoinGroup } from "@/hooks/use-interactions";
import { usePaywall } from "@/hooks/use-paywall";
import { useToast } from "@/hooks/use-toast";
import { avatarColor } from "@/lib/avatar-color";
import { LOUNGE_TOPICS } from "@shared/lounge";

export const coverOf = (g: any): string | null => g.bannerUrl || g.groupPhotoUrl || g.iconUrl || null;

/** A room's cover: its photo, or a generated one from its name (also when
 *  the photo fails, so a broken image never shows). */
export function RoomCover({ room, className, initialSize = 44 }: { room: any; className?: string; initialSize?: number /** 0 leaves the letter out. */ }) {
  const [failed, setFailed] = useState(false);
  const src = coverOf(room);
  if (src && !failed) {
    return <img src={sized(src, 480)} alt="" loading="lazy" onError={() => setFailed(true)} className={`${className} object-cover bg-vf-surface2`} />;
  }
  const a = avatarColor(String(room.id));
  const b = avatarColor(room.name || "");
  return (
    <div
      className={`${className} flex items-center justify-center font-display text-white/90`}
      style={{ background: `radial-gradient(120% 120% at 15% 10%, ${a}, transparent 65%), radial-gradient(120% 120% at 90% 100%, ${b}, transparent 60%), ${b}`, fontSize: initialSize }}
      aria-hidden="true"
    >
      {initialSize > 0 && (room.name || "?").trim()[0]?.toUpperCase()}
    </div>
  );
}

export function JoinCta({ room, quiet = false }: { room: any; /** One of many in a list: an outline, not a solid button. */ quiet?: boolean }) {
  const [status, setStatus] = useState<"idle" | "joined" | "requested">("idle");
  const joinGroup = useJoinGroup();
  const paywall = usePaywall();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const performJoin = () => {
    joinGroup.mutate(room.id, {
      onSuccess: (data: any) => {
        queryClient.invalidateQueries({ queryKey: ["/api/lounge/groups"] });
        if (data?.status === "requested") {
          setStatus("requested");
          toast({ title: "Request sent", description: "You'll be let in once an admin approves." });
        } else {
          setStatus("joined");
        }
      },
      onError: (err: Error) => toast({ title: "Couldn't join", description: err.message, variant: "destructive" }),
    });
  };

  if (status !== "idle") {
    return <span className="vf-label text-vf-faint shrink-0">{status === "joined" ? "Joined" : "Requested"}</span>;
  }
  if (room.privacyMode === "invite-only") return null;
  return (
    <>
      <button
        onClick={(e) => {
          // The card behind this button opens the room: join, don't navigate.
          e.stopPropagation();
          paywall.guard("join_group", performJoin);
        }}
        disabled={joinGroup.isPending}
        className={`vf-press shrink-0 min-h-[40px] px-4 rounded-full text-[13.5px] transition-colors disabled:opacity-60 ${quiet ? "font-medium border border-vf-line text-vf-text hover:bg-vf-surface2" : "font-semibold bg-vf-ember text-vf-ink hover:bg-[var(--vf-ember-soft)]"}`}
        data-testid={`button-join-${room.id}`}
      >
        {joinGroup.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : room.privacyMode === "request-to-join" ? "Ask to join" : "Join"}
      </button>
      {paywall.sheet}
    </>
  );
}

export function CreateRoomSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [privacyMode, setPrivacyMode] = useState("open");
  const [topic, setTopic] = useState<string | null>(null);
  const [area, setArea] = useState("");
  const createGroup = useCreateGroup();
  const { toast } = useToast();
  const qc = useQueryClient();

  const handleCreate = async () => {
    if (!name.trim()) return;
    try {
      await createGroup.mutateAsync({
        name, description, privacyMode,
        categoryTags: topic ? [topic] : undefined,
        locationLabel: area.trim() || undefined,
      });
      qc.invalidateQueries({ queryKey: ["/api/lounge/groups"] });
      qc.invalidateQueries({ queryKey: ["/api/lounge/discover"] });
      toast({ title: "Room made", description: `"${name}" is ready.` });
      setName("");
      setDescription("");
      setTopic(null);
      setArea("");
      onOpenChange(false);
    } catch (err) {
      toast({ title: "Couldn't make the room", description: err instanceof Error ? err.message : "Try again.", variant: "destructive" });
    }
  };

  const field = "w-full h-11 px-3.5 text-[15px] rounded-[10px] bg-[var(--vf-elevated)] border border-transparent text-vf-text outline-none focus:border-vf-line transition-colors";
  return (
    <VfSheet
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Lounge"
      title="A new room"
      description="Somewhere for people who like the same thing."
      footer={
        <VfButton fullWidth onClick={handleCreate} disabled={!name.trim()} loading={createGroup.isPending} data-testid="button-submit-group">
          Make the room
        </VfButton>
      }
    >
      <div className="flex flex-col gap-4">
        <label className="block">
          <span className="vf-label text-vf-faint mb-2 block">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Harare film nights" className={field} data-testid="input-group-name" />
        </label>
        <label className="block">
          <span className="vf-label text-vf-faint mb-2 block">What it's about</span>
          <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="One line people will read first" className={field} data-testid="input-group-description" />
        </label>
        <div>
          <span className="vf-label text-vf-faint mb-2 block">Topic (optional)</span>
          <div className="flex flex-wrap gap-2">
            {LOUNGE_TOPICS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTopic(topic === t.key ? null : t.key)}
                aria-pressed={topic === t.key}
                className={`vf-press px-3.5 min-h-[34px] text-[13px] rounded-full border transition-colors ${
                  topic === t.key ? "bg-vf-text border-transparent text-vf-ink" : "bg-vf-surface border-vf-line text-vf-text"
                }`}
                data-testid={`create-topic-${t.key}`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="vf-label text-vf-faint mb-2 block">Area (optional)</span>
          <input value={area} onChange={(e) => setArea(e.target.value.slice(0, 60))} placeholder="Avondale, or Harare" className={field} data-testid="input-group-area" />
        </label>
        <div>
          <span className="vf-label text-vf-faint mb-2 block">Who can join</span>
          <Select value={privacyMode} onValueChange={setPrivacyMode}>
            <SelectTrigger data-testid="select-privacy">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="open">Anyone</SelectItem>
              <SelectItem value="request-to-join">People you let in</SelectItem>
              <SelectItem value="invite-only">Only people you invite</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </VfSheet>
  );
}
