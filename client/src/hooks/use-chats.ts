// Friends, Chats: the inbox and what can be done from it, starters, and five
// questions for two.
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { haptic } from "@/lib/haptics";
import type { ChatGameView, ChatsView, ChatStarters, FriendChat } from "@shared/chats";
import type { FriendsLoungeView } from "@shared/friends-lounge";
import { friendsApi } from "./use-friends";

const CHATS = ["/api/friends/chats"];

export function useChats(enabled = true) {
  return useQuery<ChatsView>({ queryKey: CHATS, queryFn: () => friendsApi("GET", CHATS[0]), staleTime: 10_000, refetchInterval: 30_000, refetchOnMount: "always", refetchOnWindowFocus: true, enabled });
}

const change = (qc: QueryClient, key: string, to: Partial<FriendChat>) =>
  qc.setQueryData<ChatsView>(CHATS, (old) => old && { ...old, chats: old.chats.map((c) => (c.key === key ? { ...c, ...to } : c)) });

/** Opening a chat reads it: the list says so before the server does. */
export const markChatRead = (qc: QueryClient, key: string) => change(qc, key, { unread: 0 });

/** Mute or archive. Shows at once; goes back and says why if it didn't take. */
export function useSetChat() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({ key, ...to }: { key: string; muted?: boolean; archived?: boolean }) => friendsApi("PUT", `/api/friends/chats/${key}`, to),
    onMutate: async ({ key, ...to }) => {
      haptic.tick();
      await qc.cancelQueries({ queryKey: CHATS });
      const before = qc.getQueryData<ChatsView>(CHATS);
      change(qc, key, to);
      return { before };
    },
    onError: (e: Error, _v, ctx) => { if (ctx?.before) qc.setQueryData(CHATS, ctx.before); toast({ title: e.message }); },
    onSettled: () => { void qc.invalidateQueries({ queryKey: CHATS }); void qc.invalidateQueries({ queryKey: ["/api/activity/new"] }); },
  });
}

export function useHiLater() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => friendsApi("POST", `/api/friends/chats/hi/${userId}/later`),
    onMutate: () => { qc.setQueryData<ChatsView>(CHATS, (old) => old && { ...old, hi: null }); },
    onSettled: () => qc.invalidateQueries({ queryKey: CHATS }),
  });
}

export function useStarters(matchId: number, enabled: boolean) {
  return useQuery<ChatStarters>({ queryKey: ["/api/friends/chats", matchId, "starters"], queryFn: () => friendsApi("GET", `/api/friends/chats/${matchId}/starters`), staleTime: 5 * 60_000, enabled, retry: false });
}

export function useStartGame(matchId: number) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: () => friendsApi<{ gameId: number; fresh: boolean }>("POST", `/api/friends/chats/${matchId}/game`),
    onSuccess: (g) => {
      haptic.tick();
      if (!g.fresh) toast({ title: "You have a game open already. Finish that one first." });
      return qc.invalidateQueries({ queryKey: ["/api/messages", matchId] });
    },
    onError: (e: Error) => toast({ title: e.message }),
  });
}

export function useAnswerGame(matchId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, answers }: { id: number; answers: number[] }) => friendsApi<ChatGameView>("PUT", `/api/friends/games/${id}`, { answers }),
    onSuccess: (game) => {
      haptic.success();
      qc.setQueryData<any[]>(["/api/messages", matchId], (old) => old?.map((m) => (m.game?.id === game.id ? { ...m, game } : m)));
    },
  });
}

export function useFriendsLounge() {
  return useQuery<FriendsLoungeView>({ queryKey: ["/api/friends/lounge"], queryFn: () => friendsApi("GET", "/api/friends/lounge"), staleTime: 20_000, refetchInterval: 45_000, refetchOnMount: "always", refetchOnWindowFocus: true });
}
