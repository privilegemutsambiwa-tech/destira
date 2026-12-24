// The Friends side's data: the question of the day, the feed, one post, pages.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { haptic } from "@/lib/haptics";
import type { FeedPage, FriendCommentView, FriendPageView, FriendPostView, QuestionView, Reaction, Relation } from "@shared/friends-feed";
import type { FriendCard } from "@shared/friends";

export async function friendsApi<T = any>(method: string, url: string, data?: unknown): Promise<T> {
  const form = data instanceof FormData;
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: "include",
      headers: data && !form ? { "Content-Type": "application/json" } : undefined,
      body: form ? data : data ? JSON.stringify(data) : undefined,
    });
  } catch {
    throw new Error("No connection. Check your data and try again.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body?.message || "Something went wrong. Try again."), { status: res.status });
  return body;
}

const FEED = "/api/friends/posts";
const QUESTION = ["/api/friends/question"];
type OnePost = { post: FriendPostView; comments: FriendCommentView[] };

export function useFriendQuestion() {
  return useQuery<QuestionView>({ queryKey: QUESTION, queryFn: () => friendsApi("GET", QUESTION[0]), staleTime: 60_000, refetchOnWindowFocus: true });
}

export function useAnswerQuestion() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (a: { day: string; choice: number }) => friendsApi<QuestionView>("POST", QUESTION[0], a),
    onSuccess: (q) => qc.setQueryData(QUESTION, q),
    onError: (e: any) => {
      toast({ title: e.message });
      if (e.status === 409) qc.invalidateQueries({ queryKey: QUESTION });
    },
  });
}

export function useFriendFeed(q: { scope?: "everyone" | "friends"; author?: string }) {
  const base = q.author ? `${FEED}?author=${encodeURIComponent(q.author)}` : `${FEED}?scope=${q.scope ?? "everyone"}`;
  return useInfiniteQuery<FeedPage, Error, InfiniteData<FeedPage>, string[], number | null>({
    queryKey: [FEED, q.author ? `author:${q.author}` : q.scope ?? "everyone"],
    queryFn: ({ pageParam }) => friendsApi("GET", pageParam ? `${base}&before=${pageParam}` : base),
    initialPageParam: null,
    getNextPageParam: (last) => last.next,
    staleTime: 30_000,
    refetchOnMount: "always",
  });
}

export function useFriendPost(id: number) {
  return useQuery<OnePost>({ queryKey: [FEED, "one", id], queryFn: () => friendsApi("GET", `${FEED}/${id}`), staleTime: 0, retry: false });
}

export function useFriendPage(userId: string) {
  return useQuery<FriendPageView>({ queryKey: ["/api/friends/pages", userId], queryFn: () => friendsApi("GET", `/api/friends/pages/${userId}`), staleTime: 0, enabled: !!userId, retry: false });
}

export function useFriendsDeck() {
  return useQuery<{ on: boolean; cards: FriendCard[] }>({ queryKey: ["/api/friends/deck"], staleTime: 0 });
}

/** Change (or, with null, drop) posts wherever they're showing: every feed and the open post. */
function patchPosts(qc: QueryClient, fn: (p: FriendPostView) => FriendPostView | null) {
  const list = (ps: FriendPostView[]) => ps.map(fn).filter((p): p is FriendPostView => !!p);
  qc.setQueriesData<any>({ queryKey: [FEED] }, (old: any) => {
    if (old?.pages) return { ...old, pages: old.pages.map((pg: FeedPage) => ({ ...pg, posts: list(pg.posts) })) };
    if (old?.post) return { ...old, post: fn(old.post) ?? old.post };
    return old;
  });
}
const swap = (qc: QueryClient, next: FriendPostView) => patchPosts(qc, (p) => (p.id === next.id ? next : p));

/** Shows at once; goes back if the server says no. */
export function useReact(post: FriendPostView) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (kind: Reaction | null) => friendsApi<FriendPostView>("PUT", `${FEED}/${post.id}/reaction`, { kind }),
    onMutate: (kind) => {
      haptic.tick();
      patchPosts(qc, (p) => {
        if (p.id !== post.id) return p;
        const reactions = { ...p.reactions };
        if (p.myReaction) reactions[p.myReaction] = Math.max(0, reactions[p.myReaction] - 1);
        if (kind) reactions[kind] += 1;
        return { ...p, reactions, myReaction: kind };
      });
    },
    onSuccess: (next) => swap(qc, next),
    onError: (e: Error) => { swap(qc, post); toast({ title: e.message }); },
  });
}

export function useVote(post: FriendPostView) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (choice: number) => friendsApi<FriendPostView>("POST", `${FEED}/${post.id}/vote`, { choice }),
    onSuccess: (next) => swap(qc, next),
    onError: (e: Error) => toast({ title: e.message }),
  });
}

export function useCreatePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (form: FormData) => friendsApi<FriendPostView>("POST", FEED, form),
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEED] }),
  });
}

export function useDeletePost() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (id: number) => friendsApi("DELETE", `${FEED}/${id}`),
    onSuccess: (_r, id) => { patchPosts(qc, (p) => (p.id === id ? null : p)); toast({ title: "Post deleted" }); },
    onError: (e: Error) => toast({ title: e.message }),
  });
}

export function useAddComment(postId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => friendsApi<FriendCommentView>("POST", `${FEED}/${postId}/comments`, { body }),
    onSuccess: (c) => {
      patchPosts(qc, (p) => (p.id === postId ? { ...p, comments: p.comments + 1 } : p));
      qc.setQueryData<OnePost>([FEED, "one", postId], (old) => (old ? { ...old, comments: [...old.comments, c] } : old));
    },
  });
}

export function useDeleteComment(postId: number) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (id: number) => friendsApi("DELETE", `/api/friends/comments/${id}`),
    onSuccess: (_r, id) => {
      patchPosts(qc, (p) => (p.id === postId ? { ...p, comments: Math.max(0, p.comments - 1) } : p));
      qc.setQueryData<OnePost>([FEED, "one", postId], (old) => (old ? { ...old, comments: old.comments.filter((c) => c.id !== id) } : old));
    },
    onError: (e: Error) => toast({ title: e.message }),
  });
}

/** Everything of theirs goes from the Friends side at once. */
export function useForgetPerson() {
  const qc = useQueryClient();
  return (userId: string) => {
    patchPosts(qc, (p) => (p.author.userId === userId ? null : p));
    for (const key of [FEED, QUESTION[0], "/api/friends/deck", "/api/friends/pages", "/api/board"]) qc.invalidateQueries({ queryKey: [key] });
  };
}

/** Wave at someone. Two waves make friends, and then there's a chat. */
export function useWave() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (who: { userId: string; name: string }) => friendsApi<{ status: "waved" | "friends"; matchId?: number }>("POST", `/api/friends/wave/${who.userId}`),
    onSuccess: (out, who) => {
      haptic.tick();
      const relation: Relation = out.status === "friends" ? "friends" : "waved";
      patchPosts(qc, (p) => (p.author.userId === who.userId ? { ...p, relation } : p));
      qc.setQueryData<QuestionView>(QUESTION, (q) => (q ? { ...q, same: q.same.filter((s) => s.userId !== who.userId) } : q));
      qc.invalidateQueries({ queryKey: ["/api/friends/deck"] });
      qc.invalidateQueries({ queryKey: ["/api/friends/pages"] });
      qc.invalidateQueries({ queryKey: ["/api/activity/new"] });
      if (out.status === "friends") {
        qc.invalidateQueries({ queryKey: ["/api/chat/threads"] });
        toast({ title: `You and ${who.name} are friends`, description: "Your chat is open." });
      } else {
        toast({ title: `You waved at ${who.name}`, description: "If they wave back, you can chat." });
      }
    },
    onError: (e: Error) => toast({ title: e.message }),
  });
}
