// Talking to a room's games (server/room-games/): the live table, the games
// page and today's five.
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DailyAnswer, DailyQuestion, DailyQuizView, GamesHub, RoomGameKind, TableCard, TableView } from "@shared/room-games";

export class GameError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(url: string, body?: object, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    credentials: "include", signal,
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new GameError(data?.message || "Something went wrong. Try again.", res.status);
  return data as T;
}

const hubKey = (groupId: number) => ["/api/groups", groupId, "play"];
const dailyKey = (groupId: number) => ["/api/daily-quiz", groupId];

export const useGamesHub = (groupId: number, enabled = true) =>
  useQuery<GamesHub>({
    queryKey: hubKey(groupId),
    queryFn: ({ signal }) => call(`/api/groups/${groupId}/play`, undefined, signal),
    enabled, staleTime: 0, refetchInterval: 10_000,
  });

export function useOpenTable(groupId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (kind: RoomGameKind) => call<{ id: number }>(`/api/groups/${groupId}/play`, { kind }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: hubKey(groupId) });
      void qc.invalidateQueries({ queryKey: ["/api/groups", groupId, "messages-enriched"] });
    },
  });
}

/** Ends a game for everyone (whoever started it, or a room admin). */
export function useStopTable(groupId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(`/api/room-games/${id}/stop`, {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: hubKey(groupId) });
      // The chat card, and the "live" line on the room and in the Lounge.
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "/api/messages" && q.queryKey[2] === "room-game" });
      void qc.invalidateQueries({ queryKey: ["/api/lounge/groups"] });
    },
  });
}

export const fetchAskIdea = (groupId: number) => call<{ a: string; b: string }>(`/api/groups/${groupId}/ask-idea`);

/** The chat card. Only an open table is worth asking about again. */
export const useTableCard = (messageId: number) =>
  useQuery<TableCard>({
    queryKey: ["/api/messages", messageId, "room-game"],
    queryFn: ({ signal }) => call(`/api/messages/${messageId}/room-game`, undefined, signal),
    refetchOnMount: (q) => (q.state.data?.open === false ? false : "always"),
    refetchInterval: (q) => (q.state.data?.open ? 8_000 : false),
  });

export const useDailyQuiz = (groupId: number) =>
  useQuery<DailyQuizView>({
    queryKey: dailyKey(groupId),
    queryFn: ({ signal }) => call(`/api/daily-quiz?groupId=${groupId}`, undefined, signal),
    staleTime: 0,
  });
export const nextDailyQuestion = () => call<DailyQuestion>("/api/daily-quiz/next", {});
export const sendDailyAnswer = (index: number, choice: number) => call<DailyAnswer>("/api/daily-quiz/answer", { index, choice });

// ── the live table ─────────────────────────────────────────────────────

/** "k3x9.41": which start of the server, and how many changes since. */
const newer = (a: string, b: string) => {
  const [bootA, revA] = a.split(".");
  const [bootB, revB] = b.split(".");
  return bootA !== bootB || Number(revA) >= Number(revB);
};
const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    const t = setTimeout(done, ms);
    signal.addEventListener("abort", () => { clearTimeout(t); done(); }, { once: true });
  });

/** A hold is 20 seconds; past this the connection has died quietly. */
const STUCK_MS = 30_000;

export interface LiveTable {
  table: TableView | null;
  /** Add to Date.now() for the server's clock. */
  offset: number;
  /** Two tries in a row failed. */
  offline: boolean;
  /** Why there's no table any more: it closed, or this isn't their room. */
  gone: "closed" | "notMember" | null;
  move: (path: "start" | "pause" | "resume" | "game" | "answer" | "write" | "react", body?: object) => Promise<TableView & { correct?: boolean | null }>;
}

/**
 * Keeps one request open that answers when something happens. Stops while the
 * app is in the background (the table then sees you as away) and catches up
 * the moment it's back.
 */
export function useLiveTable(id: number): LiveTable {
  const [table, setTable] = useState<TableView | null>(null);
  const [offset, setOffset] = useState(0);
  const [offline, setOffline] = useState(false);
  const [gone, setGone] = useState<LiveTable["gone"]>(null);
  const latest = useRef<TableView | null>(null);
  const best = useRef<number | null>(null);

  const take = useCallback((v: TableView) => {
    // The quickest answer so far is the closest guess at the server's clock.
    const guess = v.now - Date.now();
    if (best.current === null || guess > best.current || best.current - guess > 5_000) {
      best.current = guess;
      setOffset(guess);
    }
    if (latest.current && !newer(v.token, latest.current.token)) return;
    latest.current = v;
    setTable(v);
    if (v.phase === "closed") setGone("closed");
  }, []);
  const lost = useCallback((e: unknown) => {
    if (!(e instanceof GameError) || (e.status !== 410 && e.status !== 403)) return false;
    setGone(e.status === 410 ? "closed" : "notMember");
    return true;
  }, []);

  useEffect(() => {
    latest.current = null;
    best.current = null;
    setTable(null);
    setGone(null);
    let run: AbortController | null = null;
    const listen = async (signal: AbortSignal) => {
      let fails = 0;
      let since = "";
      while (!signal.aborted) {
        const one = new AbortController();
        const stop = () => one.abort();
        signal.addEventListener("abort", stop, { once: true });
        const stuck = setTimeout(stop, STUCK_MS);
        try {
          const v = await call<TableView>(`/api/room-games/${id}?since=${encodeURIComponent(since)}`, undefined, one.signal);
          if (signal.aborted) return;
          since = v.token;
          fails = 0;
          setOffline(false);
          take(v);
        } catch (e) {
          if (signal.aborted || lost(e)) return;
          fails += 1;
          since = "";
          if (fails >= 2) setOffline(true);
          await wait(Math.min(8_000, 500 * 2 ** fails), signal);
        } finally {
          clearTimeout(stuck);
          signal.removeEventListener("abort", stop);
        }
      }
    };
    const go = () => {
      run?.abort();
      run = null;
      if (document.visibilityState === "hidden") return;
      run = new AbortController();
      void listen(run.signal);
    };
    go();
    document.addEventListener("visibilitychange", go);
    window.addEventListener("online", go);
    return () => {
      run?.abort();
      document.removeEventListener("visibilitychange", go);
      window.removeEventListener("online", go);
    };
  }, [id, take, lost]);

  const move = useCallback<LiveTable["move"]>(async (path, body = {}) => {
    try {
      const v = await call<TableView & { correct?: boolean | null }>(`/api/room-games/${id}/${path}`, body);
      take(v);
      return v;
    } catch (e) {
      lost(e);
      throw e instanceof GameError ? e : new GameError("No connection. Try again.", 0);
    }
  }, [id, take, lost]);

  return { table, offset, offline, gone, move };
}

/** Whole seconds left on the server's clock, for the number beside the line. */
export function useSecondsLeft(endsAt: number | null, offset: number): number {
  const left = () => (endsAt == null ? 0 : Math.max(0, Math.ceil((endsAt - Date.now() - offset) / 1000)));
  const [n, setN] = useState(left);
  useEffect(() => {
    setN(left());
    if (endsAt == null) return;
    const t = setInterval(() => setN(left()), 200);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endsAt, offset]);
  return n;
}
