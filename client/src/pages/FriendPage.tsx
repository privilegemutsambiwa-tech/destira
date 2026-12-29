// Who someone is on the Friends side: a cover and a face, what you share, and
// things in their own words you can answer. Nothing here comes from dating.
// Your own page is this same page, with each part ready to change.
import { sized } from "@/lib/photo-url";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation, useParams } from "wouter";
import { Camera, MoreHorizontal, Pencil, Plus, Settings, Share2 } from "lucide-react";
import { BackButton } from "@/components/back-button";
import { LayoutShell } from "@/components/layout-shell";
import { PhotoLightbox } from "@/components/photo-lightbox";
import { PhotoSourceSheet } from "@/components/photo-source-sheet";
import { PersonName, WaveButton } from "@/components/friends/bits";
import { FeedList } from "@/components/friends/feed-list";
import { TurnOn } from "@/components/friends/friends-shell";
import { MoreSheet } from "@/components/friends/more-sheet";
import { EditAbout, EditPrompt, EditUpFor } from "@/components/friends/page-edit";
import { WaveSheet, WaveWords } from "@/components/friends/wave-sheet";
import { EmptyState, IconButton, UnderlineTabs, VfAvatar, VfButton, VfSheet } from "@/components/ui-vf";
import { CardsSkeleton } from "@/components/ui-vf/skeletons";
import { useFriendPage, useSavePage } from "@/hooks/use-friends";
import { useProfile } from "@/hooks/use-profiles";
import { useToast } from "@/hooks/use-toast";
import { publicOrigin } from "@/lib/app-api";
import { shareStatusCard } from "@/lib/status-card";
import { wantsFriends } from "@shared/friends";
import { PROMPTS_MAX, promptLabel, upForLabel, type FriendPageView, type WaveTopic } from "@shared/friends-feed";

/** Only the photo, first name and line ever leave the app. */
async function sharePage(p: FriendPageView) {
  const url = `${publicOrigin()}/friends/u/${p.person.userId}?utm_source=share&utm_campaign=friends-page`;
  return shareStatusCard(
    { eyebrow: "On Destira Friends", title: p.person.name, lines: p.line ? [p.line] : [], footer: "Wave at me", imageUrl: p.person.photoUrl },
    `Wave at me on Destira Friends: ${url}`, "destira-friends.png",
  );
}

const Heading = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="mt-9 mb-3 flex items-center justify-between gap-3 min-h-[28px]"><h2 className="text-[17px] font-medium text-vf-text">{children}</h2>{action}</div>
);

function Cover({ page, editing }: { page: FriendPageView; editing: boolean }) {
  const { toast } = useToast();
  const save = useSavePage();
  const [menu, setMenu] = useState(false);
  const [picking, setPicking] = useState(false);
  const { cover, person } = page;
  const put = (file: File | null) => save.mutate({ cover: file }, { onError: (e: Error) => toast({ title: e.message }) });
  return (
    <div className="relative -mx-4 sm:mx-0 aspect-[2/1] overflow-hidden sm:rounded-[20px] bg-[var(--vf-elevated)]">
      {cover ? <img src={cover.thumb} srcSet={`${cover.thumb} 480w, ${cover.url} 1080w`} sizes="(max-width: 600px) 100vw, 560px" alt="" className="absolute inset-0 w-full h-full object-cover" data-testid="friend-cover" />
        // No cover yet: their own photo, out of focus.
        : person.photoUrl && <img src={sized(person.photoUrl, 160)} alt="" aria-hidden="true" className="absolute inset-0 w-full h-full object-cover scale-125 blur-2xl opacity-60" />}
      {editing && (
        <button type="button" disabled={save.isPending} onClick={() => (cover ? setMenu(true) : setPicking(true))} data-testid="button-edit-cover"
          className="absolute z-10 right-3 bottom-3 h-11 px-4 rounded-full bg-black/60 text-white text-[14px] font-medium inline-flex items-center gap-2 disabled:opacity-70">
          <Camera className="w-4 h-4" aria-hidden="true" />{save.isPending ? "Saving" : cover ? "Change cover" : "Add a cover"}
        </button>
      )}
      <PhotoSourceSheet open={picking} onClose={() => setPicking(false)} onFile={put} title="Your cover" />
      <VfSheet open={menu} onOpenChange={setMenu} title="Your cover" data-testid="sheet-cover">
        <div className="flex flex-col gap-2">
          <VfButton fullWidth onClick={() => { setMenu(false); setPicking(true); }}>Choose another photo</VfButton>
          <VfButton fullWidth variant="secondary" onClick={() => { setMenu(false); put(null); }} data-testid="button-remove-cover">Remove it</VfButton>
        </div>
      </VfSheet>
    </div>
  );
}

function Share({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="py-3.5" data-testid={testId}>
      <dt className="text-[13px] text-vf-faint">{label}</dt>
      <dd className="mt-1 text-[15.5px] leading-[23px] text-vf-text break-words">{children}</dd>
    </div>
  );
}

function WhatYouShare({ page }: { page: FriendPageView }) {
  const { mutuals, sameAnswers, together, sharedUpFor, shared } = page;
  if (!mutuals.total && !sameAnswers.length && !together.length && !sharedUpFor.length && !shared.length) return null;
  return (
    <section data-testid="what-you-share">
      <Heading>What you share</Heading>
      <dl className="border-y border-vf-line divide-y divide-vf-line">
        {sameAnswers.length > 0 && (
          <Share label="You answered the same" testId="friend-same-answers">
            {sameAnswers.slice(0, 3).map((s) => <span key={s.day} className="block mt-0.5"><span className="text-vf-muted">{s.text}</span> {s.answer}.</span>)}
          </Share>
        )}
        {mutuals.total > 0 && (
          <Share label={mutuals.total === 1 ? "A friend in common" : `${mutuals.total} friends in common`} testId="friend-mutuals">
            <span className="flex flex-wrap gap-x-4 gap-y-1">
              {mutuals.people.map((m) => (
                <Link key={m.userId} href={`/friends/u/${m.userId}`} className="inline-flex items-center gap-2 min-h-[44px]"><VfAvatar size={30} src={m.photoUrl} name={m.name} seed={m.userId} />{m.name}</Link>
              ))}
            </span>
          </Share>
        )}
        {together.length > 0 && <Share label="You're both in">{together.join(", ")}</Share>}
        {sharedUpFor.length > 0 && <Share label="Both up for">{sharedUpFor.map(upForLabel).join(", ")}</Share>}
        {shared.length > 0 && <Share label="You both like">{shared.join(", ")}</Share>}
      </dl>
    </section>
  );
}

function Photos({ page, mine }: { page: FriendPageView; mine: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!page.photos.length) return <p className="py-6 vf-body text-vf-faint">{mine ? "Photos from your posts show here." : `${page.person.name} hasn't shared photos yet.`}</p>;
  return (
    <>
      <div className="mt-3 grid grid-cols-3 gap-1 rounded-[14px] overflow-hidden" data-testid="friend-photos">
        {page.photos.map((p, i) => (
          <button key={p.url} type="button" onClick={() => setOpen(i)} aria-label={`Open photo ${i + 1} of ${page.photos.length}`} className="relative aspect-square bg-[var(--vf-elevated)]">
            <img src={p.thumb} alt="" loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover" />
          </button>
        ))}
      </div>
      {open != null && <PhotoLightbox photos={page.photos} initialIndex={open} onClose={() => setOpen(null)} />}
    </>
  );
}

const AddRow = ({ onClick, children, testId }: { onClick: () => void; children: ReactNode; testId: string }) => (
  <button type="button" onClick={onClick} data-testid={testId} className="w-full min-h-[56px] flex items-center gap-3 text-left text-[15.5px] text-vf-muted hover:text-vf-text">
    <Plus className="w-5 h-5 shrink-0" aria-hidden="true" />{children}
  </button>
);

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function Page({ page }: { page: FriendPageView }) {
  const [, go] = useLocation();
  const { toast } = useToast();
  const p = page.person;
  const mine = page.relation === "self";
  const [preview, setPreview] = useState(false);
  const [sheet, setSheet] = useState<"about" | "upFor" | null>(null);
  const [prompt, setPrompt] = useState<{ open: boolean; key: string | null }>({ open: false, key: null });
  const [answering, setAnswering] = useState<{ open: boolean; topic?: WaveTopic }>({ open: false });
  const [tab, setTab] = useState<"posts" | "photos">("posts");
  const [sharing, setSharing] = useState(false);
  const editing = mine && !preview;
  const set = (s: typeof sheet) => (o: boolean) => setSheet(o ? s : null);
  const canWave = page.relation === "none" || page.relation === "waved_at_you";
  const met = [page.met.tables && plural(page.met.tables, "table"), page.met.plans && plural(page.met.plans, "plan"), page.met.circles && plural(page.met.circles, "circle")].filter(Boolean);

  const share = async () => {
    setSharing(true);
    try {
      if ((await sharePage(page)) === "downloaded") toast({ title: "Saved to your device", description: "The link is copied, ready to paste." });
    } catch { toast({ title: "Couldn't share your page. Try again." }); } finally { setSharing(false); }
  };

  return (
    <>
      {preview && (
        <div className="mb-3 flex items-center justify-between gap-3" data-testid="preview-bar">
          <p className="text-[14px] text-vf-muted">This is what others see</p>
          <VfButton size="sm" variant="secondary" onClick={() => setPreview(false)} data-testid="button-end-preview">Done</VfButton>
        </div>
      )}
      <Cover page={page} editing={editing} />
      <header className="relative">
        <div className="-mt-12 flex items-end justify-between gap-3">
          <span className="rounded-full p-1 bg-vf-ink"><VfAvatar size={96} src={p.photoUrl} name={p.name} seed={p.userId} /></span>
          {editing && <VfButton size="sm" variant="secondary" onClick={() => go("/photos")} data-testid="button-edit-photos">Change photo</VfButton>}
        </div>
        <h1 className="vf-h1 text-vf-text mt-3"><PersonName person={p} className="max-w-full" /></h1>
        {(p.area || page.taken) && <p className="mt-0.5 text-[14.5px] text-vf-muted">{[p.area, page.taken && "In a relationship"].filter(Boolean).join(" · ")}</p>}
        {editing ? (
          <button type="button" onClick={() => setSheet("about")} className="mt-3 w-full min-h-[44px] flex items-start justify-between gap-3 text-left" data-testid="button-edit-friend-page">
            <span className={`text-[17px] leading-[25px] break-words min-w-0 ${page.line ? "text-vf-text" : "text-vf-faint"}`}>{page.line ?? "Add a line about you"}</span>
            <Pencil className="w-4 h-4 mt-1 text-vf-faint shrink-0" aria-label="Edit" />
          </button>
        ) : page.line && <p className="mt-3 text-[17px] leading-[25px] text-vf-text break-words">{page.line}</p>}
        {met.length > 0 && <p className="mt-3 text-[13.5px] text-vf-muted" data-testid="friend-met">Met people through Destira: {met.join(", ")}</p>}
      </header>

      {editing ? (
        <div className="mt-5 grid grid-cols-2 gap-2">
          <VfButton loading={sharing} onClick={share} leading={<Share2 className="w-4 h-4" />} className="!px-3" data-testid="button-share-page">Share my page</VfButton>
          <VfButton variant="secondary" onClick={() => setPreview(true)} className="!px-3" data-testid="button-preview-page">Preview</VfButton>
        </div>
      ) : !mine && (
        <div className="mt-5">
          {page.wave && page.relation === "waved_at_you" && <div className="mb-4 pl-4 border-l-2 border-vf-ember" data-testid="page-wave"><WaveWords wave={page.wave} name={p.name} /></div>}
          {page.relation === "friends" && page.matchId && <VfButton fullWidth onClick={() => go(`/chat/${page.matchId}`)} data-testid="button-friend-chat">Chat</VfButton>}
          {/* Stays mounted while its sheet says you're friends. */}
          <WaveButton person={p} relation={page.relation} size="md" primary fullWidth />
        </div>
      )}

      {!mine && <WhatYouShare page={page} />}

      {(editing || page.prompts.length > 0) && (
        <section className={editing ? "mt-7" : "mt-9"} data-testid="friend-prompts">
          <div className="border-y border-vf-line divide-y divide-vf-line">
            {page.prompts.map((x) => {
              const inner = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] text-vf-muted">{promptLabel(x.key)}</span>
                    <span className="mt-1 block text-[20px] leading-[28px] text-vf-text break-words">{x.text}</span>
                  </span>
                  {editing ? <Pencil className="w-4 h-4 mt-1 text-vf-faint shrink-0" aria-label="Edit" /> : canWave && <span className="self-end text-[14px] font-medium text-vf-ember shrink-0 leading-[28px]">Answer</span>}
                </>
              );
              const cls = "w-full py-4 flex items-start gap-4 text-left";
              return editing || canWave
                ? <button key={x.key} type="button" className={cls} data-testid={`prompt-${x.key}`} onClick={() => (editing ? setPrompt({ open: true, key: x.key }) : setAnswering({ open: true, topic: { kind: "prompt", id: x.key, label: promptLabel(x.key), text: x.text } }))}>{inner}</button>
                : <div key={x.key} className={cls} data-testid={`prompt-${x.key}`}>{inner}</div>;
            })}
            {editing && page.prompts.length < PROMPTS_MAX && (
              <AddRow onClick={() => setPrompt({ open: true, key: null })} testId="button-add-prompt">{page.prompts.length ? "Finish another sentence" : "Finish a sentence, so people have something to answer"}</AddRow>
            )}
          </div>
        </section>
      )}

      {(editing || page.upFor.length > 0) && (
        <section data-testid="friend-up-for">
          <Heading action={editing && page.upFor.length > 0 && <button type="button" onClick={() => setSheet("upFor")} aria-label="Change what you're up for" className="w-11 h-11 -mr-3 inline-flex items-center justify-center text-vf-faint hover:text-vf-text" data-testid="button-edit-up-for"><Pencil className="w-4 h-4" /></button>}>Up for</Heading>
          {page.upFor.length ? <p className="text-[16px] leading-[25px] text-vf-text">{page.upFor.map(upForLabel).join(", ")}</p>
            : <AddRow onClick={() => setSheet("upFor")} testId="button-edit-up-for">Coffee, a braai, football? Pick a few</AddRow>}
        </section>
      )}
      {page.interests.length > 0 && !page.shared.length && (
        <><Heading>Into</Heading><p className="text-[16px] leading-[25px] text-vf-text">{page.interests.join(", ")}</p></>
      )}

      {(editing || page.vouches.length > 0) && (
        <section data-testid="friend-vouches">
          <Heading action={editing && <Link href="/vouches" className="min-h-[44px] -my-2 inline-flex items-center text-[14px] font-medium text-vf-ember" data-testid="link-vouches">Manage</Link>}>{mine ? "Vouches" : `From people who've met ${p.name}`}</Heading>
          {page.vouches.length ? (
            <ul className="space-y-5">
              {page.vouches.map((v) => (
                <li key={v.id} className="flex gap-3">
                  <VfAvatar size={36} src={v.from.photoUrl} name={v.from.name} seed={v.from.userId} />
                  <div className="min-w-0">
                    <p className="text-[16px] leading-[24px] text-vf-text break-words">“{v.body}”</p>
                    <p className="mt-0.5 text-[13px] text-vf-faint">{v.from.name} · {v.metLabel}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="vf-body text-vf-faint">None showing yet. People you've met through Destira can write you one.</p>}
        </section>
      )}

      <UnderlineTabs className="mt-9" label="Posts and photos" value={tab} onChange={setTab}
        options={[{ value: "posts", label: "Posts", testId: "tab-page-posts" }, { value: "photos", label: "Photos", testId: "tab-page-photos" }]} />
      {tab === "photos" ? <Photos page={page} mine={mine} />
        : <FeedList author={p.userId} empty={<p className="py-6 vf-body text-vf-faint">{mine ? "You haven't posted yet." : `${p.name} hasn't posted yet.`}</p>} />}

      {mine ? (
        <>
          <EditAbout page={page} open={sheet === "about"} onOpenChange={set("about")} />
          <EditUpFor page={page} open={sheet === "upFor"} onOpenChange={set("upFor")} />
          <EditPrompt page={page} open={prompt.open} promptKey={prompt.key} onOpenChange={(open) => setPrompt((x) => ({ ...x, open }))} />
        </>
      ) : <WaveSheet open={answering.open} onOpenChange={(open) => setAnswering((a) => ({ ...a, open }))} person={p} about={answering.topic} />}
    </>
  );
}

export default function FriendPageScreen() {
  const param = useParams<{ userId: string }>().userId;
  const { data: profile } = useProfile();
  const userId = param === "me" ? profile?.userId ?? "" : param;
  const [, go] = useLocation();
  // Someone who followed a shared page from Love turns Friends on first.
  const off = !!profile && !wantsFriends((profile as any).lookingFor);
  const { data: page, isError, error, refetch } = useFriendPage(userId, !!profile && !off);
  const [more, setMore] = useState(false);
  useEffect(() => { window.scrollTo(0, 0); }, [userId]);
  const status = (error as any)?.status;
  const p = page?.person;
  const mine = page?.relation === "self";
  return (
    <LayoutShell>
      <div className="max-w-[560px] mx-auto pb-6" data-testid="page-friend">
        <div className="flex items-center justify-between mb-2">
          <BackButton fallback="/friends" />
          {mine && <IconButton label="Settings" onClick={() => go("/settings")} data-testid="button-friends-settings"><Settings className="w-5 h-5" /></IconButton>}
          {page && !mine && <IconButton label={`More about ${p!.name}`} onClick={() => setMore(true)} data-testid="button-page-more"><MoreHorizontal className="w-5 h-5" /></IconButton>}
        </div>
        {off ? <TurnOn userId={profile!.userId} /> : isError ? (
          <EmptyState
            title={status ? "This page isn't available" : "This page didn't load"}
            body={error?.message ?? "Try again."}
            action={status ? <VfButton variant="secondary" onClick={() => go("/friends")}>Go to Friends</VfButton> : <VfButton variant="secondary" onClick={() => refetch()}>Try again</VfButton>}
          />
        ) : !page || !p ? <CardsSkeleton /> : (
          <>
            <Page key={p.userId} page={page} />
            <MoreSheet open={more} onOpenChange={setMore} subject={{ type: "friend_page", id: p.userId, isMine: false, person: p }} onGone={() => go("/friends", { replace: true })} />
          </>
        )}
      </div>
    </LayoutShell>
  );
}
