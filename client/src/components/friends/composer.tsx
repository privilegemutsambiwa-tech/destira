// Write a post: words, up to 4 photos, your voice, or a quick poll.
import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, Globe, ImagePlus, Lock, Mic, Plus, X } from "lucide-react";
import { PhotoSourceSheet } from "@/components/photo-source-sheet";
import { IconButton, VfButton, VfSheet } from "@/components/ui-vf";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { useCreatePost } from "@/hooks/use-friends";
import { useToast } from "@/hooks/use-toast";
import { canRecordVoice, useVoiceRecorder } from "@/lib/dm-media";
import { haptic } from "@/lib/haptics";
import { peaksOf } from "@/lib/voice-peaks";
import {
  AUDIENCES, POLL_OPTION_MAX, POLL_OPTIONS_MAX, POLL_OPTIONS_MIN, POST_MAX, POST_PHOTOS_MAX, VOICE_POST_MAX_MS, publicTextProblem, type Audience,
} from "@shared/friends-feed";
import { VoiceDraft, type Recorded } from "./voice";

/** What the composer opens on. */
export interface Start {
  with?: "photo" | "voice" | "poll";
  /** Today's answer it explains. */
  about?: { text: string; answer: string };
  /** The photo theme it's for. */
  theme?: { key: string; title: string; ask: string };
}

export function Composer({ open, onOpenChange, start }: { open: boolean; onOpenChange: (o: boolean) => void; start: Start }) {
  const { about, theme } = start;
  const create = useCreatePost();
  const { toast } = useToast();
  const keyboard = useKeyboardInset();
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [poll, setPoll] = useState<string[] | null>(null);
  const [audience, setAudience] = useState<Audience>("everyone");
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voice, setVoice] = useState<Recorded | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const rec = useVoiceRecorder(async (r) => {
    haptic.tick();
    setVoice({ ...r, url: URL.createObjectURL(r.blob), peaks: await peaksOf(r.blob) });
  }, VOICE_POST_MAX_MS);
  const recording = rec.state !== "idle";
  useEffect(() => () => { if (voice) URL.revokeObjectURL(voice.url); }, [voice]);

  const record = async () => {
    setVoice(null);
    setError(null);
    const problem = await rec.start();
    if (problem) setError(problem === "Allow the microphone to send voice notes" ? "Allow the microphone in your phone's settings to record." : problem);
  };
  const plain = !files.length && !poll;
  useEffect(() => {
    if (!open) return void rec.cancel();
    if (start.with === "photo" && !voice) setPicking(true);
    if (start.with === "poll" && !poll && !voice) setPoll(["", ""]);
    if (start.with === "voice" && plain && !voice) void record();
    // Only as it opens: what's inside then changes by hand.
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);
  useEffect(() => { setError(null); }, [body, files, poll, voice]);

  const options = (poll ?? []).map((o) => o.trim()).filter(Boolean);
  const ready = !recording && (theme ? files.length > 0 : body.trim().length > 0 || (files.length > 0 && !poll) || !!voice) && (!poll || options.length >= POLL_OPTIONS_MIN);
  const left = POST_MAX - body.length;

  const submit = async () => {
    const problem = publicTextProblem([body, ...options].join("\n"));
    if (problem) return setError(problem);
    const form = new FormData();
    form.append("body", body);
    form.append("audience", audience);
    if (poll) form.append("poll", JSON.stringify(options));
    if (about) form.append("aboutToday", "true");
    if (theme) form.append("theme", theme.key);
    files.forEach((f) => form.append("photos", f));
    if (voice) {
      form.append("durationMs", String(Math.round(voice.durationMs)));
      form.append("peaks", JSON.stringify(voice.peaks));
      form.append("voice", voice.blob, `voice.${voice.mime.split("/")[1] || "webm"}`);
    }
    try {
      await create.mutateAsync(form);
      setBody(""); setFiles([]); setPoll(null); setVoice(null);
      onOpenChange(false);
      toast({ title: audience === "friends" ? "Posted to your friends" : "Posted" });
    } catch (e: any) {
      setError(e.message); // What they wrote stays put.
    }
  };

  return (
    <>
      <VfSheet
        // Steps aside for the photo picker, then comes back with everything as it was.
        open={open && !picking}
        onOpenChange={onOpenChange}
        title={about ? "Say why" : theme ? theme.title : "New post"}
        data-testid="sheet-composer"
        className={keyboard ? "max-sm:!bottom-[var(--kb)] max-sm:!max-h-[calc(100dvh-var(--kb)-12px)]" : undefined}
        style={{ "--kb": `${keyboard}px` } as React.CSSProperties}
        footer={
          <VfButton fullWidth size="lg" disabled={!ready} loading={create.isPending} onClick={submit} data-testid="button-publish">Post</VfButton>
        }
      >
        {about && (
          <p className="mb-3 pl-3 border-l-2 border-vf-line text-[14px] text-vf-muted">{about.text} <span className="text-vf-text">{about.answer}.</span></p>
        )}
        <textarea
          ref={field}
          autoFocus={start.with !== "voice"}
          value={body}
          onChange={(e) => setBody(e.target.value.slice(0, POST_MAX))}
          rows={voice || recording ? 2 : 4}
          aria-label={poll ? "Your question" : "Your post"}
          placeholder={about ? "Make your case" : poll ? "Ask something" : voice || recording ? "Add a line, so it makes sense without sound" : theme ? theme.ask : "What's on your mind?"}
          className="w-full resize-none bg-transparent text-[17px] leading-[26px] text-vf-text placeholder:text-vf-faint outline-none"
          data-testid="input-post"
        />
        <VoiceDraft recording={recording} elapsed={rec.elapsed} voice={voice} onStop={rec.stop} onAgain={record} onRemove={() => { rec.cancel(); setVoice(null); }} />
        {poll && (
          <div className="mt-1 mb-3 flex flex-col gap-2">
            {poll.map((o, i) => (
              <div key={i} className="flex items-center gap-1">
                <input
                  value={o}
                  onChange={(e) => setPoll(poll.map((x, j) => (j === i ? e.target.value.slice(0, POLL_OPTION_MAX) : x)))}
                  placeholder={`Answer ${i + 1}`}
                  aria-label={`Answer ${i + 1}`}
                  className="flex-1 min-w-0 h-11 rounded-[10px] border border-vf-line bg-transparent px-3.5 text-[15px] text-vf-text placeholder:text-vf-faint outline-none focus:border-vf-text/30"
                  data-testid={`input-poll-${i}`}
                />
                {poll.length > POLL_OPTIONS_MIN && (
                  <IconButton label={`Remove answer ${i + 1}`} onClick={() => setPoll(poll.filter((_, j) => j !== i))}><X className="w-4 h-4" /></IconButton>
                )}
              </div>
            ))}
            {poll.length < POLL_OPTIONS_MAX && (
              <button type="button" onClick={() => setPoll([...poll, ""])} className="self-start min-h-[44px] inline-flex items-center gap-1.5 text-[14px] text-vf-muted hover:text-vf-text" data-testid="button-add-option">
                <Plus className="w-4 h-4" /> Add an answer
              </button>
            )}
          </div>
        )}
        {previews.length > 0 && (
          <div className="mb-3 grid grid-cols-4 gap-2">
            {previews.map((u, i) => (
              <div key={u} className="relative aspect-square rounded-[10px] overflow-hidden bg-[var(--vf-elevated)]">
                <img src={u} alt={`Photo ${i + 1}`} className="w-full h-full object-cover" />
                <button type="button" aria-label={`Remove photo ${i + 1}`} onClick={() => setFiles(files.filter((_, j) => j !== i))} className="absolute top-0 right-0 w-9 h-9 flex items-start justify-end p-1">
                  <span className="w-6 h-6 rounded-full bg-black/65 text-white flex items-center justify-center"><X className="w-3.5 h-3.5" /></span>
                </button>
              </div>
            ))}
          </div>
        )}
        {error && <p role="alert" className="mb-3 text-[14px] text-[color:var(--vf-danger)]" data-testid="text-post-error">{error}</p>}
        <div className="flex items-center gap-1 border-t border-vf-line pt-2 -mx-1">
          <IconButton label="Add photos" disabled={files.length >= POST_PHOTOS_MAX || !!voice || recording} onClick={() => setPicking(true)} data-testid="button-add-photos"><ImagePlus className="w-5 h-5" /></IconButton>
          {canRecordVoice() && !theme && <IconButton label="Record your voice" disabled={!plain || !!voice || recording} onClick={record} data-testid="button-add-voice"><Mic className="w-5 h-5" /></IconButton>}
          {!theme && <IconButton label={poll ? "Remove the poll" : "Add a poll"} aria-pressed={!!poll} disabled={!!voice || recording} className={poll ? "!text-vf-ember" : undefined} onClick={() => { setPoll(poll ? null : ["", ""]); field.current?.focus(); }} data-testid="button-add-poll"><BarChart3 className="w-5 h-5" /></IconButton>}
          {left <= 50 && <span className="vf-figure text-[12px] text-vf-faint px-1">{left}</span>}
          <button
            type="button"
            onClick={() => setAudience(audience === "everyone" ? "friends" : "everyone")}
            className="ml-auto min-h-[44px] px-2 inline-flex items-center gap-1.5 text-[13.5px] text-vf-muted hover:text-vf-text"
            aria-label={`Who sees it: ${AUDIENCES.find((a) => a.value === audience)!.label}. Tap to change.`}
            data-testid="button-audience"
          >
            {audience === "everyone" ? <Globe className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            {AUDIENCES.find((a) => a.value === audience)!.label}
          </button>
        </div>
      </VfSheet>
      <PhotoSourceSheet
        open={picking}
        onClose={() => setPicking(false)}
        multiple
        title="Add photos"
        onFiles={(fs) => {
          const room = POST_PHOTOS_MAX - files.length;
          if (fs.length > room) toast({ title: `Up to ${POST_PHOTOS_MAX} photos in one post` });
          setFiles([...files, ...fs.slice(0, room)]);
        }}
      />
    </>
  );
}
