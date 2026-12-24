// Who someone is on the Friends side. Nothing here comes from dating.
import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Settings } from "lucide-react";
import { BackButton } from "@/components/back-button";
import { LayoutShell } from "@/components/layout-shell";
import { PersonName, WaveButton } from "@/components/friends/bits";
import { FeedList } from "@/components/friends/feed-list";
import { MoreSheet } from "@/components/friends/more-sheet";
import { EmptyState, IconButton, VfAvatar, VfButton, VfSheet } from "@/components/ui-vf";
import { CardsSkeleton } from "@/components/ui-vf/skeletons";
import { friendsApi, useFriendPage } from "@/hooks/use-friends";
import { useProfile, useUpdateProfile } from "@/hooks/use-profiles";
import { useToast } from "@/hooks/use-toast";
import { lookingForOf } from "@shared/friends";
import { LINE_MAX, type FriendPageView } from "@shared/friends-feed";

function Check({ checked, onChange, title, note, testId }: { checked: boolean; onChange: (v: boolean) => void; title: string; note: string; testId: string }) {
  return (
    <label className="flex items-start gap-3 py-3.5 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 w-5 h-5 shrink-0 accent-[hsl(var(--vf-ember))]" data-testid={testId} />
      <span>
        <span className="block text-[15px] text-vf-text">{title}</span>
        <span className="block text-[13px] text-vf-muted mt-0.5">{note}</span>
      </span>
    </label>
  );
}

function Edit({ page, open, onOpenChange }: { page: FriendPageView; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: profile } = useProfile();
  const update = useUpdateProfile();
  const dating = lookingForOf((profile as any)?.lookingFor) === "both";
  const [line, setLine] = useState("");
  const [taken, setTaken] = useState(false);
  const [hide, setHide] = useState(false);
  useEffect(() => { if (open) { setLine(page.line ?? ""); setTaken(page.taken); setHide(false); } }, [open, page]);
  const save = useMutation({
    mutationFn: async () => {
      const next = await friendsApi<FriendPageView>("PUT", "/api/friends/page", { line, taken });
      if (taken && hide && dating) await update.mutateAsync({ userId: page.person.userId, data: { lookingFor: "friends" } as any });
      return next;
    },
    onSuccess: (next) => { qc.setQueryData(["/api/friends/pages", next.person.userId], next); onOpenChange(false); },
    onError: (e: Error) => toast({ title: e.message }),
  });
  return (
    <VfSheet open={open} onOpenChange={onOpenChange} title="Your Friends page" data-testid="sheet-edit-friend-page"
      footer={<VfButton fullWidth size="lg" loading={save.isPending} onClick={() => save.mutate()} data-testid="button-save-friend-page">Save</VfButton>}>
      <label className="block text-[14px] text-vf-muted" htmlFor="friend-line">A line about you</label>
      <input id="friend-line" value={line} onChange={(e) => setLine(e.target.value.slice(0, LINE_MAX))} placeholder="Always down for a road trip"
        className="mt-1.5 w-full h-12 rounded-[12px] border border-vf-line bg-transparent px-4 text-[16px] text-vf-text placeholder:text-vf-faint outline-none focus:border-vf-text/30" data-testid="input-friend-line" />
      <div className="mt-3 divide-y divide-vf-line">
        <Check checked={taken} onChange={setTaken} title="I'm in a relationship" note="Shows on your page, so everyone knows you're just here for friends." testId="check-taken" />
        {taken && dating && <Check checked={hide} onChange={setHide} title="Hide my dating profile" note="You'll stop showing in Discover. Your chats stay. You can turn dating back on in Settings." testId="check-hide-dating" />}
      </div>
    </VfSheet>
  );
}

export default function FriendPageScreen() {
  const param = useParams<{ userId: string }>().userId;
  const { data: profile } = useProfile();
  const userId = param === "me" ? profile?.userId ?? "" : param;
  const [, go] = useLocation();
  const { data: page, isError, error, refetch } = useFriendPage(userId);
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState(false);
  const status = (error as any)?.status;
  const p = page?.person;
  const mine = page?.relation === "self";
  return (
    <LayoutShell>
      <div className="max-w-[560px] mx-auto pb-6" data-testid="page-friend">
        <div className="flex items-center justify-between">
          <BackButton fallback="/friends" />
          {mine && <IconButton label="Settings" onClick={() => go("/settings")} data-testid="button-friends-settings"><Settings className="w-5 h-5" /></IconButton>}
          {page && !mine && <IconButton label={`More about ${p!.name}`} onClick={() => setMore(true)} data-testid="button-page-more"><MoreHorizontal className="w-5 h-5" /></IconButton>}
        </div>
        {isError ? (
          <EmptyState
            title={status ? "This page isn't available" : "This page didn't load"}
            body={error?.message ?? "Try again."}
            action={status ? <VfButton variant="secondary" onClick={() => go("/friends")}>Go to Friends</VfButton> : <VfButton variant="secondary" onClick={() => refetch()}>Try again</VfButton>}
          />
        ) : !page || !p ? <CardsSkeleton /> : (
          <>
            <header className="mt-2 flex items-center gap-4">
              <VfAvatar size={84} src={p.photoUrl} name={p.name} seed={p.userId} />
              <div className="min-w-0 flex-1">
                <h1 className="vf-h1 text-vf-text"><PersonName person={p} className="max-w-full" /></h1>
                <p className="text-[14px] text-vf-muted">{[p.area, page.taken && "In a relationship"].filter(Boolean).join(" · ")}</p>
              </div>
            </header>
            {page.line ? <p className="vf-body text-vf-text mt-4">{page.line}</p> : mine && <p className="vf-body text-vf-faint mt-4">Add a line, so people know who they're waving at.</p>}
            <div className="mt-5">
              {mine ? (
                <div className="flex gap-2">
                  <VfButton variant="secondary" onClick={() => setEditing(true)} data-testid="button-edit-friend-page">Edit page</VfButton>
                  <VfButton variant="secondary" onClick={() => go("/photos")} data-testid="button-edit-photos">Photos</VfButton>
                </div>
              )
                : page.relation === "friends" && page.matchId ? <VfButton onClick={() => go(`/chat/${page.matchId}`)} data-testid="button-friend-chat">Chat</VfButton>
                : <WaveButton person={p} relation={page.relation} size="md" primary />}
            </div>

            {(page.interests.length > 0 || page.sameAnswers.length > 0 || page.mutuals.total > 0) && (
              <dl className="mt-6 border-t border-vf-line divide-y divide-vf-line text-[14.5px]">
                {page.mutuals.total > 0 && (
                  <div className="py-3.5" data-testid="friend-mutuals">
                    <dt className="text-[13px] text-vf-faint">{page.mutuals.total === 1 ? "A friend in common" : `${page.mutuals.total} friends in common`}</dt>
                    <dd className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                      {page.mutuals.people.map((m) => (
                        <Link key={m.userId} href={`/friends/u/${m.userId}`} className="inline-flex items-center gap-2 min-h-[36px] text-vf-text"><VfAvatar size={28} src={m.photoUrl} name={m.name} seed={m.userId} />{m.name}</Link>
                      ))}
                    </dd>
                  </div>
                )}
                {page.interests.length > 0 && (
                  <div className="py-3.5">
                    <dt className="text-[13px] text-vf-faint">{page.shared.length ? "You both like" : "Into"}</dt>
                    <dd className="mt-1 text-vf-text">{(page.shared.length ? page.shared : page.interests).slice(0, 8).join(" · ")}</dd>
                  </div>
                )}
                {page.sameAnswers.length > 0 && (
                  <div className="py-3.5" data-testid="friend-same-answers">
                    <dt className="text-[13px] text-vf-faint">You answered the same</dt>
                    {page.sameAnswers.map((s) => <dd key={s.text} className="mt-1.5 text-vf-muted">{s.text} <span className="text-vf-text">{s.answer}.</span></dd>)}
                  </div>
                )}
              </dl>
            )}
            <h2 className="vf-h2 text-vf-text mt-7">Posts</h2>
            <FeedList author={userId} empty={<p className="py-4 vf-body text-vf-faint">{mine ? "You haven't posted yet." : `${p.name} hasn't posted yet.`}</p>} />
            <MoreSheet open={more} onOpenChange={setMore} subject={{ type: "page", id: null, isMine: false, person: p }} onGone={() => go("/friends", { replace: true })} />
            {mine && <Edit page={page} open={editing} onOpenChange={setEditing} />}
          </>
        )}
      </div>
    </LayoutShell>
  );
}
