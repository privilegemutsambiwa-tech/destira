// Fireside's data: the next evening, and your group while it's yours to see.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { friendsApi } from "@/hooks/use-friends";
import { haptic } from "@/lib/haptics";
import type { FireLine, FiresideMix, FiresideView, FireView } from "@shared/fireside";

const BASE = "/api/friends/fireside";
export const FIRESIDE_KEY = [BASE];
export const fireKey = (id: number) => [BASE, id];

export function useFireside() {
  return useQuery<FiresideView>({
    queryKey: FIRESIDE_KEY,
    queryFn: () => friendsApi("GET", BASE),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    retry: (n, e: any) => n < 2 && !e?.status,
    // Close to the hour it has to notice the start by itself.
    refetchInterval: (q) => (q.state.data?.forming || q.state.data?.fire?.state === "ready" ? 5_000 : 30_000),
  });
}

export function useSeat() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (mix: FiresideMix | null) => (mix ? friendsApi<FiresideView>("PUT", `${BASE}/seat`, { mix }) : friendsApi<FiresideView>("DELETE", `${BASE}/seat`)),
    onMutate: async (mix) => {
      await qc.cancelQueries({ queryKey: FIRESIDE_KEY, exact: true });
      const before = qc.getQueryData<FiresideView>(FIRESIDE_KEY);
      if (before) qc.setQueryData<FiresideView>(FIRESIDE_KEY, { ...before, mine: mix, seats: before.seats + (mix ? 1 : 0) - (before.mine ? 1 : 0) });
      if (mix) haptic.tick();
      return { before };
    },
    onError: (e: any, _mix, ctx) => {
      if (ctx?.before) qc.setQueryData(FIRESIDE_KEY, ctx.before);
      toast({ title: e.message });
    },
    onSuccess: (v) => qc.setQueryData(FIRESIDE_KEY, v),
    onSettled: () => qc.invalidateQueries({ queryKey: ["/api/friends/today"] }),
  });
}

/** The group. `typing` is read on each ask, so it's always about now. */
export function useFire(id: number, typing: () => boolean) {
  return useQuery<FireView>({
    queryKey: fireKey(id),
    queryFn: () => friendsApi("GET", `${BASE}/${id}${typing() ? "?typing=1" : ""}`),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    retry: (n, e: any) => n < 2 && !e?.status,
    refetchInterval: (q) => (q.state.data?.state === "picks" ? 15_000 : 3_000),
  });
}

type Act =
  | { do: "say"; body: string }
  | { do: "next"; kind: "prompt" | "game" }
  | { do: "vote"; line: number; choice: number }
  | { do: "pick"; userId: string; on: boolean };

/** Everything you do in the group. It shows at once and is put back if it didn't go through. */
export function useFireAct(id: number, me: string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const key = fireKey(id);
  return useMutation({
    mutationFn: (a: Act) => {
      const at = `${BASE}/${id}`;
      if (a.do === "say") return friendsApi<FireView>("POST", `${at}/say`, { body: a.body });
      if (a.do === "next") return friendsApi<FireView>("POST", `${at}/next`, { kind: a.kind });
      if (a.do === "vote") return friendsApi<FireView>("PUT", `${at}/lines/${a.line}`, { choice: a.choice });
      return friendsApi<FireView>("PUT", `${at}/picks`, { userId: a.userId, on: a.on });
    },
    onMutate: async (a) => {
      await qc.cancelQueries({ queryKey: key });
      const v = qc.getQueryData<FireView>(key);
      if (!v || a.do === "next") return;
      const mine: FireLine = { id: -Date.now(), at: new Date().toISOString(), kind: "text", from: me, body: a.do === "say" ? a.body : "", choices: null, mine: null, votes: null, voted: 0 };
      qc.setQueryData<FireView>(key, {
        ...v,
        lines: a.do === "say" ? [...v.lines, mine] : a.do === "vote" ? v.lines.map((l) => (l.id === a.line ? { ...l, mine: a.choice } : l)) : v.lines,
        picks: a.do === "pick" ? (a.on ? [...v.picks, a.userId] : v.picks.filter((p) => p !== a.userId)) : v.picks,
      });
      if (a.do !== "say") haptic.tick();
    },
    onSuccess: (v, a) => {
      const had = qc.getQueryData<FireView>(key)?.friends.length ?? 0;
      qc.setQueryData(key, v);
      if (a.do === "pick" && v.friends.length > had) {
        qc.invalidateQueries({ predicate: (q) => ["/api/friends/chats", "/api/friends/today", "/api/friends/people"].includes(String(q.queryKey[0])) });
      }
    },
    onError: (e: any, a) => {
      qc.invalidateQueries({ queryKey: key });
      // What was typed goes back in the box, with the reason under it.
      if (a.do !== "say") toast({ title: e.message });
    },
  });
}

export function useLeaveFire(id: number) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: () => friendsApi("POST", `${BASE}/${id}/leave`),
    onSuccess: () => { qc.removeQueries({ queryKey: fireKey(id) }); return qc.invalidateQueries({ queryKey: FIRESIDE_KEY, exact: true }); },
    onError: (e: any) => toast({ title: e.message }),
  });
}
