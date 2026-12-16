// Tapping someone's name or picture in a room: message them privately (paid
// plans, server/routes/chat-requests.ts) or mention them in the room.
import { AtSign, Lock, MessageSquarePlus } from "lucide-react";
import { VfButton, VfSheet } from "@/components/ui-vf";
import { useSubscription } from "@/hooks/use-interactions";
import { LIMITS, type Tier } from "@shared/entitlements";
import { genderLabel } from "./chat-utils";

export interface RoomMemberCard {
  userId: string;
  nickname?: string | null;
  gender?: string | null;
  subscriptionTier?: string | null;
}

/** What "Message privately" does on each plan, in a line. */
function planLine(tier: Tier, first: string): string {
  if (tier === "ember") return `On Ember the chat with ${first} opens straight away.`;
  if (tier === "free") return "Private chats from a room come with Spark, Flame and Ember.";
  const n = LIMITS[tier].groupChatRequestsPerWeek;
  return `${first} gets a request to accept. ${tier === "spark" ? "Spark" : "Flame"} sends ${n} a week; Ember opens the chat straight away.`;
}

export function MemberCardSheet({
  member, isMe, onClose, onMessage, onMention,
}: {
  member: RoomMemberCard | null;
  isMe: boolean;
  onClose: () => void;
  onMessage: (userId: string) => void;
  onMention: (nickname: string) => void;
}) {
  const { data: sub } = useSubscription();
  const tier = ((sub as any)?.tier as Tier) || "free";
  // Room nicknames ("Calm River") are used whole, never cut to a first name.
  const name = member?.nickname || "This member";
  const gender = genderLabel(member?.gender);
  return (
    <VfSheet
      open={!!member}
      onOpenChange={(v) => { if (!v) onClose(); }}
      eyebrow={gender ? `In this room · ${gender}` : "In this room"}
      title={name}
      description={isMe ? "That's you." : planLine(tier, name)}
      data-testid="sheet-room-member"
      footer={
        !isMe && member ? (
          <div className="flex flex-col gap-2">
            <VfButton
              fullWidth
              leading={tier === "free" ? <Lock className="w-4 h-4" /> : <MessageSquarePlus className="w-4 h-4" />}
              onClick={() => onMessage(member.userId)}
              data-testid="button-member-message"
            >
              Message {name} privately
            </VfButton>
            <VfButton
              fullWidth
              variant="secondary"
              leading={<AtSign className="w-4 h-4" />}
              onClick={() => onMention(name)}
              data-testid="button-member-mention"
            >
              Mention in the room
            </VfButton>
          </div>
        ) : undefined
      }
    />
  );
}
