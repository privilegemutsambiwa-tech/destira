// First session "aha" (Part H4, shared/first-session.ts): for members in the
// "people first" arm, right after Essentials, 3 real people who fit, before
// the twin questions. A like (or "Set up my twin first") moves them on to the
// twin questions. Only people Discover would show them; with nobody to show,
// straight to the twin questions. No made-up people, no made-up reasons.
import { sized } from "@/lib/photo-url";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Heart, Loader2 } from "lucide-react";
import { VfAvatar } from "@/components/ui-vf";
import { useCreateMatch, LikeWaitingError } from "@/hooks/use-interactions";
import { recordPass } from "@/lib/discover-decisions";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { haptic } from "@/lib/haptics";
import { FIRST_PEOPLE_COUNT } from "@shared/first-session";
import { useT } from "@/lib/i18n";

interface Person {
  userId: string;
  displayName: string | null;
  age: number | null;
  location: string | null;
  coverPhotoUrl: string | null;
  isVerified?: boolean | null;
  reasons?: { kind: string; text: string }[];
}

export default function FirstPeople() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { t } = useT();
  const createMatch = useCreateMatch();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [liked, setLiked] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  const { data, isLoading, isError } = useQuery<{ profiles: Person[] }>({
    queryKey: ["/api/profiles/discover", "first-people"],
    queryFn: async () => {
      const res = await fetch(`/api/profiles/discover?limit=${FIRST_PEOPLE_COUNT * 2}`, { credentials: "include" });
      if (!res.ok) throw new Error("discover");
      return res.json();
    },
    staleTime: Infinity,
  });
  const people = (data?.profiles ?? []).filter((p) => !gone.has(p.userId)).slice(0, FIRST_PEOPLE_COUNT);

  const moveOn = async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      const res = await apiRequest("POST", "/api/first-session/done");
      const body = await res.json().catch(() => null);
      setLocation(body?.next ?? "/onboarding", { replace: true });
    } catch {
      setLocation("/onboarding", { replace: true });
    }
  };

  // Nobody to show (or Discover failed): the twin questions, as today.
  useEffect(() => {
    if (!isLoading && (isError || people.length === 0) && !liked) void moveOn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, isError, people.length, liked]);

  const like = async (p: Person) => {
    haptic.like();
    try {
      await createMatch.mutateAsync(p.userId);
      setLiked(p.displayName || t("first.them"));
    } catch (e) {
      if (e instanceof LikeWaitingError) {
        setLiked(p.displayName || t("first.them"));
        return;
      }
      toast({ title: t("first.likeFailed"), description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    }
  };

  const pass = (p: Person) => {
    recordPass(p.userId);
    setGone((s) => new Set(s).add(p.userId));
  };

  if (isLoading || (!liked && people.length === 0)) {
    return (
      <div className="min-h-dvh bg-vf-ink flex items-center justify-center" data-testid="page-first-people-loading">
        <Loader2 className="w-6 h-6 animate-spin text-vf-muted" aria-label={t("common.loading")} />
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-vf-ink text-vf-text px-4 sm:px-6 py-10" data-testid="page-first-people">
      <div className="max-w-[560px] mx-auto">
        {liked ? (
          <section className="py-10" data-testid="first-people-liked">
            <h1 className="font-serif font-normal text-[34px] leading-[1.1]">{t("first.liked", { name: liked })}</h1>
            <p className="mt-3 text-[16px] leading-[1.6] text-vf-muted">
              {t("first.likedBody")}
            </p>
            <button
              onClick={moveOn}
              disabled={leaving}
              className="mt-7 h-12 px-6 rounded-full bg-vf-ember text-vf-ink font-semibold text-[15px] hover:bg-[var(--vf-ember-soft)] transition-colors disabled:opacity-60"
              data-testid="button-first-people-continue"
            >
              {leaving ? t("common.oneMoment") : t("first.setUp")}
            </button>
          </section>
        ) : (
          <>
            <h1 className="font-serif font-normal text-[34px] leading-[1.1]">{t("first.title")}</h1>
            <p className="mt-3 text-[15.5px] leading-[1.6] text-vf-muted">
              {t(people.length === 1 ? "first.sub1" : people.length === 2 ? "first.sub2" : "first.sub3")}
            </p>
            <ul className="mt-7 flex flex-col gap-4">
              {people.map((p) => (
                <li key={p.userId} className="rounded-[20px] border border-vf-line bg-vf-surface p-4 flex gap-4" data-testid={`first-person-${p.userId}`}>
                  <div className="shrink-0 w-[92px] h-[116px] rounded-[14px] overflow-hidden bg-vf-surface2 flex items-center justify-center">
                    {p.coverPhotoUrl ? (
                      <img src={sized(p.coverPhotoUrl, 480)} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <VfAvatar size={64} name={p.displayName ?? "?"} seed={p.userId} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 flex flex-col">
                    <div className="text-[17px] font-semibold truncate">
                      {p.displayName || t("first.someone")}{p.age ? `, ${p.age}` : ""}
                    </div>
                    {p.location && <div className="text-[13.5px] text-vf-muted truncate">{p.location}</div>}
                    {!!p.reasons?.length && (
                      <ul className="mt-2 flex flex-col gap-1">
                        {p.reasons.slice(0, 2).map((r) => (
                          <li key={r.kind + r.text} className="text-[13px] text-vf-soft leading-[1.45]">{r.text}</li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-auto pt-3 flex gap-2">
                      <button
                        onClick={() => like(p)}
                        disabled={createMatch.isPending}
                        className="h-10 px-4 rounded-full bg-vf-ember text-vf-ink font-semibold text-[14px] inline-flex items-center gap-1.5 hover:bg-[var(--vf-ember-soft)] transition-colors disabled:opacity-60"
                        aria-label={t("first.likeLabel", { name: p.displayName || t("first.them") })}
                        data-testid={`button-first-like-${p.userId}`}
                      >
                        <Heart className="w-4 h-4" /> {t("first.like")}
                      </button>
                      <button
                        onClick={() => pass(p)}
                        className="h-10 px-4 rounded-full border border-vf-line text-vf-muted text-[14px] hover:text-vf-text transition-colors"
                        aria-label={t("first.passLabel", { name: p.displayName || t("first.them") })}
                        data-testid={`button-first-pass-${p.userId}`}
                      >
                        {t("first.pass")}
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <button
              onClick={moveOn}
              disabled={leaving}
              className="mt-6 min-h-[44px] text-[14px] text-vf-muted underline underline-offset-4 hover:text-vf-text"
              data-testid="button-first-people-skip"
            >
              {t("first.skip")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
