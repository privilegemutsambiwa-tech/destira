import { useQuery, useMutation, useQueryClient, useInfiniteQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { requestPushNudge } from "@/lib/engagement-prompts";
import { likeDelivered, likeRefused, likeSending, likeWaiting, worthRetrying } from "@/lib/discover-decisions";
import { haptic } from "@/lib/haptics";
import { queryClient } from "@/lib/queryClient";
import { ROOM_PAGE_SIZE } from "@shared/lounge";
import { noteBadMoment } from "@/lib/review-prompt";

export function useIncomingLikes() {
  return useQuery({
    queryKey: ["/api/likes/incoming"],
    queryFn: async () => {
      const res = await fetch("/api/likes/incoming", { credentials: "include" });
      // A failed load must surface as an error, not a fake empty list — an
      // empty list here reads as "nobody likes you," which is a different
      // (and false) claim from "we couldn't check."
      if (!res.ok) throw new Error("Failed to load likes");
      return res.json();
    },
  });
}

export function useOutgoingLikes() {
  return useQuery({
    queryKey: ["/api/likes/outgoing"],
    queryFn: async () => {
      const res = await fetch("/api/likes/outgoing", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load asks");
      return res.json();
    },
  });
}

export function useLikeBack() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (matchId: number) => {
      const res = await fetch(`/api/likes/${matchId}/like-back`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to like back");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/likes/incoming"] });
      queryClient.invalidateQueries({ queryKey: ["/api/likes/outgoing"] });
      queryClient.invalidateQueries({ queryKey: ["/api/matches"] });
    },
  });
}

export function useMatches() {
  return useQuery({
    queryKey: ["/api/matches"],
    queryFn: async () => {
      const res = await fetch("/api/matches", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch matches");
      return res.json();
    },
  });
}

// Free, uncounted, and permanent — a passed profile never comes back into
// Discover for this viewer. No cache invalidation needed: Discover removes
// the card from its own local state the instant the tap lands, well before
// this request resolves.
/** The like didn't reach the server yet. It's saved on the device and goes
 *  out by itself (lib/discover-decisions), so it isn't a failure to retry. */
export class LikeWaitingError extends Error {
  constructor() {
    super("Your like will go through when you're back online.");
    this.name = "LikeWaitingError";
  }
}

export function useCreateMatch() {
  const queryClient = useQueryClient();
  return useMutation({
    // Run even with no connection: offline it should be saved for later, not
    // paused with the tap left hanging.
    networkMode: "always",
    mutationFn: async (targetId: string) => {
      likeSending(targetId);
      let res: Response;
      try {
        res = await fetch("/api/matches", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetId }),
          credentials: "include",
        });
      } catch {
        likeWaiting(targetId);
        throw new LikeWaitingError();
      }
      if (res.ok) {
        likeDelivered(targetId);
        return res.json();
      }
      if (worthRetrying(res.status)) {
        likeWaiting(targetId);
        throw new LikeWaitingError();
      }
      const data = await res.json().catch(() => null);
      if (res.status === 409) likeDelivered(targetId);
      else likeRefused(targetId);
      if (res.status === 403 && data?.upgradeRequired) {
        throw new UpgradeRequiredError(data.message || "Upgrade required", data.requiredTier);
      }
      throw new Error(data?.message || "Failed to request match");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/matches"] });
      queryClient.invalidateQueries({ queryKey: ["/api/likes/outgoing"] });
      queryClient.invalidateQueries({ queryKey: ["/api/likes/incoming"] });
      queryClient.invalidateQueries({ queryKey: ["/api/daily-picks"] });
    },
  });
}

export function useRespondToMatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ matchId, action }: { matchId: number; action: "accept" | "reject" }) => {
      const res = await fetch(`/api/matches/${matchId}/respond`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to respond to match");
      return res.json();
    },
    // A pass leaves the list at once; it comes back if the server refuses.
    onMutate: async ({ matchId, action }) => {
      if (action !== "reject") return;
      const key = ["/api/likes/incoming"];
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old: any) =>
        old && Array.isArray(old.likes) ? { ...old, likes: old.likes.filter((l: any) => l.matchId !== matchId) } : old,
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context) queryClient.setQueryData(["/api/likes/incoming"], context.previous);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/matches"] });
      queryClient.invalidateQueries({ queryKey: ["/api/likes/incoming"] });
      queryClient.invalidateQueries({ queryKey: ["/api/likes/outgoing"] });
    },
  });
}

export function useSoftDeleteChat() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (matchId: number) => {
      const res = await fetch(`/api/matches/${matchId}/soft-delete`, {
        method: "PUT",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to delete chat");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/matches"] }),
  });
}

export function useUnmatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (matchId: number) => {
      const res = await fetch(`/api/matches/${matchId}/unmatch`, {
        method: "PUT",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to unmatch");
      return res.json();
    },
    onSuccess: () => {
      noteBadMoment();
      return queryClient.invalidateQueries({ queryKey: ["/api/matches"] });
    },
  });
}

export function useInterviews() {
  return useQuery({
    queryKey: ["/api/interviews"],
    queryFn: async () => {
      const res = await fetch("/api/interviews", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch interviews");
      return res.json();
    },
  });
}

export function useChatThreads(filter?: string) {
  return useQuery({
    queryKey: ["/api/chat/threads", filter],
    staleTime: 10_000,
    refetchInterval: 30_000,
    queryFn: async () => {
      const url = filter && filter !== "all" ? `/api/chat/threads?filter=${filter}` : "/api/chat/threads";
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
  });
}

// Free tier gets `count` with an empty list; Spark+ gets the list too — never
// a boolean "blurred" flag on individual rows, the list itself is just empty.
export function useStoryViewers(storyId: number | null) {
  return useQuery({
    queryKey: ["/api/stories", storyId, "viewers"],
    enabled: storyId !== null,
    queryFn: async () => {
      const res = await fetch(`/api/stories/${storyId}/viewers`, { credentials: "include" });
      if (!res.ok) return { count: 0, viewers: [], seeStoryEngagers: false };
      return res.json();
    },
  });
}

export function useStoryLikers(storyId: number | null) {
  return useQuery({
    queryKey: ["/api/stories", storyId, "likes"],
    enabled: storyId !== null,
    queryFn: async () => {
      const res = await fetch(`/api/stories/${storyId}/likes`, { credentials: "include" });
      if (!res.ok) return { count: 0, likers: [], seeStoryEngagers: false };
      return res.json();
    },
  });
}

export function useMarkStoryRepliesRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/stories/mine/replies/read", { method: "POST", credentials: "include" });
      if (!res.ok) throw new Error("Failed to mark story replies read");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/chat/threads", "story_replies"] }),
  });
}

// Thrown by useStartInterview on a gated 403 so callers can tell "you need
// to upgrade" apart from a genuine failure instead of pattern-matching a
// generic error message.
export class UpgradeRequiredError extends Error {
  requiredTier?: string;
  constructor(message: string, requiredTier?: string) {
    super(message);
    this.name = "UpgradeRequiredError";
    this.requiredTier = requiredTier;
  }
}

export function useStartInterview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (targetId: string) => {
      const res = await fetch("/api/interviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetId }),
        credentials: "include",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        if (res.status === 403 && body?.upgradeRequired) {
          throw new UpgradeRequiredError(body.message || "Upgrade required", body.requiredTier);
        }
        throw new Error(body?.message || "Failed to start interview");
      }
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/interviews"] }),
  });
}

export interface TwinTalkSummary {
  exists: boolean;
  lines?: { who: "viewer" | "target"; text: string }[];
  total?: number;
}

/** Real recap of an actual interview the caller had with `otherUserId`'s
 *  twin — { exists: false } when no real interview has happened yet, so the
 *  caller can hide the section rather than show anything invented. */
export function useTwinTalkSummary(otherUserId?: string) {
  return useQuery<TwinTalkSummary>({
    queryKey: ["/api/interviews/twin-talk", otherUserId],
    enabled: !!otherUserId,
    queryFn: async () => {
      const res = await fetch(`/api/interviews/twin-talk/${otherUserId}`, { credentials: "include" });
      if (!res.ok) return { exists: false };
      return res.json();
    },
  });
}

export function useInterviewChat(interviewId: number) {
  return useMutation({
    mutationFn: async (message: string) => {
      const res = await fetch(`/api/interviews/${interviewId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to send message");
      return res.json();
    },
  });
}

// The deck only ever shows the current card plus 2 "next up" previews, so
// there's no reason to fetch (and for every candidate, enrich with photos/
// answers/interests) every eligible profile in the database up front — that
// cost used to scale with total users, not with what's actually on screen.
// Pages are fetched a `limit`-sized page at a time and flattened back into a
// single array here so existing callers see the same shape as the old
// one-shot fetch; Discover.tsx just needs to call fetchNextPage() as the
// flattened list runs low.
export function useDiscoverProfiles(filter?: string, userLat?: number | null, userLng?: number | null) {
  // Per-load key only: the server now ignores ?seed= and orders the deck by
  // the member's day, so reloading never puts someone new at the front.
  const [seed] = useState(() => Math.random().toString(36).slice(2));

  const query = useInfiniteQuery({
    queryKey: ["/api/profiles/discover", filter ?? "all", userLat ?? null, userLng ?? null, seed],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams();
      if (filter && filter !== "all") params.set("filter", filter);
      if (userLat !== null && userLat !== undefined) params.set("lat", String(userLat));
      if (userLng !== null && userLng !== undefined) params.set("lng", String(userLng));
      params.set("seed", seed);
      if (pageParam) params.set("cursor", pageParam);
      const qs = params.toString();
      const url = qs ? `/api/profiles/discover?${qs}` : "/api/profiles/discover";
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch profiles");
      return res.json() as Promise<{ profiles: any[]; nextCursor: string | null }>;
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const data = useMemo(() => query.data?.pages.flatMap((p) => p.profiles) ?? undefined, [query.data]);

  return { ...query, data };
}

export type DiscoverExpandOptions = {
  distance: { currentKm: number | null; options: { km: number; additionalCount: number }[] } | null;
  age: { currentMin: number | null; currentMax: number | null; options: { min: number; max: number; additionalCount: number }[] } | null;
};

// Only meant to be fetched once the deck's actually run dry — Discover.tsx
// gates `enabled` on that, not called speculatively on every load.
export function useDiscoverExpandOptions(enabled: boolean, userLat?: number | null, userLng?: number | null) {
  return useQuery({
    queryKey: ["/api/profiles/discover/expand-options", userLat ?? null, userLng ?? null],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (userLat !== null && userLat !== undefined) params.set("lat", String(userLat));
      if (userLng !== null && userLng !== undefined) params.set("lng", String(userLng));
      const qs = params.toString();
      const res = await fetch(`/api/profiles/discover/expand-options${qs ? `?${qs}` : ""}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load expand options");
      return res.json() as Promise<DiscoverExpandOptions>;
    },
    enabled,
  });
}

export function useDirectMessages(matchId: number) {
  return useQuery({
    queryKey: ["/api/messages", matchId],
    queryFn: async () => {
      const res = await fetch(`/api/messages/${matchId}`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
}

// Marks a direct-message thread read. onMutate zeroes the unread badge in
// the chat list cache immediately, since waiting on the network round trip
// is exactly the "still shows unread after I read it" lag being fixed here.
export function useMarkThreadRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (matchId: number) => {
      const res = await fetch(`/api/matches/${matchId}/read`, {
        method: "PUT",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to mark as read");
      return res.json();
    },
    onMutate: async (matchId: number) => {
      await queryClient.cancelQueries({ queryKey: ["/api/chat/threads"] });
      const previous = queryClient.getQueriesData({ queryKey: ["/api/chat/threads"] });
      queryClient.setQueriesData({ queryKey: ["/api/chat/threads"] }, (old: any) => {
        if (!Array.isArray(old)) return old;
        return old.map((t: any) =>
          t.type === "match" && t.matchId === matchId ? { ...t, unreadCount: 0 } : t
        );
      });
      return { previous };
    },
    onError: (_err, _matchId, context) => {
      context?.previous?.forEach(([key, data]: [readonly unknown[], unknown]) => {
        queryClient.setQueryData(key, data);
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/chat/threads"] });
      queryClient.invalidateQueries({ queryKey: ["/api/notifications/unread-count"] });
      queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
    },
  });
}

// The member's own message, on screen the moment they tap send rather than
// after the server answers and the list reloads (a second or more on a slow
// connection). Marked pending until the real one replaces it; undo() takes it
// back out if the send fails (the chat then restores the draft or queues it).
function showPendingMessage(
  queryClient: ReturnType<typeof useQueryClient>,
  key: readonly unknown[],
  fields: (me: string | undefined) => Record<string, unknown>,
) {
  const id = -Date.now();
  const me = (queryClient.getQueryData(["/api/auth/user"]) as { id?: string } | undefined)?.id;
  void queryClient.cancelQueries({ queryKey: key });
  queryClient.setQueryData(key, (old: unknown) =>
    Array.isArray(old) ? [...old, { id, createdAt: new Date().toISOString(), pending: true, ...fields(me) }] : old,
  );
  const swap = (to: (m: any) => any[]) =>
    queryClient.setQueryData(key, (old: unknown) => (Array.isArray(old) ? old.flatMap((m: any) => (m.id === id ? to(m) : [m])) : old));
  return {
    undo: () => swap(() => []),
    replace: (real: any) => swap((m) => (real && typeof real.id === "number" ? [{ ...m, ...real, pending: false }] : [m])),
  };
}

// Changes one group message in the open chat straight away (a reaction, a
// star) and hands back a function that puts it back if the server says no.
function patchGroupMessage(
  queryClient: ReturnType<typeof useQueryClient>,
  groupId: number,
  messageId: number,
  patch: (m: any) => any,
) {
  const key = ["/api/groups", groupId, "messages-enriched"];
  void queryClient.cancelQueries({ queryKey: key });
  const previous = queryClient.getQueryData(key);
  queryClient.setQueryData(key, (old: unknown) =>
    Array.isArray(old) ? old.map((m: any) => (m.id === messageId ? patch(m) : m)) : old,
  );
  return { undo: () => queryClient.setQueryData(key, previous) };
}

function myUserId(queryClient: ReturnType<typeof useQueryClient>) {
  return (queryClient.getQueryData(["/api/auth/user"]) as { id?: string } | undefined)?.id;
}

// `clientId` lets the outbox retry this exact message without the server
// keeping two copies if the first attempt did arrive.
type DirectSend = string | { content: string; clientId?: string; replyToMessageId?: number };
const sendParts = (v: DirectSend) => (typeof v === "string" ? { content: v } : v);

export function useSendDirectMessage(matchId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (v: DirectSend) => {
      const res = await fetch(`/api/messages/${matchId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sendParts(v)),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to send message");
      return res.json();
    },
    onMutate: (v: DirectSend) => {
      haptic.send();
      const { content } = sendParts(v);
      return showPendingMessage(queryClient, ["/api/messages", matchId], (me) => ({ senderId: me, content, contentType: "text", reactions: [] }));
    },
    onError: (_err, _content, context) => context?.undo(),
    onSuccess: (msg, _content, context) => {
      context?.replace(msg);
      queryClient.invalidateQueries({ queryKey: ["/api/messages", matchId] });
      queryClient.invalidateQueries({ queryKey: ["/api/chat/threads"] });
    },
  });
}

export function useGroups(search?: string, filter?: string) {
  return useQuery({
    queryKey: ["/api/lounge/groups", search, filter],
    // Unread badges and last messages: fresh each visit, and every 30s
    // while the list is on screen (never in the background).
    staleTime: 10_000,
    refetchInterval: 30_000,
    queryFn: async () => {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      if (filter && filter !== "all") params.set("filter", filter);
      const url = `/api/lounge/groups?${params.toString()}`;
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch groups");
      return res.json();
    },
  });
}

export function useGroup(id: number) {
  return useQuery({
    queryKey: ["/api/groups", id],
    queryFn: async () => {
      const res = await fetch(`/api/groups/${id}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch group");
      return res.json();
    },
  });
}

export function useCreateGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { name: string; description: string; type?: string; privacyMode?: string; categoryTags?: string[]; locationLabel?: string }) => {
      const res = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        credentials: "include",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.message || "Failed to create group");
      }
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups"] }),
  });
}

export function useUpdateGroup(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: any) => {
      const res = await fetch(`/api/groups/${groupId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to update group");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/groups"] });
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId] });
    },
  });
}

export function useDeleteGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (groupId: number) => {
      const res = await fetch(`/api/groups/${groupId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to delete group");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups"] }),
  });
}

export function useJoinGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (groupId: number) => {
      const res = await fetch(`/api/groups/${groupId}/join`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.message || "Failed to join group");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/groups"] });
      requestPushNudge("lounge");
    },
  });
}

export function useLeaveGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (groupId: number) => {
      const res = await fetch(`/api/groups/${groupId}/leave`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to leave group");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups"] }),
  });
}

export function useGroupMessages(groupId: number) {
  return useQuery({
    queryKey: ["/api/groups", groupId, "messages"],
    queryFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/messages`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
}

export function useSendGroupMessage(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: string | { content: string; contentType?: string; mediaUrl?: string; replyToMessageId?: number }) => {
      const body = typeof data === "string" ? { content: data } : data;
      const res = await fetch(`/api/groups/${groupId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        credentials: "include",
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error(errBody?.message || "Failed to send message");
      }
      return res.json();
    },
    onMutate: (data) => {
      haptic.send();
      const body = typeof data === "string" ? { content: data } : data;
      return showPendingMessage(queryClient, ["/api/groups", groupId, "messages-enriched"], (me) => ({
        userId: me,
        contentType: "text",
        reactions: [],
        isStarred: false,
        ...body,
      }));
    },
    onError: (_err, _data, context) => context?.undo(),
    onSuccess: (msg, _data, context) => {
      context?.replace(msg);
      // The chat screen shows messages-enriched; refreshing only "messages"
      // left a sent message missing until the next 5-second poll.
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] });
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages"] });
    },
  });
}

// Advances the caller's own read watermark for a group thread. The room's
// unread badge on the Lounge list clears straight away (not when the list
// is next fetched), and the Activity bell drops the room's "replied to you"
// and "mentioned you" (the server marks those read with it).
export function useMarkGroupSeen(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (messageId: number) => {
      await fetch(`/api/groups/${groupId}/seen`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId }),
        credentials: "include",
      });
    },
    onMutate: () => {
      queryClient.setQueriesData({ queryKey: ["/api/lounge/groups"] }, (old: any) =>
        Array.isArray(old) ? old.map((g: any) => (g?.id === groupId && g.unreadCount ? { ...g, unreadCount: 0 } : g)) : old,
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/notifications/unread-count"] });
      queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
    },
  });
}

// Only fetched when a sender actually opens "Message info" for one of their
// own messages (enabled gate at the call site) — not something to poll or
// prefetch for every message in the thread.
export function useGroupMessageReadInfo(groupId: number, messageId: number | null) {
  return useQuery({
    queryKey: ["/api/groups", groupId, "messages", messageId, "read-info"],
    queryFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/messages/${messageId}/read-info`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load read info");
      return res.json() as Promise<{ readCount: number; totalCount: number; readerNames: string[] }>;
    },
    enabled: messageId !== null,
  });
}

export function useDeleteGroupMessage(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (messageId: number) => {
      const res = await fetch(`/api/groups/${groupId}/messages/${messageId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to delete message");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages"] }),
  });
}

export function useRemoveGroupMember(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (targetUserId: string) => {
      const res = await fetch(`/api/groups/${groupId}/members/${targetUserId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to remove member");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId] }),
  });
}

export function useUpdateMemberRole(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ targetUserId, role }: { targetUserId: string; role: string }) => {
      const res = await fetch(`/api/groups/${groupId}/members/role`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId, role }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to update role");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId] }),
  });
}

export function useCreateInviteLink(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/invite-link`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to create invite link");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "invite-links"] }),
  });
}

// The group's single active invite link (or null if none has been generated
// yet) — the endpoint revokes any prior link whenever a new one is created,
// so there's never more than one live token per group.
export function useGroupInviteLink(groupId: number) {
  return useQuery({
    queryKey: ["/api/groups", groupId, "invite-links"],
    queryFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/invite-links`, { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
  });
}

export function useJoinRequests(groupId: number) {
  return useQuery({
    queryKey: ["/api/groups", groupId, "join-requests"],
    queryFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/join-requests`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
  });
}

export function useProcessJoinRequest(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ requestId, status }: { requestId: number; status: string }) => {
      const res = await fetch(`/api/groups/${groupId}/join-requests/${requestId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to process request");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "join-requests"] });
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId] });
    },
  });
}

export function useTwinChat() {
  return useMutation({
    mutationFn: async (message: string) => {
      const res = await fetch("/api/twin/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to chat with twin");
      return res.json();
    },
  });
}

export type TwinMemoryFact = { id: number; userId: string; factText: string; source?: string | null; createdAt?: string | null; expiresAt?: string | null };
export type TwinMemoryData = { messages: { id: number; role: string; message: string }[]; facts: TwinMemoryFact[]; summary: { summaryText: string } | null };

export function useTwinMemory() {
  return useQuery<TwinMemoryData>({
    queryKey: ["/api/twin/memory"],
    queryFn: async () => {
      const res = await fetch("/api/twin/memory", { credentials: "include" });
      if (!res.ok) return { messages: [], facts: [], summary: null };
      const data = await res.json();
      if (Array.isArray(data)) return { messages: data, facts: [], summary: null };
      return data;
    },
  });
}

export function useTwinStructuredProfile() {
  return useQuery({
    queryKey: ["/api/twin/structured-profile"],
    queryFn: async () => {
      const res = await fetch("/api/twin/structured-profile", { credentials: "include" });
      if (!res.ok) return {};
      return res.json();
    },
  });
}

export function useUpdateTwinTrainingOptOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (useForTraining: boolean) => {
      const res = await fetch("/api/twin/training-opt-out", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ useForTraining }),
      });
      if (!res.ok) throw new Error("Failed to update training preference");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/profiles/me"] }),
  });
}

export function useTwinToneProfile() {
  return useQuery({
    queryKey: ["/api/twin/tone-profile"],
    queryFn: async () => {
      const res = await fetch("/api/twin/tone-profile", { credentials: "include" });
      if (!res.ok) return { tone_style: "supportive", verbosity_level: "balanced", emoji_usage: "minimal", formality_level: "neutral" };
      return res.json();
    },
  });
}

export function useUpdateTwinToneProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (toneProfile: { tone_style: string; verbosity_level: string; emoji_usage: string; formality_level: string }) => {
      const res = await fetch("/api/twin/tone-profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toneProfile),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to update tone profile");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/twin/tone-profile"] });
    },
  });
}

export function useExtractTwinProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/twin/extract-profile", {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to extract profile");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/twin/structured-profile"] });
    },
  });
}

export function useGenerateAboutMe() {
  return useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/ai/profile/generate-about-me", {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to generate About Me");
      return res.json();
    },
  });
}

export function useGenerateAISummary() {
  return useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/ai/profile/generate-summary", {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to generate summary");
      return res.json();
    },
  });
}

export function useNextQuestion() {
  return useQuery({
    queryKey: ["/api/questions/next"],
    queryFn: async () => {
      const res = await fetch("/api/questions/next", { credentials: "include" });
      if (!res.ok) return { question: null, allAnswered: false };
      return res.json();
    },
  });
}

export function useAnswerQuestion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ questionId, answer, isPrivate }: { questionId: number; answer: string; isPrivate?: boolean }) => {
      const res = await fetch(`/api/questions/${questionId}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answer, isPrivate }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to submit answer");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/questions/next"] });
      queryClient.invalidateQueries({ queryKey: ["/api/questions"] });
    },
  });
}

export function useSkipQuestion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (questionId: number) => {
      const res = await fetch(`/api/questions/${questionId}/skip`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to skip question");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/questions/next"] });
    },
  });
}

export function useQuestionsProgress() {
  return useQuery({
    queryKey: ["/api/questions"],
    queryFn: async () => {
      const res = await fetch("/api/questions", { credentials: "include" });
      if (!res.ok) return { questions: [], answeredIds: [], totalAnswered: 0, total: 0 };
      return res.json();
    },
  });
}

export function useNotifications() {
  return useQuery({
    queryKey: ["/api/notifications"],
    queryFn: async () => {
      const res = await fetch("/api/notifications", { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    refetchInterval: 30000,
  });
}

export function useUnreadNotificationCount() {
  return useQuery({
    queryKey: ["/api/notifications/unread-count"],
    queryFn: async () => {
      const res = await fetch("/api/notifications/unread-count", { credentials: "include" });
      if (!res.ok) return { count: 0 };
      return res.json();
    },
    refetchInterval: 30000,
  });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/notifications/${id}/read`, {
        method: "PUT",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to mark read");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
      queryClient.invalidateQueries({ queryKey: ["/api/notifications/unread-count"] });
    },
  });
}

export function useSubscription() {
  return useQuery({
    queryKey: ["/api/subscription"],
    queryFn: async () => {
      const res = await fetch("/api/subscription", { credentials: "include" });
      if (!res.ok) return { tier: "free", status: "active" };
      return res.json();
    },
  });
}

export function useEntitlements() {
  return useQuery({
    queryKey: ["/api/entitlements"],
    queryFn: async () => {
      const res = await fetch("/api/entitlements", { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
  });
}

export function useGenerateSummary() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/profiles/generate-summary", {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to generate summary");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/profiles/me"] }),
  });
}

/** A room's messages: shared by the room screen and the Lounge's background
 *  warm-up (lib/lounge-warmup.ts), so both fill the same cache entry. */
const roomMessagesKey = (groupId: number) => ["/api/groups", groupId, "messages-enriched"] as const;

async function fetchRoomPage(groupId: number, before?: number): Promise<any[]> {
  const qs = new URLSearchParams({ limit: String(ROOM_PAGE_SIZE) });
  if (before) qs.set("before", String(before));
  const res = await fetch(`/api/groups/${groupId}/messages-enriched?${qs}`, { credentials: "include" });
  if (!res.ok) return [];
  return res.json();
}

/** A room's newest page of messages. A refresh keeps any older pages already
 *  loaded by scrolling up, as long as they still join on to the new page. */
export function enrichedMessagesQuery(groupId: number) {
  return {
    queryKey: roomMessagesKey(groupId),
    queryFn: async () => {
      const page = await fetchRoomPage(groupId);
      const prev = queryClient.getQueryData<any[]>(roomMessagesKey(groupId));
      if (!Array.isArray(prev) || page.length === 0) return page;
      const first = page[0].id;
      const joins = prev.some((m) => m.id >= first);
      const older = joins ? prev.filter((m) => m.id > 0 && m.id < first) : [];
      return older.length ? [...older, ...page] : page;
    },
  };
}

export function useEnrichedGroupMessages(groupId: number) {
  return useQuery({
    ...enrichedMessagesQuery(groupId),
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
}

/** Older messages, a page at a time, for scrolling up. `done` once the start
 *  of what this member can read has been reached. */
export function useOlderRoomMessages(groupId: number) {
  const qc = useQueryClient();
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const loadOlder = async () => {
    if (loading || done) return 0;
    const current = qc.getQueryData<any[]>(roomMessagesKey(groupId)) ?? [];
    const oldest = current.find((m) => m.id > 0)?.id;
    if (!oldest) return 0;
    setLoading(true);
    try {
      const page = await fetchRoomPage(groupId, oldest);
      if (page.length < ROOM_PAGE_SIZE) setDone(true);
      if (page.length) {
        qc.setQueryData<any[]>(roomMessagesKey(groupId), (old) => {
          const list = Array.isArray(old) ? old : [];
          const have = new Set(list.map((m) => m.id));
          return [...page.filter((m) => !have.has(m.id)), ...list];
        });
      }
      return page.length;
    } finally {
      setLoading(false);
    }
  };
  /** On leaving the room: keep only the newest page, so the copy saved on the phone stays small. */
  const trim = () =>
    qc.setQueryData<any[]>(roomMessagesKey(groupId), (old) => (Array.isArray(old) && old.length > ROOM_PAGE_SIZE ? old.slice(-ROOM_PAGE_SIZE) : old));
  return { loadOlder, loading, done, setDone, trim };
}

export function useCreatePoll(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { question: string; options: string[]; allowMultiple: boolean }) => {
      const res = await fetch(`/api/groups/${groupId}/polls`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to create poll");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] }),
  });
}

export function usePollByMessage(messageId: number) {
  return useQuery({
    queryKey: ["/api/messages", messageId, "poll"],
    queryFn: async () => {
      const res = await fetch(`/api/messages/${messageId}/poll`, { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
  });
}

export function useVotePoll(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ pollId, optionId, messageId }: { pollId: number; optionId: number; messageId: number }) => {
      const res = await fetch(`/api/polls/${pollId}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ optionId }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to vote");
      return res.json();
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/messages", variables.messageId, "poll"] });
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] });
    },
  });
}

export function useGameKinds() {
  return useQuery<{ kinds: { kind: string; label: string; blurb: string; needsSetup: boolean }[] }>({
    queryKey: ["/api/games/kinds"],
    queryFn: async () => {
      const res = await fetch("/api/games/kinds", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load games");
      return res.json();
    },
    staleTime: Infinity, // static registry, never changes within a session
  });
}

export function useGameBank(kind: string | null) {
  return useQuery<{ items: any[] }>({
    queryKey: ["/api/games/kinds", kind, "bank"],
    queryFn: async () => {
      const res = await fetch(`/api/games/kinds/${kind}/bank`, { credentials: "include" });
      if (!res.ok) return { items: [] };
      return res.json();
    },
    enabled: !!kind,
    staleTime: Infinity,
  });
}

export function useCreateGame(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { kind: string; setup: any }) => {
      const res = await fetch(`/api/groups/${groupId}/games`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        credentials: "include",
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || "Failed to start game");
      return res.json();
    },
    onSuccess: (state) => {
      // The response is the new room's full state: seed it so the room opens
      // without a loading step.
      if (state?.id != null) queryClient.setQueryData(["/api/games", state.id], state);
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "games", "active"] });
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] });
    },
  });
}

export function useGameByMessage(messageId: number) {
  return useQuery({
    queryKey: ["/api/messages", messageId, "game"],
    queryFn: async () => {
      const res = await fetch(`/api/messages/${messageId}/game`, { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
  });
}

export function useSubmitGameResponse(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ gameId, response }: { gameId: number; messageId?: number | null; response: any }) => {
      const res = await fetch(`/api/games/${gameId}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ response }),
        credentials: "include",
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || "Failed to respond");
      return res.json();
    },
    onSuccess: (state, variables) => {
      if (variables.messageId != null) queryClient.invalidateQueries({ queryKey: ["/api/messages", variables.messageId, "game"] });
      // The response is the round's new state (often the reveal itself).
      if (state?.id === variables.gameId) queryClient.setQueryData(["/api/games", variables.gameId], state);
      else queryClient.invalidateQueries({ queryKey: ["/api/games", variables.gameId] });
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] });
    },
  });
}

export function useRevealGame(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ gameId }: { gameId: number; messageId?: number | null }) => {
      const res = await fetch(`/api/games/${gameId}/reveal`, { method: "POST", credentials: "include" });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || "Failed to reveal");
      return res.json();
    },
    onSuccess: (_data, variables) => {
      if (variables.messageId != null) queryClient.invalidateQueries({ queryKey: ["/api/messages", variables.messageId, "game"] });
      queryClient.invalidateQueries({ queryKey: ["/api/games", variables.gameId] });
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] });
    },
  });
}

// The "Join Game Room" lobby — every game currently live in a group.
export function useActiveGames(groupId: number) {
  return useQuery<{ games: any[]; recent: any[] }>({
    queryKey: ["/api/groups", groupId, "games", "active"],
    queryFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/games/active`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load games");
      return res.json();
    },
    refetchInterval: 5000,
  });
}

// Fetches a game room directly by id — used by GameRoomScreen, which
// navigates there before it necessarily knows the originating chat message.
export function useGameById(gameId: number | undefined) {
  return useQuery({
    queryKey: ["/api/games", gameId],
    queryFn: async () => {
      const res = await fetch(`/api/games/${gameId}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load game");
      return res.json();
    },
    enabled: gameId != null,
    // Live rounds feel live: who locked in and the reveal land within a
    // second or two. A finished round only needs to notice the next one.
    refetchInterval: (query) => ((query.state.data as any)?.status === "revealed" ? 15000 : 1500),
    refetchIntervalInBackground: false,
  });
}

export function useJoinGame() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (gameId: number) => {
      const res = await fetch(`/api/games/${gameId}/join`, { method: "POST", credentials: "include" });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || "Failed to join");
      return res.json();
    },
    onSuccess: (_data, gameId) => {
      queryClient.invalidateQueries({ queryKey: ["/api/games", gameId] });
    },
  });
}

// A game room's own small text thread — separate from the group's main chat.
export function useGameMessages(gameId: number | undefined) {
  return useQuery<{ messages: any[] }>({
    queryKey: ["/api/games", gameId, "messages"],
    queryFn: async () => {
      const res = await fetch(`/api/games/${gameId}/messages`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load messages");
      return res.json();
    },
    enabled: gameId != null,
    refetchInterval: 2500,
    refetchIntervalInBackground: false,
  });
}

export function useSendGameMessage(gameId: number | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (content: string) => {
      const res = await fetch(`/api/games/${gameId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
        credentials: "include",
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || "Failed to send");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/games", gameId, "messages"] }),
  });
}

export function useAddReaction(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ messageId, reaction }: { messageId: number; reaction: string }) => {
      const res = await fetch(`/api/messages/${messageId}/reactions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reaction }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to add reaction");
      return res.json();
    },
    onMutate: ({ messageId, reaction }) => {
      const me = myUserId(queryClient);
      return patchGroupMessage(queryClient, groupId, messageId, (m) => ({
        ...m,
        reactions: [...(m.reactions ?? []).filter((r: any) => !(r.userId === me && r.reaction === reaction)), { messageId, userId: me, reaction }],
      }));
    },
    onError: (_err, _vars, context) => context?.undo(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] }),
  });
}

export function useRemoveReaction(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ messageId, reaction }: { messageId: number; reaction: string }) => {
      const res = await fetch(`/api/messages/${messageId}/reactions`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reaction }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to remove reaction");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] }),
  });
}

export function useDeleteOwnMessage(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (messageId: number) => {
      const res = await fetch(`/api/messages/${messageId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to delete message");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] }),
  });
}

export function useGroupMedia(groupId: number) {
  return useQuery({
    queryKey: ["/api/groups", groupId, "media"],
    queryFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/media`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
  });
}

export function useGroupMembers(groupId: number) {
  return useQuery({
    queryKey: ["/api/groups", groupId, "members"],
    queryFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/members`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
  });
}

export function useProfileCompletion() {
  return useQuery({
    queryKey: ["/api/profiles/me/completion"],
    queryFn: async () => {
      const res = await fetch("/api/profiles/me/completion", { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
  });
}

export function useStarMessage(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ messageId }: { messageId: number }) => {
      const res = await fetch(`/api/messages/${messageId}/star`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to star");
      return res.json();
    },
    onMutate: ({ messageId }) => patchGroupMessage(queryClient, groupId, messageId, (m) => ({ ...m, isStarred: true })),
    onError: (_err, _vars, context) => context?.undo(),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "starred"] });
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] });
    },
  });
}

export function useUnstarMessage(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ messageId }: { messageId: number }) => {
      const res = await fetch(`/api/messages/${messageId}/star`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to unstar");
      return res.json();
    },
    onMutate: ({ messageId }) => patchGroupMessage(queryClient, groupId, messageId, (m) => ({ ...m, isStarred: false })),
    onError: (_err, _vars, context) => context?.undo(),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "starred"] });
      queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] });
    },
  });
}

export function useStarredMessages(groupId: number) {
  return useQuery({
    queryKey: ["/api/groups", groupId, "starred"],
    queryFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/starred`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
  });
}

export function useUpdateGroupSettings(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (settings: Record<string, any>) => {
      const res = await fetch(`/api/groups/${groupId}/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to update settings");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId] }),
  });
}

export function useToggleMute(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/groups/${groupId}/mute`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to toggle mute");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "members"] }),
  });
}

export function useAddGroupMember(groupId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (targetUserId: string) => {
      const res = await fetch(`/api/groups/${groupId}/members/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId }),
        credentials: "include",
      });
      if (!res.ok) throw new Error((await res.json()).message || "Failed to add member");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "members"] }),
  });
}

export function useSearchGroupMessages(groupId: number, query: string) {
  return useQuery({
    queryKey: ["/api/groups", groupId, "messages", "search", query],
    queryFn: async () => {
      if (!query.trim()) return [];
      const res = await fetch(`/api/groups/${groupId}/messages/search?q=${encodeURIComponent(query)}`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: query.trim().length > 0,
  });
}

export function useSearchUsers(query: string) {
  return useQuery({
    queryKey: ["/api/users/search", query],
    queryFn: async () => {
      if (query.trim().length < 2) return [];
      const res = await fetch(`/api/users/search?q=${encodeURIComponent(query)}`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: query.trim().length >= 2,
  });
}

export function useCreateChatRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ targetId, groupId }: { targetId: string; groupId: number }) => {
      const res = await fetch("/api/chat-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetId, groupId }),
        credentials: "include",
      });
      if (!res.ok) throw new Error((await res.json()).message || "Failed to send chat request");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/chat-requests"] }),
  });
}

export function useChatRequests() {
  return useQuery<any[]>({
    queryKey: ["/api/chat-requests"],
    queryFn: async () => {
      const res = await fetch("/api/chat-requests", { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
  });
}

export function useRespondChatRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: number; action: "accept" | "decline" }) => {
      const res = await fetch(`/api/chat-requests/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to respond to chat request");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/chat-requests"] });
      queryClient.invalidateQueries({ queryKey: ["/api/matches"] });
      queryClient.invalidateQueries({ queryKey: ["/api/likes/incoming"] });
    },
  });
}

export function useCheckNickname(nickname: string) {
  return useQuery({
    queryKey: ["/api/profiles/check-nickname", nickname],
    queryFn: async () => {
      if (nickname.length < 3) return { available: false };
      const res = await fetch(`/api/profiles/check-nickname?nickname=${encodeURIComponent(nickname)}`, { credentials: "include" });
      if (!res.ok) return { available: false };
      return res.json();
    },
    enabled: nickname.length >= 3,
  });
}

export function useFeedStories() {
  return useQuery<any[]>({
    queryKey: ["/api/stories/feed"],
  });
}

export function useCreateStory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (formData: FormData) => {
      const res = await fetch("/api/stories", {
        method: "POST",
        body: formData,
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to create story");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/stories/feed"] }),
  });
}
