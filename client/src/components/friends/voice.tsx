// Voice on Friends: play one, or record one and hear it before it goes up.
import { useEffect, useRef, useState } from "react";
import { Loader2, Pause, Play, Square, X } from "lucide-react";
import { IconButton, VfButton } from "@/components/ui-vf";
import { clock } from "@/lib/dm-media";
import { VOICE_BARS, VOICE_POST_MAX_MS } from "@shared/friends-feed";

/** Only one voice at a time. */
let speaking: HTMLAudioElement | null = null;
/** Recordings already fetched this visit, so a second play costs no data. */
const fetched = new Map<string, string>();

async function playable(url: string): Promise<string> {
  if (url.startsWith("blob:")) return url;
  const hit = fetched.get(url);
  if (hit) return hit;
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error("gone");
  const local = URL.createObjectURL(await res.blob());
  fetched.set(url, local);
  return local;
}

export function VoicePlayer({ url, durationMs, peaks, label }: { url: string; durationMs: number; peaks: number[]; label: string }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "playing" | "failed">("idle");
  const [at, setAt] = useState(0);
  const [fast, setFast] = useState(false);
  useEffect(() => () => { audio.current?.pause(); audio.current = null; }, [url]);

  const toggle = async () => {
    if (state === "playing") return audio.current?.pause();
    try {
      if (!audio.current) {
        setState("loading");
        const a = new Audio(await playable(url));
        a.ontimeupdate = () => setAt(a.currentTime * 1000);
        a.onplay = () => setState("playing");
        a.onpause = () => setState("idle");
        a.onended = () => { setState("idle"); setAt(0); };
        audio.current = a;
      }
      if (speaking !== audio.current) speaking?.pause();
      speaking = audio.current;
      audio.current.playbackRate = fast ? 1.5 : 1;
      await audio.current.play();
    } catch {
      audio.current = null;
      setState("failed"); // Tapping again tries again.
    }
  };
  const speed = () => {
    setFast(!fast);
    if (audio.current) audio.current.playbackRate = fast ? 1 : 1.5;
  };

  const done = durationMs ? at / durationMs : 0;
  const bars = peaks.length ? peaks : Array<number>(VOICE_BARS).fill(0);
  return (
    <div className="flex items-center gap-3" data-testid="voice-player">
      <button type="button" onClick={toggle} disabled={state === "loading"} aria-label={state === "playing" ? "Pause" : `Play ${label}, ${Math.round(durationMs / 1000)} seconds`}
        className="vf-press w-12 h-12 shrink-0 rounded-full border border-vf-line bg-[var(--vf-elevated)] text-vf-text inline-flex items-center justify-center" data-testid="button-play-voice">
        {state === "loading" ? <Loader2 className="w-5 h-5 animate-spin" /> : state === "playing" ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
      </button>
      <div aria-hidden="true" className="flex-1 min-w-0 h-10 flex items-center gap-[2px]">
        {bars.map((p, i) => (
          <span key={i} className={`flex-1 rounded-full ${(i + 0.5) / bars.length <= done ? "bg-vf-ember" : "bg-vf-text/25"}`} style={{ height: `${Math.max(8, p)}%` }} />
        ))}
      </div>
      <span className="vf-figure text-[13px] text-vf-muted shrink-0" data-testid="voice-time">{state === "failed" ? "Didn't play" : clock(at || durationMs)}</span>
      <button type="button" onClick={speed} aria-pressed={fast} aria-label="Play at one and a half speed" className={`w-11 h-11 -mx-1.5 shrink-0 vf-figure text-[13px] ${fast ? "text-vf-ember font-medium" : "text-vf-faint"}`}>1.5x</button>
    </div>
  );
}

export interface Recorded { blob: Blob; url: string; durationMs: number; mime: string; peaks: number[] }

/** Recording, or what was just recorded. */
export function VoiceDraft({ recording, elapsed, voice, onStop, onAgain, onRemove }: {
  recording: boolean; elapsed: number; voice: Recorded | null; onStop: () => void; onAgain: () => void; onRemove: () => void;
}) {
  if (recording) {
    return (
      <div className="mb-3 flex items-center gap-3" data-testid="voice-recording">
        <span className="vf-figure text-[17px] text-vf-text w-12" role="timer">{clock(elapsed)}</span>
        <div className="flex-1 h-1 rounded-full bg-vf-text/10 overflow-hidden" aria-hidden="true">
          <div className="h-full bg-vf-ember transition-[width] duration-200 ease-linear motion-reduce:transition-none" style={{ width: `${Math.min(100, (elapsed / VOICE_POST_MAX_MS) * 100)}%` }} />
        </div>
        <IconButton label="Throw it away" onClick={onRemove}><X className="w-5 h-5" /></IconButton>
        <VfButton size="sm" variant="secondary" onClick={onStop} leading={<Square className="w-3.5 h-3.5 fill-current" />} data-testid="button-stop-voice">Stop</VfButton>
      </div>
    );
  }
  if (!voice) return null;
  return (
    <div className="mb-3" data-testid="voice-draft">
      <VoicePlayer url={voice.url} durationMs={voice.durationMs} peaks={voice.peaks} label="your recording" />
      <div className="mt-1 flex gap-5 text-[14px] text-vf-muted">
        <button type="button" onClick={onAgain} className="min-h-[44px] hover:text-vf-text" data-testid="button-record-again">Record again</button>
        <button type="button" onClick={onRemove} className="min-h-[44px] hover:text-vf-text" data-testid="button-remove-voice">Remove</button>
      </div>
    </div>
  );
}
