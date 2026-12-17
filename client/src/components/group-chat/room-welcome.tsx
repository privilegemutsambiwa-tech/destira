// Getting people talking (server/room-welcome.ts): "Tendai joined" with a
// Wave button, Destira's question for a quiet room, and first lines a new
// member can start with.
import { Hand, MessageCircleQuestion } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { FIRST_LINES, WAVE_WINDOW_DAYS, type RoomPeekMessage } from "@shared/lounge";
import { EMBER, ELEVATED, FAINT, LINE, MUTED, SERIF, TEXT } from "./chat-utils";

export const isNotice = (msg: any) => msg?.contentType === "system" || msg?.contentType === "prompt";

/** Whether to offer a wave: someone else, joined recently, and you haven't waved yet. */
export function canWave(msg: any, meId: string | undefined, messages: any[]): boolean {
  if (!meId || msg.userId === meId || !msg.createdAt) return false;
  if (Date.now() - new Date(msg.createdAt).getTime() > WAVE_WINDOW_DAYS * 86400e3) return false;
  return !messages.some((m) => m.userId === meId && m.replyToMessageId === msg.id);
}

export function JoinLine({ msg, mine, wave, onWave }: { msg: any; mine: boolean; wave: boolean; onWave: () => void }) {
  return (
    <div className="flex items-center justify-center gap-2 my-2" id={`msg-${msg.id}`} data-testid={`join-line-${msg.id}`}>
      <span className="text-[12px]" style={{ color: FAINT }}>{mine ? "You joined" : msg.content}</span>
      {wave && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onWave(); }}
          className="inline-flex items-center gap-1 rounded-full px-2.5 h-7 text-[12px] font-medium vf-press"
          style={{ background: ELEVATED, border: `1px solid ${LINE}`, color: TEXT }}
          data-testid={`button-wave-${msg.id}`}
        >
          <Hand className="w-3.5 h-3.5" style={{ color: EMBER }} aria-hidden="true" />
          Wave
        </button>
      )}
    </div>
  );
}

export function PromptCard({ msg, answers, onAnswer }: { msg: any; answers: number; onAnswer: () => void }) {
  return (
    <div className="flex justify-center my-3" id={`msg-${msg.id}`} data-testid={`prompt-${msg.id}`}>
      <div className="w-full max-w-[340px] rounded-[16px] p-4 text-center" style={{ background: ELEVATED, border: `1px solid ${LINE}` }}>
        <div className="flex items-center justify-center gap-1.5 mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color: EMBER }}>
          <MessageCircleQuestion className="w-3.5 h-3.5" aria-hidden="true" />
          Question for the room
        </div>
        <p className="mb-3" style={{ ...SERIF, color: TEXT, fontSize: "18px", lineHeight: 1.3 }}>{msg.content}</p>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onAnswer(); }}
          className="rounded-full px-4 h-9 text-[13.5px] font-semibold vf-press"
          style={{ background: EMBER, color: "hsl(var(--vf-ink))" }}
          data-testid={`button-answer-${msg.id}`}
        >
          Answer
        </button>
        {answers > 0 && (
          <p className="mt-2 text-[12px]" style={{ color: MUTED }}>{answers === 1 ? "1 answer so far" : `${answers} answers so far`}</p>
        )}
      </div>
    </div>
  );
}

/** Above the composer for someone who hasn't said anything in the room yet. */
export function FirstLines({ onPick }: { onPick: (line: string) => void }) {
  return (
    <div className="px-4 pt-2 flex gap-2 overflow-x-auto no-scrollbar" data-testid="first-lines">
      {FIRST_LINES.map((line) => (
        <button
          key={line}
          type="button"
          onClick={() => onPick(line)}
          className="shrink-0 rounded-full px-3 h-8 text-[13px] vf-press"
          style={{ background: ELEVATED, border: `1px solid ${LINE}`, color: TEXT }}
        >
          {line}
        </button>
      ))}
    </div>
  );
}

/** For someone deciding whether to join an open room: its last few messages, read only. */
export function RoomPeek({ groupId }: { groupId: number }) {
  const { data } = useQuery<RoomPeekMessage[]>({
    queryKey: ["/api/groups", groupId, "peek"],
    queryFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/peek`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    staleTime: 30_000,
  });
  if (!data?.length) return null;
  return (
    <div className="mb-6 flex flex-col gap-2" aria-label="Recent messages in this room" data-testid="room-peek">
      {data.map((m) => (
        <div key={m.id} className="flex flex-col items-start">
          <span className="ml-1 mb-0.5 text-[12px]" style={{ color: MUTED }}>{m.contentType === "prompt" ? "Question for the room" : m.nickname || "Someone"}</span>
          <span className="max-w-[85%] px-4 py-2 text-sm rounded-[18px] whitespace-pre-wrap break-words" style={{ background: ELEVATED, color: TEXT }}>
            {m.content}
          </span>
        </div>
      ))}
    </div>
  );
}
