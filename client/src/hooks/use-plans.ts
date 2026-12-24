// Plans on Friends: the week's timeline, "I'm free", one plan, and making one.
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { haptic } from "@/lib/haptics";
import type { BoardAudience, BoardPlanView, BoardWho } from "@shared/board";
import type { Audience, FriendPerson } from "@shared/friends-feed";
import type { FreeView, PlanItem, PlanState, PlansView, Slot } from "@shared/plans";
import { friendsApi } from "./use-friends";

const PLANS = ["/api/friends/plans"];
const onePlan = (id: number) => ["/api/board", "one", id];

/** Everywhere a plan can show: the timeline, its page, the post it came from, Home. */
function refreshPlans(qc: QueryClient) {
  for (const key of [PLANS[0], "/api/board", "/api/friends/posts", "/api/friends/today", "/api/messages", "/api/friends/chats"]) void qc.invalidateQueries({ queryKey: [key] });
}

export function usePlans() {
  return useQuery<PlansView>({ queryKey: PLANS, queryFn: () => friendsApi("GET", PLANS[0]), staleTime: 30_000, refetchOnMount: "always", refetchOnWindowFocus: true });
}

export function usePlan(id: number) {
  return useQuery<BoardPlanView>({ queryKey: onePlan(id), queryFn: () => friendsApi("GET", `/api/board/${id}`), staleTime: 0, refetchOnWindowFocus: true, retry: false });
}

export function useMyFriends(enabled = true) {
  return useQuery<FriendPerson[]>({ queryKey: ["/api/friends/mine"], queryFn: () => friendsApi("GET", "/api/friends/mine"), staleTime: 60_000, enabled });
}

const JOIN: Partial<Record<PlanItem["kind"], (id: number) => Promise<unknown>>> = {
  plan: (id) => friendsApi("POST", `/api/board/${id}/in`),
  circle: (id) => friendsApi("POST", `/api/circles/plans/${id}/in`, { in: true }),
  hangout: (id) => friendsApi("POST", `/api/hangouts/${id}/rsvp`, { going: true }),
};

/** "I'm in". Shows at once; goes back and says why if the server says no. */
export function useJoin() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (p: Pick<PlanItem, "kind" | "id" | "join">) => JOIN[p.kind]!(p.id),
    onMutate: (p) => {
      haptic.tick();
      const state: PlanState = p.join === "ask" ? "asked" : "going";
      qc.setQueryData<PlansView>(PLANS, (old) => old && {
        ...old, items: old.items.map((i) => (i.kind === p.kind && i.id === p.id ? { ...i, state, join: null, going: i.going + (state === "going" ? 1 : 0) } : i)),
      });
    },
    onError: (e: Error) => toast({ title: e.message }),
    onSettled: () => refreshPlans(qc),
  });
}

/** Anything else done to a plan. */
export function usePlanAction(id: number) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (a: { do: "out" | "cancel" | "onWay" } | { do: "decide"; userId: string; approve: boolean }) =>
      a.do === "decide" ? friendsApi("POST", `/api/board/${id}/requests/${a.userId}`, { approve: a.approve })
        : a.do === "onWay" ? friendsApi("POST", `/api/board/${id}/on-my-way`)
          : friendsApi("DELETE", a.do === "out" ? `/api/board/${id}/in` : `/api/board/${id}`),
    onSuccess: () => { haptic.tick(); refreshPlans(qc); },
    onError: (e: Error) => { toast({ title: e.message }); refreshPlans(qc); },
  });
}

export interface NewPlan {
  title: string;
  startsAt: string;
  placeId?: number;
  placeText?: string;
  seats: number;
  audience: BoardAudience;
  who: BoardWho;
  invite: string[];
  postId?: number;
  matchId?: number;
}
export function useMakePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: NewPlan) => friendsApi<BoardPlanView>("POST", "/api/board", p),
    onSuccess: (p) => { haptic.tick(); qc.setQueryData(onePlan(p.id), p); refreshPlans(qc); },
  });
}

export function useSaveFree() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (f: { slots: Slot[]; audience: Audience; upFor?: string[] }) => friendsApi<FreeView>("PUT", "/api/friends/free", f),
    onSuccess: (free) => {
      qc.setQueryData<PlansView>(PLANS, (old) => old && { ...old, free });
      void qc.invalidateQueries({ queryKey: ["/api/friends/pages"] });
      void qc.invalidateQueries({ queryKey: ["/api/friends/today"] });
    },
  });
}
