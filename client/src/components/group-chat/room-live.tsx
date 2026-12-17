// What makes a room feel alive (server/room-live.ts): who's here, who's
// typing, pinned messages and editing your own message.
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pin, X } from "lucide-react";
import { type RoomPin, type RoomPresence, ROOM_EDIT_MINUTES, typingLine } from "@shared/lounge";
import { EMBER, FAINT, LINE, MUTED, SURFACE2, TEXT } from "./chat-utils";

const presenceKey = (groupId: number) => ["/api/groups", groupId, "presence"] as const;
const pinsKey = (groupId: number) => ["/api/groups", groupId, "pins"] as const;
const messagesKey = (groupId: number) => ["/api/groups", groupId, "messages-enriched"] as const;

async function postPresence(groupId: number, body: Record<string, unknown>, keepalive = false): Promise<RoomPresence | null> {
  const res = await fetch(`/api/groups/${groupId}/presence`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "include",
    keepalive,
  });
  if (!res.ok || res.status === 204) return null;
  return res.json();
}

/** A heartbeat every 5 seconds while the room is open (in step with the
 *  messages poll, so someone typing shows up within a few seconds), and "I'm typing"
 *  (at most every 3 seconds) as you type. */
export function useRoomPresence(groupId: number, enabled: boolean) {
  const qc = useQueryClient();
  const { data } = useQuery<RoomPresence | null>({
    queryKey: presenceKey(groupId),
    queryFn: () => postPresence(groupId, {}),
    enabled,
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    staleTime: 0,
    gcTime: 0,
  });
  const lastTyping = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    return () => { void postPresence(groupId, { leaving: true }, true).catch(() => {}); };
  }, [groupId, enabled]);
  const send = (typing: boolean) =>
    postPresence(groupId, { typing }).then((p) => { if (p) qc.setQueryData(presenceKey(groupId), p); }).catch(() => {});
  return {
    here: data?.here ?? 0,
    typing: data?.typing ?? [],
    typed: () => {
      if (!enabled || Date.now() - lastTyping.current < 3000) return;
      lastTyping.current = Date.now();
      void send(true);
    },
    sent: () => {
      if (!enabled || !lastTyping.current) return;
      lastTyping.current = 0;
      void send(false);
    },
  };
}

export function TypingLine({ names }: { names: string[] }) {
  const line = typingLine(names);
  return (
    <div className="px-4 pt-2 h-[22px]" aria-live="polite" data-testid="room-typing">
      {line && <span className="text-[12.5px] italic" style={{ color: MUTED }}>{line}</span>}
    </div>
  );
}

export function useRoomPins(groupId: number, enabled: boolean) {
  const qc = useQueryClient();
  const { data } = useQuery<RoomPin[]>({
    queryKey: pinsKey(groupId),
    queryFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/pins`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled,
    refetchInterval: 60_000,
  });
  const change = useMutation({
    mutationFn: async ({ messageId, pin }: { messageId: number; pin: boolean }) => {
      const res = await fetch(pin ? `/api/groups/${groupId}/pins` : `/api/groups/${groupId}/pins/${messageId}`, {
        method: pin ? "POST" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: pin ? JSON.stringify({ messageId }) : undefined,
        credentials: "include",
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.message || "Couldn't change the pins");
      return body as RoomPin[];
    },
    onSuccess: (pins) => qc.setQueryData(pinsKey(groupId), pins),
  });
  const pins = data ?? [];
  return {
    pins,
    isPinned: (messageId: number) => pins.some((p) => p.messageId === messageId),
    pin: (messageId: number) => change.mutateAsync({ messageId, pin: true }),
    unpin: (messageId: number) => change.mutateAsync({ messageId, pin: false }),
  };
}

const pinText = (p: RoomPin) =>
  p.contentType === "text" ? p.content : p.contentType === "poll" ? "Poll" : p.contentType === "voice" ? "Voice note" : p.contentType === "image" ? "Photo" : p.content || "Message";

/** Under the room header: the newest pin; tapping goes to it, then to the next. */
export function PinnedBar({ pins, canUnpin, onOpen, onUnpin }: {
  pins: RoomPin[];
  canUnpin: boolean;
  onOpen: (messageId: number) => void;
  onUnpin: (messageId: number) => void;
}) {
  const [i, setI] = useState(0);
  if (pins.length === 0) return null;
  const at = i % pins.length;
  const p = pins[at];
  return (
    <div className="flex items-center gap-2 px-4 py-2" style={{ background: SURFACE2, borderBottom: `1px solid ${LINE}` }} data-testid="room-pinned-bar">
      <Pin className="w-4 h-4 shrink-0" style={{ color: EMBER }} aria-hidden="true" />
      <button
        type="button"
        className="flex-1 min-w-0 text-left"
        onClick={() => { onOpen(p.messageId); setI(at + 1); }}
        aria-label={`Pinned message${pins.length > 1 ? ` ${at + 1} of ${pins.length}` : ""}: ${pinText(p)}. Go to it.`}
        data-testid="button-open-pin"
      >
        <span className="block text-[11px] font-semibold" style={{ color: EMBER }}>
          Pinned{pins.length > 1 ? ` · ${at + 1} of ${pins.length}` : ""}
        </span>
        <span className="block truncate text-[13px]" style={{ color: TEXT }}>{pinText(p)}</span>
      </button>
      {canUnpin && (
        <button type="button" aria-label="Unpin" className="w-8 h-8 flex items-center justify-center rounded-full" style={{ color: FAINT }} onClick={() => onUnpin(p.messageId)} data-testid="button-unpin">
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

/** Your own text message, within ROOM_EDIT_MINUTES of sending. */
export const canEdit = (msg: any, meId: string | undefined) =>
  !!meId && msg.userId === meId && msg.id > 0 && msg.contentType === "text" && !msg.isDeletedByAdmin && !msg.deletedForEveryone &&
  !!msg.createdAt && Date.now() - new Date(msg.createdAt).getTime() < ROOM_EDIT_MINUTES * 60_000;

export function useEditRoomMessage(groupId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ messageId, content }: { messageId: number; content: string }) => {
      const res = await fetch(`/api/groups/${groupId}/messages/${messageId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
        credentials: "include",
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.message || "Couldn't edit that");
      return body;
    },
    onSuccess: (saved: any) => {
      qc.setQueryData<any[]>(messagesKey(groupId), (old) =>
        Array.isArray(old) ? old.map((m) => (m.id === saved.id ? { ...m, content: saved.content, editedAt: saved.editedAt } : m)) : old,
      );
      // A pinned message shows its new words too.
      void qc.invalidateQueries({ queryKey: pinsKey(groupId) });
    },
  });
}
