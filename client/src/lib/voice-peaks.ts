// The shape of a recording, for drawing it: VOICE_BARS numbers from 0 to 100.
import { VOICE_BARS } from "@shared/friends-feed";

export async function peaksOf(blob: Blob): Promise<number[]> {
  const ctx = new AudioContext();
  try {
    const samples = (await ctx.decodeAudioData(await blob.arrayBuffer())).getChannelData(0);
    const step = Math.max(1, Math.floor(samples.length / VOICE_BARS));
    const loud = Array.from({ length: VOICE_BARS }, (_, i) => {
      let top = 0;
      const end = Math.min(samples.length, (i + 1) * step);
      for (let at = i * step; at < end; at++) top = Math.max(top, Math.abs(samples[at]));
      return top;
    });
    const max = Math.max(...loud, 0.01);
    return loud.map((x) => Math.round((x / max) * 100));
  } catch {
    return []; // Drawn flat. The recording itself is fine.
  } finally {
    void ctx.close().catch(() => {});
  }
}
