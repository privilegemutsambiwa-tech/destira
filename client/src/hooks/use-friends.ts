// The Friends side's data: the question of the day, the feed, one post, pages.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { haptic } from "@/lib/haptics";
import type { FeedPage, FriendCommentView, FriendPageView, FriendPostView, PeopleView, QuestionView, Reaction, ReactorView, Relation, TodayView, WaveAbout } from "@shared/friends-feed";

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
const TODAY = ["/api/friends/today"];
const QUESTION = ["/api/friends/question"];
type OnePost = { post: FriendPostView; comments: FriendCommentView[] };

export function useFriendQuestion() {
  return useQuery<QuestionView>({ queryKey: QUESTION, queryFn: () => friendsApi("GET", QUESTION[0]), staleTime: 60_000, refetchOnWindowFocus: true });
}

/** What's on right now. Asked again whenever Home opens. */
export function useToday() {
  return useQuery<TodayView>({ queryKey: TODAY, queryFn: () => friendsApi("GET", TODAY[0]), staleTime: 60_000, refetchOnMount: "always", refetchOnWindowFocus: true });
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

export function useFriendPage(userId: string, enabled = true) {
  return useQuery<FriendPageView>({ queryKey: ["/api/friends/pages", userId], queryFn: () => friendsApi("GET", `/api/friends/pages/${userId}`), staleTime: 0, enabled: enabled && !!userId, retry: false });
}

/** Change parts of my own page; anything left out stays as it is. */
export function useSavePage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (part: { line?: string; taken?: boolean; prompts?: { key: string; text: string }[]; upFor?: string[]; cover?: File | null }) => {
      if (part.cover === undefined) return friendsApi<FriendPageView>("PUT", "/api/friends/page", part);
      if (part.cover === null) return friendsApi<FriendPageView>("DELETE", "/api/friends/page/cover");
      const form = new FormData();
      form.append("photo", part.cover);
      return friendsApi<FriendPageView>("PUT", "/api/friends/page/cover", form);
    },
    onSuccess: (next) => {
      qc.setQueryData(["/api/friends/pages", next.person.userId], next);
      qc.invalidateQueries({ queryKey: [PEOPLE] });
    },
  });
}

const PEOPLE = "/api/friends/people";
export interface PeopleFilter { area: string | null; upFor: string | null }

export function usePeople(filter: PeopleFilter) {
  const q = new URLSearchParams();
  if (filter.area) q.set("area", filter.area);
  if (filter.upFor) q.set("upFor", filter.upFor);
  const qs = q.toString();
  return useQuery<PeopleView>({ queryKey: [PEOPLE, qs], queryFn: () => friendsApi("GET", qs ? `${PEOPLE}?${qs}` : PEOPLE), staleTime: 0, placeholderData: (prev) => prev });
}

/** Take someone off People at once, wherever they're showing. */
function dropPerson(qc: QueryClient, userId: string) {
  qc.setQueriesData<PeopleView>({ queryKey: [PEOPLE] }, (old) => old && {
    ...old, rows: old.rows.map((r) => ({ ...r, people: r.people.filter((p) => p.userId !== userId) })).filter((r) => r.people.length),
  });
}

/** "Not now" to someone who waved. */
export function usePass() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (userId: string) => friendsApi("POST", `/api/friends/pass/${userId}`),
    onSuccess: (_r, userId) => { dropPerson(qc, userId); qc.invalidateQueries({ queryKey: ["/api/activity/new"] }); },
    onError: (e: Error) => toast({ title: e.message }),
  });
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
    onSuccess: () => { qc.invalidateQueries({ queryKey: [FEED] }); qc.invalidateQueries({ queryKey: TODAY }); },
  });
}

export function useEditPost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: string }) => friendsApi<FriendPostView>("PATCH", `${FEED}/${id}`, { body }),
    onSuccess: (next) => swap(qc, next),
  });
}

export function useReactors(postId: number, enabled: boolean) {
  return useQuery<ReactorView[]>({ queryKey: ["/api/friends/reactors", postId], queryFn: () => friendsApi("GET", `${FEED}/${postId}/reactions`), enabled, staleTime: 0 });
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
    mutationFn: (r: { body: string; to?: string }) => friendsApi<FriendCommentView>("POST", `${FEED}/${postId}/comments`, r),
    onSuccess: (c) => {
      patchPosts(qc, (p) => (p.id === postId ? { ...p, comments: p.comments + 1, topReply: c } : p));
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
      patchPosts(qc, (p) => (p.id === postId ? { ...p, comments: Math.max(0, p.comments - 1), topReply: p.topReply?.id === id ? null : p.topReply } : p));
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
    for (const key of [FEED, QUESTION[0], PEOPLE, "/api/friends/pages", "/api/friends/plans", "/api/friends/mine", "/api/board"]) qc.invalidateQueries({ queryKey: [key] });
  };
}

/** Wave at someone, with words or without. Two waves make friends, and then there's a chat. */
export function useWave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, body, about }: { userId: string; body?: string; about?: WaveAbout }) =>
      friendsApi<{ status: "waved" | "friends"; matchId?: number }>("POST", `/api/friends/wave/${userId}`, { body, about: about && { kind: about.kind, id: about.id } }),
    onSuccess: (out, { userId }) => {
      haptic.tick();
      const relation: Relation = out.status === "friends" ? "friends" : "waved";
      patchPosts(qc, (p) => (p.author.userId === userId ? { ...p, relation } : p));
      qc.setQueryData<FriendPageView>(["/api/friends/pages", userId], (p) => (p ? { ...p, relation, matchId: out.matchId ?? null } : p));
      qc.invalidateQueries({ queryKey: ["/api/activity/new"] });
      if (out.status === "friends") for (const key of ["/api/chat/threads", "/api/friends/chats", "/api/friends/mine", "/api/friends/plans"]) qc.invalidateQueries({ queryKey: [key] });
    },
  });
}

/** Once the wave sheet has closed: they no longer need suggesting. */
export function useWaved() {
  const qc = useQueryClient();
  return (userId: string) => {
    dropPerson(qc, userId);
    qc.setQueryData<QuestionView>(QUESTION, (q) => (q ? { ...q, same: q.same.filter((s) => s.userId !== userId) } : q));
  };
}
