import { sized } from "@/lib/photo-url";
import { useState, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import { useLocation } from "wouter";
import { backTo, goBack } from "@/lib/back";
import { isSmallRoom } from "@shared/chats";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription
} from "@/components/ui/dialog";
import {
  Popover, PopoverContent, PopoverTrigger
} from "@/components/ui/popover";
import { ArrowLeft, Send, Info, Loader2, Paperclip, BarChart3, Dices, Star, Reply, Copy, Trash2, X, Users, MessageSquarePlus, Crown, Flag, CheckCheck, ChevronDown, Pin, PinOff, Pencil, MapPin, Plus } from "lucide-react";
import { useGroup, useEnrichedGroupMessages, useSendGroupMessage, useAddReaction, useRemoveReaction, useDeleteOwnMessage, useJoinGroup, useStarMessage, useUnstarMessage, useCreateChatRequest, useMarkGroupSeen, useGroups, useGroupMembers, useOlderRoomMessages } from "@/hooks/use-interactions";
import { MentionPicker } from "@/components/mention-picker";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ROOM_PAGE_SIZE, memberBadge } from "@shared/lounge";
import { GameNightBanner } from "@/components/game-nights";
import { RoomVoiceBubble, useRoomVoice } from "@/components/room-voice";
import { MicButton, RecordingBar } from "@/components/dm-composer-extras";
import { PausedNotice, RemoveMessageSheet, RoomRulesCard, SlowModeLine, removedLine, usePostingState, useSlowMode } from "@/components/room-moderation";
import { gameName } from "@shared/room-games";
import { IconButton } from "@/components/ui-vf";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { LiveRegion, spokenMessage, useNewMessageAnnouncement } from "@/lib/a11y";
import { useKeyboardScroll } from "@/hooks/use-keyboard-scroll";
import { usePaywall } from "@/hooks/use-paywall";
import { apiRequest } from "@/lib/queryClient";
import { parseDestiraLink } from "@/lib/link-preview";
import { LinkPreviewCard } from "@/components/link-preview-card";
import { avatarColor } from "@/lib/avatar-color";
import { PhotoSourceSheet } from "@/components/photo-source-sheet";
import { enqueue, isConnectionError } from "@/lib/outbox";
import { OutboxBubbles } from "@/components/outbox-bubbles";
import { ChatSkeleton } from "@/components/ui-vf/skeletons";
import { haptic } from "@/lib/haptics";
import { clearTrayFor } from "@/lib/inbox-fresh";
import { type MessageAction, REACTION_ICONS, REACTIONS, INK, SURFACE2, ELEVATED, LINE, MUTED, FAINT, TEXT, EMBER, MINT, SERIF, MONO, genderLabel, withMentions, formatTime, formatDateSeparator, isSameDay } from "@/components/group-chat/chat-utils";
import { PollBubble, PollComposerDialog, GameBubble, MessageInfoDialog } from "@/components/group-chat/chat-bubbles";
import { SwipeReplyRow } from "@/components/swipe-reply-row";
import { mentionHandle } from "@shared/lounge";
import { MemberCardSheet, type RoomMemberCard } from "@/components/group-chat/member-card";
import { PinnedBar, TypingLine, canEdit, useEditRoomMessage, useRoomPins, useRoomPresence } from "@/components/group-chat/room-live";
import { ReportsWaitingBar } from "@/components/group-chat/room-safety";
import { HangoutBanner, HangoutBubble, HangoutClicksSheet, MemberBadge, PlanHangoutSheet, useRoomHangouts } from "@/components/group-chat/room-hangouts";
import { FirstLines, JoinLine, PromptCard, RoomPeek, canWave, isNotice } from "@/components/group-chat/room-welcome";

export default function GroupChatPage({ params }: { params?: { groupId?: string } }) {
  const groupId = Number(params?.groupId);
  const [, setLocation] = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();
  const highlightMsgId = (() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    const match = search.match(/[?&]msg=(\d+)/);
    return match ? parseInt(match[1]) : null;
  })();

  const { data: group, isLoading: groupLoading } = useGroup(groupId);
  // A circle or a plan: it lives in Chats, not the Lounge.
  const small = isSmallRoom(group?.type);
  const { data: messages, isLoading: msgsLoading } = useEnrichedGroupMessages(groupId);
  // Screen readers hear new messages from others as they arrive (K6).
  const announcement = useNewMessageAnnouncement(messages as any[] | undefined, {
    key: (m) => m.id,
    mine: (m) => m.userId === user?.id,
    say: (m) => `${m.nickname || "Someone"}: ${spokenMessage(m)}`,
  });
  const sendMessage = useSendGroupMessage(groupId);
  const deleteOwnMsg = useDeleteOwnMessage(groupId);
  const queryClient = useQueryClient();
  const addReaction = useAddReaction(groupId);
  const removeReaction = useRemoveReaction(groupId);
  const joinGroup = useJoinGroup();
  const starMessage = useStarMessage(groupId);
  const unstarMessage = useUnstarMessage(groupId);
  const createChatRequest = useCreateChatRequest();
  const paywall = usePaywall();
  const markSeen = useMarkGroupSeen(groupId);

  const [input, setInput] = useState("");
  const [replyTo, setReplyTo] = useState<any>(null);
  const [activeMessageId, setActiveMessageId] = useState<number | null>(null);
  const [showPollDialog, setShowPollDialog] = useState(false);
  const [messageInfoId, setMessageInfoId] = useState<number | null>(null);
  const [reportTarget, setReportTarget] = useState<{ userId: string; messageId: number } | null>(null);
  const [reportReason, setReportReason] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [hasJoined, setHasJoined] = useState(false);
  const [highlightedMsgId, setHighlightedMsgId] = useState<number | null>(highlightMsgId);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [editing, setEditing] = useState<any>(null);
  // Tapping someone's name or picture: message them privately, and more.
  const [memberCard, setMemberCard] = useState<RoomMemberCard | null>(null);
  const [showPhotoSource, setShowPhotoSource] = useState(false);

  const isMember = group?.isMember || hasJoined;
  // A live game shows as a banner under the header (§7.13). The rooms list
  // already carries it, and is usually cached from the Lounge.
  const { data: rooms } = useGroups(undefined, "all");
  const liveGame = (rooms as any[] | undefined)?.find((r) => r.id === groupId)?.liveGame as
    | { id: number; kind: string; playing: number }
    | null
    | undefined;
  const isAdmin = group?.myRole === "owner" || group?.myRole === "admin";
  const { data: roomMembers } = useGroupMembers(groupId);
  const { data: posting } = usePostingState(groupId, !!isMember);
  const slow = useSlowMode(posting);
  const [removeTarget, setRemoveTarget] = useState<any>(null);
  const voice = useRoomVoice(groupId, () => replyTo?.id ?? null, () => { setReplyTo(null); slow.sent(); });
  const mediaAllowed = isAdmin || group?.mediaPermission !== "admin_only";
  const presence = useRoomPresence(groupId, !!group?.isMember);
  const pins = useRoomPins(groupId, !!group?.isMember);
  const editMessage = useEditRoomMessage(groupId);
  const hangouts = useRoomHangouts(groupId, !!group?.isMember);
  const [planOpen, setPlanOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // "Say hello" at the end of a game lands here with that person's card open.
  const [greet, setGreet] = useState(() => new URLSearchParams(window.location.search).get("member"));
  useEffect(() => {
    if (!greet || !roomMembers) return;
    const m = (roomMembers as any[]).find((x) => x.userId === greet);
    if (m) setMemberCard(m);
    setGreet(null);
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, [greet, roomMembers]);
  // "Who did you click with?" for a hangout: from its chat card, or a push (?clicks=<id>).
  const [clicksFor, setClicksFor] = useState<number | null>(() => {
    const v = Number(new URLSearchParams(window.location.search).get("clicks"));
    return Number.isFinite(v) && v > 0 ? v : null;
  });
  const openPlan = () => {
    if (hangouts.data && !hangouts.data.canPlan) {
      toast({ title: hangouts.data.cantPlanBecause || "You can't plan a hangout here right now" });
      return;
    }
    setPlanOpen(true);
  };
  // "Host", "Admin" or "New" beside each name in the chat.
  const badgeOf = useMemo(() => {
    const m = new Map<string, ReturnType<typeof memberBadge>>();
    for (const r of (roomMembers as any[] | undefined) ?? []) m.set(r.userId, memberBadge(r.role, r.joinedAt, group?.createdAt));
    return m;
  }, [roomMembers, group?.createdAt]);
  // Waving at someone who just joined: a welcome that @mentions them, so
  // they hear about it, as a reply to the "joined" line.
  const wave = async (joinLine: any) => {
    haptic.tick();
    try {
      await sendMessage.mutateAsync({ content: `👋 Welcome, @${mentionHandle(joinLine.nickname)}!`, contentType: "text", replyToMessageId: joinLine.id });
    } catch (error: any) {
      toast({ title: "Couldn't wave", description: error?.message, variant: "destructive" });
    }
  };
  const answersTo = useMemo(() => {
    const n = new Map<number, number>();
    for (const m of (messages as any[] | undefined) ?? []) if (m.replyToMessageId) n.set(m.replyToMessageId, (n.get(m.replyToMessageId) ?? 0) + 1);
    return n;
  }, [messages]);
  const startEdit = (msg: any) => {
    setActiveMessageId(null);
    setReplyTo(null);
    setEditing(msg);
    setInput(msg.content);
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  // An emptied composer (sent, cancelled) goes back to one line.
  useEffect(() => {
    if (!input && inputRef.current) inputRef.current.style.height = "";
  }, [input]);
  const cancelEdit = () => {
    setEditing(null);
    setInput("");
  };

  // ── Scrolling ──
  // Where this member left off, read once as the room opens (before anything
  // is marked seen): the "New messages" line goes above the first message
  // they haven't read, and the room opens there.
  const { data: seenAtOpen, isFetched: seenFetched } = useQuery<{ lastSeenMessageId: number | null }>({
    queryKey: ["/api/groups", groupId, "seen-at-open"],
    queryFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/seen`, { credentials: "include" });
      if (!res.ok) return { lastSeenMessageId: null };
      return res.json();
    },
    enabled: !!group?.isMember,
    staleTime: Infinity,
    gcTime: 0,
  });
  const seenReady = seenFetched || (!!group && !group.isMember);
  const firstUnreadRef = useRef<number | null | undefined>(undefined);
  if (firstUnreadRef.current === undefined && seenReady && messages) {
    const lastSeen = seenAtOpen?.lastSeenMessageId ?? null;
    firstUnreadRef.current = lastSeen === null
      ? null
      : (messages as any[]).find((m) => m.id > lastSeen && m.userId !== user?.id && !m.beforeJoin)?.id ?? null;
  }
  const firstUnreadId = firstUnreadRef.current ?? null;

  const older = useOlderRoomMessages(groupId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const initialScrollDone = useRef(false);
  const restoreRef = useRef<{ height: number; top: number } | null>(null);
  const newestRef = useRef<string | null>(null);
  const [farFromBottom, setFarFromBottom] = useState(false);
  const [missed, setMissed] = useState(0);
  const scrollToBottom = (smooth = true) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    setMissed(0);
  };
  const loadOlder = async () => {
    const el = scrollRef.current;
    if (!el || older.loading || older.done) return;
    restoreRef.current = { height: el.scrollHeight, top: el.scrollTop };
    const got = await older.loadOlder();
    if (!got) restoreRef.current = null;
  };
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    atBottomRef.current = fromBottom < 80;
    setFarFromBottom(fromBottom > 400);
    if (atBottomRef.current) setMissed(0);
    if (initialScrollDone.current && el.scrollTop < 300) void loadOlder();
  };

  // A first page shorter than a full page is everything there is.
  useEffect(() => {
    if (messages && !initialScrollDone.current && (messages as any[]).filter((m) => m.id > 0).length < ROOM_PAGE_SIZE) older.setDone(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);
  // Leaving: keep only the newest page in the copy saved on the phone.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => { older.trim(); }, [groupId]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !messages) return;
    const list = messages as any[];
    const last = list[list.length - 1];
    const newestKey = last ? `${last.id}` : null;

    // Older messages were added above: stay on the message being read.
    if (restoreRef.current) {
      el.scrollTop = el.scrollHeight - restoreRef.current.height + restoreRef.current.top;
      restoreRef.current = null;
      newestRef.current = newestKey;
      return;
    }

    // Opening the room: a linked message, else the first unread, else the bottom.
    if (!initialScrollDone.current) {
      if (!seenReady || list.length === 0) return;
      initialScrollDone.current = true;
      newestRef.current = newestKey;
      const target = highlightMsgId ?? firstUnreadId;
      const node = target ? document.getElementById(highlightMsgId ? `msg-${target}` : "new-messages-line") : null;
      if (node) {
        node.scrollIntoView({ block: highlightMsgId ? "center" : "start" });
        if (highlightMsgId) setTimeout(() => setHighlightedMsgId(null), 3000);
      } else {
        el.scrollTop = el.scrollHeight;
      }
      onScroll();
      return;
    }

    // Something new at the bottom: follow it if you were there or sent it,
    // otherwise count it on the jump-to-latest button.
    if (newestKey !== newestRef.current) {
      const prevIdx = list.findIndex((m) => `${m.id}` === newestRef.current);
      const added = prevIdx >= 0 ? list.slice(prevIdx + 1) : last ? [last] : [];
      newestRef.current = newestKey;
      const mine = added.some((m) => m.userId === user?.id || m.id < 0);
      if (atBottomRef.current || mine) {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      } else {
        setMissed((n) => n + added.filter((m) => m.userId !== user?.id).length);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, seenReady]);
  useKeyboardScroll(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }));

  // Advances this viewer's own read watermark once they've actually been
  // shown the latest message — mirrors the read-marking-on-real-view
  // reasoning already used for stories, just for "message info" read counts
  // instead of a view counter.
  // Not a message still on its way (those have a temporary negative id).
  const latestMessageId = messages?.filter((m: any) => m.id > 0).slice(-1)[0]?.id ?? null;
  useEffect(() => {
    if (isMember && latestMessageId !== null && seenReady) markSeen.mutate(latestMessageId);
    // Its "replied to you" and "mentioned you" leave the phone's tray too.
    if (document.visibilityState === "visible") void clearTrayFor(`lounge-${groupId}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMember, latestMessageId, seenReady]);

  // The Lounge list's badges and previews: fresh on the way back.
  useEffect(() => () => {
    queryClient.invalidateQueries({ queryKey: ["/api/lounge/groups"] });
  }, [queryClient]);

  const messagesMap = useMemo(() => {
    const map: Record<number, any> = {};
    messages?.forEach((m: any) => { map[m.id] = m; });
    return map;
  }, [messages]);

  const startReply = (msg: any) => {
    setReplyTo(msg);
    setActiveMessageId(null);
    haptic.tick();
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  // The quote above a reply goes to the message it answers.
  const jumpTo = async (messageId: number) => {
    let el = document.getElementById(`msg-${messageId}`);
    // Further back than what's loaded (a pin, an old reply): page back to it.
    for (let tries = 0; !el && tries < 10 && !older.done; tries++) {
      if (!(await older.loadOlder())) break;
      await new Promise((r) => setTimeout(r, 60));
      el = document.getElementById(`msg-${messageId}`);
    }
    if (!el) {
      toast({ title: "That message is too far back to show" });
      return;
    }
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedMsgId(messageId);
    window.setTimeout(() => setHighlightedMsgId((cur) => (cur === messageId ? null : cur)), 1800);
  };

  // A private chat with someone from the room: paid plans only (server/gate.ts,
  // group_chat_request). Ember opens the chat straight away; Spark and Flame
  // send a request they accept; Free sees what unlocks it.
  const startPrivateChat = (targetId: string) => {
    setActiveMessageId(null);
    setMemberCard(null);
    paywall.guard("group_chat_request", async () => {
      try {
        const result = await createChatRequest.mutateAsync({ targetId, groupId });
        if (result.status === "matched" || result.status === "already_matched") {
          const matchId = result.match?.id;
          if (matchId && (result.status === "matched" || result.match?.status === "matched")) {
            setLocation(`/chat/${matchId}?from=/lounge/group/${groupId}`);
          } else {
            toast({ title: "You two are already connected", description: "Look for them in Likes or Chats." });
          }
        } else {
          toast({ title: "Request sent", description: "They'll get a message to accept your private chat." });
        }
      } catch (err) {
        const m = err instanceof Error ? err.message : "Failed to send request.";
        toast({ title: "Couldn't send that", description: m.replace(/^\d+:\s*/, ""), variant: "destructive" });
      }
    });
  };

  const handleSend = async () => {
    if (editing) {
      const text = input.trim();
      if (!text) return;
      try {
        await editMessage.mutateAsync({ messageId: editing.id, content: text });
        setEditing(null);
        setInput("");
      } catch (error: any) {
        toast({ title: "Couldn't edit that", description: error?.message, variant: "destructive" });
      }
      return;
    }
    if (!input.trim() || slow.left > 0) return;
    const text = input;
    setInput("");
    presence.sent();
    haptic.send();
    const payload: any = { content: text, contentType: "text" };
    if (replyTo) {
      payload.replyToMessageId = replyTo.id;
      setReplyTo(null);
    }
    // No connection: it waits in the outbox and sends itself later.
    if (navigator.onLine === false) {
      enqueue("group", groupId, text, payload.replyToMessageId);
      return;
    }
    try {
      await sendMessage.mutateAsync(payload);
      slow.sent();
      // Said something: the suggested first lines can go.
      queryClient.setQueryData([`/api/groups/${groupId}/posting`], (p: any) => (p ? { ...p, hasPosted: true } : p));
    } catch (error: any) {
      if (isConnectionError(error)) {
        enqueue("group", groupId, text, payload.replyToMessageId);
        return;
      }
      // Not sent (slow mode, a pause, the rules): keep what they wrote.
      setInput((cur) => cur || text);
      queryClient.invalidateQueries({ queryKey: [`/api/groups/${groupId}/posting`] });
      toast({ title: "Couldn't send that", description: error?.message || "Must join group first.", variant: "destructive" });
    }
  };

  const handleJoin = async () => {
    try {
      const result = await joinGroup.mutateAsync(groupId);
      if (result.status === "requested") {
        toast({ title: "Request Sent", description: "Your join request has been sent." });
      } else {
        setHasJoined(true);
        toast({ title: "Joined!", description: `You're now part of ${group?.name}.` });
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "";
      if (errMsg.includes("Already")) {
        setHasJoined(true);
      } else {
        toast({ title: "Error", description: errMsg || "Failed to join.", variant: "destructive" });
      }
    }
  };

  const handleImageUpload = async (file: File) => {
    const formData = new FormData();
    formData.append("image", file);
    try {
      const res = await fetch("/api/uploads/image", { method: "POST", body: formData, credentials: "include" });
      if (!res.ok) throw new Error("Upload failed");
      const data = await res.json();
      await sendMessage.mutateAsync({ content: "", contentType: "image", mediaUrl: data.url || data.imageUrl });
    } catch {
      toast({ title: "Error", description: "Failed to upload image.", variant: "destructive" });
    }
  };

  // Shows on the message straight away; undone if the server refuses.
  const handleReact = (messageId: number, reaction: string) => {
    setActiveMessageId(null);
    addReaction.mutate({ messageId, reaction });
  };

  const handleDeleteOwn = async (messageId: number) => {
    try {
      await deleteOwnMsg.mutateAsync(messageId);
      toast({ title: "Message deleted" });
    } catch {
      toast({ title: "Error", description: "Failed to delete.", variant: "destructive" });
    }
    setActiveMessageId(null);
  };

  const submitReport = async () => {
    if (!reportTarget) return;
    setReportBusy(true);
    try {
      await apiRequest("POST", `/api/users/${reportTarget.userId}/report`, {
        reason: reportReason.trim(),
        evidence: [{ type: "group_message", id: reportTarget.messageId }],
      });
      toast({ title: "Report sent", description: "Our team will review it." });
      setReportTarget(null);
      setReportReason("");
    } catch {
      toast({ title: "Could not send report", variant: "destructive" });
    } finally {
      setReportBusy(false);
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: "Copied to clipboard" });
    setActiveMessageId(null);
  };

  if (!groupId || isNaN(groupId)) {
    backTo("/lounge");
    return null;
  }

  return (
    <div className="h-dvh flex flex-col" style={{ background: INK }}>
      <div
        className="px-4 py-3 flex items-center gap-3 sticky top-0 z-50"
        style={{
          background: SURFACE2,
          borderBottom: `1px solid ${LINE}`,
        }}
      >
        <IconButton label={small ? "Back" : "Back to the Lounge"} onClick={() => (small ? goBack("/friends/chats") : backTo("/lounge"))} className="-ml-2" data-testid="button-back-lounge">
          <ArrowLeft className="w-5 h-5" />
        </IconButton>
        <button
          onClick={() => setLocation(`/lounge/group/${groupId}/info`)}
          className="w-10 h-10 rounded-[12px] overflow-hidden shrink-0 flex items-center justify-center"
          style={{ background: group ? `linear-gradient(135deg, ${avatarColor(String(groupId))}, ${avatarColor(group.name || "")})` : SURFACE2, border: `1px solid ${LINE}` }}
          data-testid="img-group-avatar"
        >
          {group?.iconUrl || group?.groupPhotoUrl ? (
            <img src={sized(group.iconUrl || group.groupPhotoUrl, 160)} alt="" className="w-full h-full object-cover" />
          ) : (
            <span style={{ ...SERIF, color: "#FFFFFF", fontSize: "17px" }}>{(group?.name || "G")[0].toUpperCase()}</span>
          )}
        </button>
        <button
          onClick={() => setLocation(`/lounge/group/${groupId}/info`)}
          className="flex-1 min-w-0 text-left"
          data-testid="button-open-group-header"
        >
          <h2 className="truncate font-display text-vf-text text-[19px] leading-tight" data-testid="text-group-name">
            {group?.name || "Room"}
          </h2>
          <p className="vf-label text-vf-faint mt-0.5">
            {group?.memberCount ? `${group.memberCount} member${group.memberCount === 1 ? "" : "s"}` : "New room"}
            {presence.here > 1 && <span style={{ color: MINT }} data-testid="text-here-now">{` · ${presence.here} here now`}</span>}
          </p>
        </button>
        <IconButton label="Room info" onClick={() => setLocation(`/lounge/group/${groupId}/info`)} className="-mr-2" data-testid="button-group-info">
          <Info className="w-5 h-5" />
        </IconButton>
      </div>

      {liveGame && isMember && (
        <button
          onClick={() => setLocation(`/lounge/group/${groupId}/games/${liveGame.id}`)}
          className="vf-press flex items-center gap-3 px-4 py-2.5 text-left border-b border-vf-ember/25 bg-vf-ember/[0.08]"
          data-testid="banner-live-game"
        >
          <span className="relative flex w-2.5 h-2.5 shrink-0">
            <span className="absolute inset-0 rounded-full bg-vf-ember motion-safe:animate-ping opacity-60" />
            <span className="relative w-2.5 h-2.5 rounded-full bg-vf-ember" />
          </span>
          <span className="flex-1 min-w-0 text-[14px] text-vf-text truncate">
            {gameName(liveGame.kind)} live{liveGame.playing > 0 ? ` · ${liveGame.playing} playing` : ""}
          </span>
          <span className="text-[14px] font-semibold text-vf-ember shrink-0">Join</span>
        </button>
      )}

      {isMember && <GameNightBanner groupId={groupId} liveGameShown={!!liveGame} />}
      <ReportsWaitingBar groupId={groupId} enabled={!!isMember && !!isAdmin} />
      {isMember && <HangoutBanner groupId={groupId} onOpen={(id) => { if (id) void jumpTo(id); }} />}
      {isMember && (
        <PinnedBar
          pins={pins.pins}
          canUnpin={!!isAdmin}
          onOpen={(id) => void jumpTo(id)}
          onUnpin={(id) => pins.unpin(id).catch((e) => toast({ title: "Couldn't unpin that", description: e?.message, variant: "destructive" }))}
        />
      )}

      <div className="relative flex-1 min-h-0 flex flex-col">
      <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-y-auto p-4 space-y-1" onClick={() => setActiveMessageId(null)} data-testid="room-scroll">
        {!msgsLoading && messages && messages.length > 0 && (
          <div className="flex justify-center py-2" data-testid="room-history-top">
            {older.loading ? (
              <Loader2 className="w-4 h-4 animate-spin" style={{ color: MUTED }} aria-label="Loading earlier messages" />
            ) : older.done ? (
              <span style={{ fontSize: "11.5px", color: FAINT }}>
                {group?.privacyMode === "open" ? "Start of the conversation" : "Messages from before you joined stay hidden in this room"}
              </span>
            ) : (
              <button type="button" onClick={(e) => { e.stopPropagation(); void loadOlder(); }} style={{ fontSize: "12px", color: MUTED }} data-testid="button-load-earlier">
                Load earlier messages
              </button>
            )}
          </div>
        )}
        {msgsLoading ? (
          <ChatSkeleton />
        ) : messages && messages.length > 0 ? (
          messages.map((msg: any, idx: number) => {
            const isMe = msg.userId === user?.id;
            const prevMsg = idx > 0 ? messages[idx - 1] : null;
            const showDate = idx === 0 || !isSameDay(prevMsg!.createdAt, msg.createdAt);
            const groupedWithPrev = !!prevMsg && !showDate && !isNotice(prevMsg) && prevMsg.userId === msg.userId && isSameDay(prevMsg.createdAt, msg.createdAt);
            const isDeleted = msg.isDeletedByAdmin || msg.deletedForEveryone;
            const repliedMsg = msg.replyToMessageId ? messagesMap[msg.replyToMessageId] : null;

            const groupedReactions: Record<string, number> = {};
            msg.reactions?.forEach((r: any) => {
              groupedReactions[r.reaction] = (groupedReactions[r.reaction] || 0) + 1;
            });

            const initials = (msg.nickname || "?")[0]?.toUpperCase();
            // Your own "joined" line says it already.
            const joinedHere = !msg.beforeJoin && !!prevMsg?.beforeJoin && !(msg.contentType === "system" && msg.userId === user?.id);

            return (
              <div key={msg.id}>
                {joinedHere && <ChatLine label="You joined here" testId="line-you-joined" />}
                {msg.id === firstUnreadId && <ChatLine id="new-messages-line" label="New messages" accent testId="line-new-messages" />}
                {showDate && (
                  <div className="flex justify-center my-4">
                    <span
                      style={{
                        fontSize: "11px",
                        color: MUTED,
                        background: SURFACE2,
                        borderRadius: "100px",
                        padding: "2px 12px",
                        border: `1px solid ${LINE}`,
                      }}
                      data-testid={`date-separator-${idx}`}
                    >
                      {formatDateSeparator(msg.createdAt)}
                    </span>
                  </div>
                )}

                {msg.contentType === "system" ? (
                  <JoinLine msg={msg} mine={msg.userId === user?.id} wave={!!isMember && canWave(msg, user?.id, messages as any[])} onWave={() => void wave(msg)} />
                ) : msg.contentType === "prompt" ? (
                  <PromptCard msg={msg} answers={answersTo.get(msg.id) ?? 0} onAnswer={() => (isMember ? startReply(msg) : undefined)} />
                ) : (
                <SwipeReplyRow enabled={!!isMember && !isDeleted && !msg.pending} onReply={() => startReply(msg)}>
                <div
                  id={`msg-${msg.id}`}
                  className={`flex ${isMe ? "justify-end" : "justify-start"} ${groupedWithPrev ? "mb-0.5" : "mb-2"} transition-all duration-500`}
                  style={highlightedMsgId === msg.id ? { background: "hsl(var(--vf-ember) / 0.12)", borderRadius: "12px", marginLeft: "-8px", marginRight: "-8px", paddingLeft: "8px", paddingRight: "8px" } : undefined}
                  data-testid={`message-${msg.id}`}
                >
                  {!isMe && (
                    groupedWithPrev ? (
                      <div className="w-8 mr-2 shrink-0" />
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setMemberCard({ userId: msg.userId, nickname: msg.nickname, gender: msg.gender, subscriptionTier: msg.subscriptionTier }); }}
                        className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 mr-2 self-end"
                        style={{ background: avatarColor(msg.userId), fontSize: "12px", fontWeight: 600, color: "#FFFFFF" }}
                        aria-label={`${msg.nickname || "Member"}: options`}
                        data-testid={`avatar-${msg.id}`}
                      >
                        {initials}
                      </button>
                    )
                  )}

                  <div className="max-w-[75%]">
                    {!isMe && !groupedWithPrev && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setMemberCard({ userId: msg.userId, nickname: msg.nickname, gender: msg.gender, subscriptionTier: msg.subscriptionTier }); }}
                        className="flex items-center gap-1 ml-1 mb-0.5 text-left"
                        style={{ fontSize: "12.5px", color: MUTED, fontWeight: 500 }}
                        data-testid={`nickname-${msg.id}`}
                      >
                        {msg.nickname || "Anonymous"}
                        <MemberBadge label={badgeOf.get(msg.userId) ?? null} />
                        {msg.subscriptionTier === "vip" && (
                          <Crown className="w-3 h-3 shrink-0" style={{ color: TEXT }} />
                        )}
                        {genderLabel(msg.gender) && (
                          <span
                            className="font-mono uppercase tracking-[0.08em]"
                            style={{ fontSize: "9.5px", color: FAINT }}
                            data-testid={`gender-${msg.id}`}
                          >
                            · {genderLabel(msg.gender)}
                          </span>
                        )}
                      </button>
                    )}

                    <Popover
                      open={activeMessageId === msg.id && !isDeleted}
                      onOpenChange={(open) => {
                        if (!isDeleted && !msg.pending) setActiveMessageId(open ? msg.id : null);
                      }}
                    >
                      <PopoverTrigger asChild>
                        <div
                          role={isDeleted ? undefined : "button"}
                          tabIndex={isDeleted ? undefined : 0}
                          onKeyDown={(e) => {
                            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                              e.preventDefault();
                              (e.currentTarget as HTMLElement).click();
                            }
                          }}
                          className={`px-4 py-2.5 text-sm leading-relaxed break-words whitespace-pre-wrap ${isDeleted ? "" : "cursor-pointer"}`}
                          style={{
                            borderRadius: isMe ? "18px 18px 4px 18px" : "18px 18px 18px 4px",
                            opacity: msg.pending ? 0.7 : 1,
                            ...(isDeleted
                              ? { background: ELEVATED, color: MUTED, fontStyle: "italic" }
                                : isMe
                                ? {
                                    background: "hsl(var(--vf-ember) / 0.16)",
                                    border: "1px solid hsl(var(--vf-ember) / 0.25)",
                                    color: TEXT,
                                  }
                                : {
                                    background: ELEVATED,
                                    color: TEXT,
                                  }),
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!isDeleted && !msg.pending) setActiveMessageId(activeMessageId === msg.id ? null : msg.id);
                          }}
                        >
                          {repliedMsg && !isDeleted && (
                            <div
                              role="button"
                              onClick={(e) => { e.stopPropagation(); jumpTo(repliedMsg.id); }}
                              data-testid={`reply-quote-${msg.id}`}
                              className="mb-1.5 p-1.5"
                              style={{
                                borderRadius: "6px",
                                borderLeft: "2px solid hsl(var(--vf-ember))",
                                background: isMe ? "hsl(var(--vf-ember) / 0.10)" : "hsl(var(--vf-ember) / 0.12)",
                                fontSize: "12px",
                              }}
                            >
                              <span className="font-medium" style={{ color: EMBER }}>
                                {repliedMsg.nickname || "Anonymous"}
                              </span>
                              <p className="truncate" style={{ color: MUTED }}>
                                {repliedMsg.content}
                              </p>
                            </div>
                          )}
                          {isDeleted ? (
                            removedLine(msg)
                          ) : msg.contentType === "image" && msg.mediaUrl ? (
                            <img src={sized(msg.mediaUrl, 800)} alt="shared" className="rounded-lg max-w-[250px] max-h-[300px] object-cover" data-testid={`image-${msg.id}`} />
                          ) : msg.contentType === "video" && msg.mediaUrl ? (
                            <video src={msg.mediaUrl} className="rounded-lg max-w-[250px] max-h-[300px]" controls data-testid={`video-${msg.id}`} />
                          ) : msg.contentType === "poll" ? (
                            <PollBubble messageId={msg.id} groupId={groupId} />
                          ) : msg.contentType === "hangout" ? (
                            <HangoutBubble msg={msg} groupId={groupId} onClicks={setClicksFor} />
                          ) : msg.contentType === "game" ? (
                            <GameBubble messageId={msg.id} groupId={groupId} />
                          ) : msg.contentType === "voice" ? (
                            <RoomVoiceBubble msg={msg} isMe={isMe} />
                          ) : parseDestiraLink(msg.content) ? (
                            <LinkPreviewCard content={msg.content} />
                          ) : (
                            withMentions(msg.content)
                          )}
                        </div>
                      </PopoverTrigger>
                      {!isDeleted && (
                        <PopoverContent
                          className="w-auto p-2"
                          side="bottom"
                          align={isMe ? "end" : "start"}
                          collisionPadding={12}
                          style={{ background: SURFACE2, border: `1px solid ${LINE}` }}
                        >
                          <div className="flex items-center gap-1 mb-2 flex-wrap">
                            {REACTIONS.map(({ key, Icon }) => (
                              <button aria-label={`React with ${key}`}
                                key={key}
                                onClick={() => handleReact(msg.id, key)}
                                className="w-8 h-8 rounded-full flex items-center justify-center btn-press transition-colors"
                                style={{ color: MUTED }}
                                data-testid={`reaction-${key}-${msg.id}`}
                              >
                                <Icon className="w-4 h-4" />
                              </button>
                            ))}
                          </div>
                          <div className="flex flex-col gap-0.5">
                            {((): MessageAction[] => [
                              {
                                icon: <Reply className="w-4 h-4 mr-2" />,
                                label: "Reply",
                                onClick: () => startReply(msg),
                                testId: `action-reply-${msg.id}`,
                              },
                              {
                                icon: <Star className={`w-4 h-4 mr-2 ${msg.isStarred ? "fill-yellow-400 text-yellow-400" : ""}`} />,
                                label: msg.isStarred ? "Unstar" : "Star",
                                onClick: async () => {
                                  setActiveMessageId(null);
                                  try {
                                    if (msg.isStarred) {
                                      await unstarMessage.mutateAsync({ messageId: msg.id });
                                      toast({ title: "Message unstarred" });
                                    } else {
                                      await starMessage.mutateAsync({ messageId: msg.id });
                                      toast({ title: "Message starred" });
                                    }
                                  } catch {}
                                },
                                testId: `action-star-${msg.id}`,
                              },
                              ...(msg.contentType === "text" ? [{
                                icon: <Copy className="w-4 h-4 mr-2" />,
                                label: "Copy",
                                onClick: () => handleCopy(msg.content),
                                testId: `action-copy-${msg.id}`,
                              }] : []),
                              ...(canEdit(msg, user?.id) ? [{
                                icon: <Pencil className="w-4 h-4 mr-2" />,
                                label: "Edit",
                                onClick: () => startEdit(msg),
                                testId: `action-edit-${msg.id}`,
                              }] : []),
                              ...(isAdmin && msg.id > 0 ? [{
                                icon: pins.isPinned(msg.id) ? <PinOff className="w-4 h-4 mr-2" /> : <Pin className="w-4 h-4 mr-2" />,
                                label: pins.isPinned(msg.id) ? "Unpin" : "Pin",
                                onClick: () => {
                                  setActiveMessageId(null);
                                  (pins.isPinned(msg.id) ? pins.unpin(msg.id) : pins.pin(msg.id))
                                    .catch((e: any) => toast({ title: "Couldn't change the pins", description: e?.message, variant: "destructive" }));
                                },
                                testId: `action-pin-${msg.id}`,
                              }] : []),
                              ...(isMe ? [{
                                icon: <CheckCheck className="w-4 h-4 mr-2" />,
                                label: "Message info",
                                onClick: () => { setMessageInfoId(msg.id); setActiveMessageId(null); },
                                testId: `action-message-info-${msg.id}`,
                              }] : []),
                              ...(isMe ? [{
                                icon: <Trash2 className="w-4 h-4 mr-2" />,
                                label: "Delete",
                                onClick: () => handleDeleteOwn(msg.id),
                                testId: `action-delete-${msg.id}`,
                                danger: true,
                              }] : []),
                              ...(!isMe ? [{
                                icon: <MessageSquarePlus className="w-4 h-4 mr-2" />,
                                label: "Message privately",
                                onClick: () => startPrivateChat(msg.userId),
                                testId: `action-chat-request-${msg.id}`,
                              }] : []),
                              ...(!isMe ? [{
                                icon: <Flag className="w-4 h-4 mr-2" />,
                                label: "Report",
                                onClick: () => {
                                  setReportTarget({ userId: msg.userId, messageId: msg.id });
                                  setActiveMessageId(null);
                                },
                                testId: `action-report-${msg.id}`,
                                danger: true,
                              }] : []),
                              ...(isAdmin && !isMe ? [{
                                icon: <Trash2 className="w-4 h-4 mr-2" />,
                                label: "Remove with a reason",
                                onClick: () => { setRemoveTarget(msg); setActiveMessageId(null); },
                                testId: `action-admin-delete-${msg.id}`,
                                danger: true,
                              }] : []),
                            ])().map((action) => (
                              <button
                                key={action.testId}
                                onClick={action.onClick}
                                className="flex items-center w-full px-3 py-1.5 text-sm rounded-md btn-press transition-colors text-left"
                                style={{
                                  color: action.danger ? "var(--vf-danger)" : TEXT,
                                  background: "transparent",
                                }}
                                data-testid={action.testId}
                              >
                                {action.icon}
                                {action.label}
                              </button>
                            ))}
                          </div>
                        </PopoverContent>
                      )}
                    </Popover>

                    {Object.keys(groupedReactions).length > 0 && (
                      <div className={`flex items-center gap-1 mt-1 flex-wrap ${isMe ? "justify-end" : "justify-start"} px-2`}>
                        {Object.entries(groupedReactions).map(([reaction, count]) => {
                          const RIcon = REACTION_ICONS[reaction];
                          return RIcon ? (
                            <span
                              key={reaction}
                              className="text-xs gap-1 px-1.5 py-0.5 flex items-center"
                              style={{ background: ELEVATED, borderRadius: "100px", border: `1px solid ${LINE}`, color: MUTED }}
                              data-testid={`reactions-${reaction}-${msg.id}`}
                            >
                              <RIcon className="w-3 h-3" /> {count}
                            </span>
                          ) : null;
                        })}
                      </div>
                    )}

                    <p
                      className={`mt-0.5 px-2 ${isMe ? "text-right" : "text-left"}`}
                      style={{ fontSize: "10px", color: MUTED }}
                    >
                      {formatTime(msg.createdAt)}
                      {msg.editedAt && !msg.isDeletedByAdmin && !msg.deletedForEveryone ? " · edited" : ""}
                    </p>
                  </div>
                </div>
                </SwipeReplyRow>
                )}
              </div>
            );
          })
        ) : (
          // Someone who hasn't joined can't read the chat (the server sends
          // them none), so "Nothing here yet" would call a busy room empty.
          !isMember ? (
            <div className="py-6 max-w-sm mx-auto">
            {group?.privacyMode === "open" && <RoomPeek groupId={groupId} />}
            <div className="text-center py-10" data-testid="room-preview-empty">
              <p className="mb-2" style={{ ...SERIF, color: TEXT, fontSize: "22px" }}>
                {group?.memberCount ? (group?.privacyMode === "open" ? "Join the conversation." : "Join to read along.") : "Be the first in."}
              </p>
              {group?.description && (
                <p className="text-sm mb-2" style={{ color: TEXT }}>{group.description}</p>
              )}
              <p className="text-sm" style={{ color: MUTED }}>
                {group?.memberCount
                  ? `${group.memberCount} ${group.memberCount === 1 ? "person is" : "people are"} in this room. ${group?.privacyMode === "open" ? "Join to see everything and say hello." : "Join to see the chat and say hello."}`
                  : "Join and say the first thing. The rest will follow."}
              </p>
            </div>
            </div>
          ) : (
          <div className="text-center py-16 max-w-sm mx-auto">
            <p className="mb-2" style={{ ...SERIF, color: TEXT, fontSize: "22px" }}>Nothing here yet.</p>
            <p className="text-sm" style={{ color: MUTED }}>
              Say the first thing. Your twin learns most from how you are with your own people.
            </p>
          </div>
          )
        )}
        <OutboxBubbles kind="group" targetId={groupId} />
        <div ref={messagesEndRef} />
        <LiveRegion text={announcement} />
      </div>
      {(farFromBottom || missed > 0) && (
        <button
          type="button"
          onClick={() => scrollToBottom()}
          className="absolute right-4 bottom-3 z-10 flex items-center gap-1.5 rounded-full px-3 h-10 shadow-lg vf-press"
          style={{ background: ELEVATED, border: `1px solid ${LINE}`, color: TEXT }}
          aria-label={missed > 0 ? `${missed} new message${missed === 1 ? "" : "s"}, jump to latest` : "Jump to latest"}
          data-testid="button-jump-latest"
        >
          {missed > 0 && <span className="text-[12.5px] font-semibold" style={{ color: EMBER }}>{missed} new</span>}
          <ChevronDown className="w-5 h-5" />
        </button>
      )}
      </div>

      <div style={{ background: SURFACE2, borderTop: `1px solid ${LINE}` }}>
        {isMember && (
          <div className="px-4 pt-2.5 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: MINT }} />
            <span style={{ ...MONO, color: MINT }}>Your twin is listening in this room</span>
          </div>
        )}
        {editing && (
          <div className="px-4 pt-2 flex items-center gap-2" data-testid="bar-editing">
            <div className="flex-1 min-w-0 p-2 text-xs" style={{ background: ELEVATED, borderRadius: "8px", borderLeft: `2px solid ${EMBER}` }}>
              <span className="font-medium" style={{ color: EMBER }}>Editing message</span>
              <p className="truncate" style={{ color: MUTED }}>{editing.content}</p>
            </div>
            <button aria-label="Cancel editing" className="w-7 h-7 flex items-center justify-center btn-press rounded-full" style={{ color: MUTED }} onClick={cancelEdit} data-testid="button-cancel-edit">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {replyTo && !editing && (
          <div className="px-4 pt-2 flex items-center gap-2">
            <div
              className="flex-1 min-w-0 p-2 text-xs"
              style={{ background: ELEVATED, borderRadius: "8px", borderLeft: `2px solid ${EMBER}` }}
            >
              <span className="font-medium" style={{ color: EMBER }}>{replyTo.nickname || "Anonymous"}</span>
              <p className="truncate" style={{ color: MUTED }}>{replyTo.content}</p>
            </div>
            <button aria-label="Cancel reply"
              className="w-7 h-7 flex items-center justify-center btn-press rounded-full"
              style={{ color: MUTED, background: "transparent" }}
              onClick={() => setReplyTo(null)}
              data-testid="button-cancel-reply"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {isMember && <MentionPicker members={roomMembers as any} meId={user?.id} input={input} onPick={setInput} />}
        {isMember && presence.typing.length > 0 && <TypingLine names={presence.typing} />}
        {isMember && posting?.rulesAccepted && posting.hasPosted === false && !input && !editing && !replyTo && (
          <FirstLines onPick={(line) => { setInput(line); requestAnimationFrame(() => inputRef.current?.focus()); }} />
        )}
        {isMember && posting?.rulesAccepted && !posting.mutedUntil && <SlowModeLine seconds={slow.seconds} left={slow.left} />}
        <div className="vf-composer p-3">
          {groupLoading ? (
            // Group membership hasn't loaded yet — showing the join button
            // here (isMember defaults false pre-load) would flash "Join
            // Group to Chat" at existing members for a moment on every
            // visit, so this stays neutral until the real answer is in.
            <div className="w-full flex items-center justify-center" style={{ height: "48px" }}>
              <Loader2 className="w-5 h-5 animate-spin" style={{ color: MUTED }} />
            </div>
          ) : !isMember ? (
            <button
              className="w-full flex items-center justify-center gap-2 font-semibold btn-press"
              onClick={handleJoin}
              disabled={joinGroup.isPending}
              style={{
                background: EMBER,
                color: "hsl(var(--vf-ink))",
                height: "48px",
                borderRadius: "12px",
                border: "none",
              }}
              data-testid="button-join-group"
            >
              {joinGroup.isPending ? <Loader2 className="w-5 h-5 animate-spin" /> : <Users className="w-5 h-5" />}
              {group?.privacyMode === "request-to-join" ? "Ask to join" : "Join the room to chat"}
            </button>
          ) : posting && !posting.rulesAccepted && posting.rulesText ? (
            <RoomRulesCard groupId={groupId} rules={posting.rulesText} />
          ) : posting?.mutedUntil ? (
            <PausedNotice until={posting.mutedUntil} />
          ) : voice.state !== "idle" ? (
            <RecordingBar elapsed={voice.elapsed} onCancel={voice.cancel} onSend={voice.stop} />
          ) : (
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => { e.preventDefault(); handleSend(); }}
            >
              <button aria-label="Attach a photo"
                type="button"
                className="w-9 h-9 flex items-center justify-center btn-press rounded-full"
                style={{ color: MUTED, background: "transparent" }}
                onClick={() => setShowPhotoSource(true)}
                data-testid="button-attach"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              {/* Poll, game and hangout share one button, so the box keeps room to type. */}
              <Popover open={moreOpen} onOpenChange={setMoreOpen}>
                <PopoverTrigger asChild>
                  <button aria-label="More: poll, game or hangout"
                    type="button"
                    className="w-9 h-9 flex items-center justify-center btn-press rounded-full"
                    style={{ color: MUTED, background: "transparent" }}
                    data-testid="button-more"
                  >
                    <Plus className="w-[18px] h-[18px]" />
                  </button>
                </PopoverTrigger>
                <PopoverContent side="top" align="start" className="w-56 p-1.5" style={{ background: SURFACE2, border: `1px solid ${LINE}` }}>
                  {[
                    { label: "Plan a hangout", Icon: MapPin, testId: "button-hangout", run: openPlan },
                    { label: "Start a poll", Icon: BarChart3, testId: "button-poll", run: () => setShowPollDialog(true) },
                    { label: "Games", Icon: Dices, testId: "button-game", run: () => setLocation(`/lounge/group/${groupId}/games`) },
                  ].map(({ label, Icon, testId, run }) => (
                    <button
                      key={testId}
                      type="button"
                      onClick={() => { setMoreOpen(false); run(); }}
                      className="w-full flex items-center gap-3 px-3 h-11 rounded-lg text-left text-[14px] vf-press"
                      style={{ color: TEXT }}
                      data-testid={testId}
                    >
                      <Icon className="w-4 h-4" style={{ color: EMBER }} /> {label}
                    </button>
                  ))}
                </PopoverContent>
              </Popover>
              <textarea
                ref={inputRef}
                value={input}
                rows={1}
                onChange={(e) => {
                  setInput(e.target.value);
                  if (e.target.value.trim()) presence.typed();
                  // Grows with what's written, up to about five lines.
                  e.target.style.height = "auto";
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
                }}
                onKeyDown={(e) => {
                  // A keyboard with a real Enter key sends (Shift+Enter for a new line);
                  // on a phone, Enter is a new line and the button sends.
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !window.matchMedia?.("(pointer: coarse)").matches) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={editing ? "Edit your message" : "Type a message..."}
                className="flex-1 px-4 py-[9px] text-sm outline-none resize-none leading-5"
                style={{
                  background: ELEVATED,
                  borderRadius: "20px",
                  border: `1px solid ${LINE}`,
                  color: TEXT,
                  minHeight: "40px",
                  maxHeight: "120px",
                }}
                data-testid="input-group-message"
              />
              {!input.trim() && !editing && voice.available && mediaAllowed ? (
                <MicButton onStart={voice.start} disabled={voice.sending || slow.left > 0} />
              ) : (
              <button
                type="submit"
                disabled={!input.trim() || sendMessage.isPending || editMessage.isPending || (!editing && slow.left > 0)}
                className="flex items-center justify-center btn-press shrink-0"
                style={{
                  width: "40px",
                  height: "40px",
                  borderRadius: "50%",
                  background: input.trim() && !slow.left ? EMBER : ELEVATED,
                  border: "none",
                  color: input.trim() && !slow.left ? "hsl(var(--vf-ink))" : MUTED,
                  transition: "all 0.2s ease",
                }}
                aria-label="Send"
                data-testid="button-send-group"
              >
                {sendMessage.isPending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
              )}
            </form>
          )}
        </div>
      </div>

      <PhotoSourceSheet open={showPhotoSource} onClose={() => setShowPhotoSource(false)} onFile={handleImageUpload} title="Send a photo" />
      <PollComposerDialog groupId={groupId} open={showPollDialog} onClose={() => setShowPollDialog(false)} />
      <HangoutClicksSheet
        hangoutId={isMember ? clicksFor : null}
        place={hangouts.data?.hangouts.find((h) => h.id === clicksFor)?.place}
        onOpenChange={(v) => { if (!v) setClicksFor(null); }}
      />
      <PlanHangoutSheet
        groupId={groupId}
        open={planOpen}
        onOpenChange={setPlanOpen}
        onPlanned={() => queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] })}
      />
      <MessageInfoDialog groupId={groupId} messageId={messageInfoId} onClose={() => setMessageInfoId(null)} />
      <RemoveMessageSheet groupId={groupId} message={removeTarget} onClose={() => setRemoveTarget(null)} />
      {paywall.sheet}
      <MemberCardSheet
        member={memberCard}
        isMe={memberCard?.userId === user?.id}
        onClose={() => setMemberCard(null)}
        onMessage={(id) => startPrivateChat(id)}
        onMention={(nickname) => {
          setMemberCard(null);
          setInput((cur) => `${cur}${cur && !cur.endsWith(" ") ? " " : ""}@${mentionHandle(nickname)} `);
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
      />

      <Dialog open={!!reportTarget} onOpenChange={(v) => { if (!v) { setReportTarget(null); setReportReason(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Report this message</DialogTitle>
            <DialogDescription>This sends a record to our team for review, citing this exact message.</DialogDescription>
          </DialogHeader>
          <textarea
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
            placeholder="What's going on? (optional)"
            rows={3}
            className="w-full rounded-[12px] border p-3 text-sm outline-none resize-none"
            style={{ background: ELEVATED, borderColor: LINE, color: TEXT }}
            data-testid="input-group-report-reason"
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => { setReportTarget(null); setReportReason(""); }} data-testid="button-cancel-group-report">
              Cancel
            </Button>
            <Button onClick={submitReport} disabled={reportBusy} data-testid="button-submit-group-report">
              {reportBusy ? "Sending…" : "Send report"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** A line across the chat: "New messages", "You joined here". */
function ChatLine({ label, id, accent = false, testId }: { label: string; id?: string; accent?: boolean; testId: string }) {
  const color = accent ? EMBER : FAINT;
  return (
    <div id={id} className="flex items-center gap-3 my-3 scroll-mt-4" data-testid={testId}>
      <span className="flex-1 h-px" style={{ background: color, opacity: 0.45 }} />
      <span style={{ fontSize: "11.5px", fontWeight: 600, color, letterSpacing: "0.02em" }}>{label}</span>
      <span className="flex-1 h-px" style={{ background: color, opacity: 0.45 }} />
    </div>
  );
}
