import { sized } from "@/lib/photo-url";

// Event photos are stored at 480, 960 and 1600px (server/routes/events.ts).
// Lists and cards ask for a smaller one: on mobile data, a 960px image is about
// a third of the 1600px one. Covers from elsewhere (official events) pass through.
export function eventImage(url: string | null | undefined, width: 480 | 960 | 1600): string | undefined {
  if (!url) return undefined;
  if (/-1600\.webp$/.test(url)) return url.replace(/-1600\.webp$/, `-${width}.webp`);
  // In the app a photo's address is a signed link: its name can't be changed,
  // so the size is asked for instead (server/photo-sizes.ts).
  return sized(url, width === 960 ? 800 : width);
}

/** A srcSet for the sizes we keep, or undefined for covers from elsewhere. */
export function eventImageSrcSet(url: string | null | undefined): string | undefined {
  if (!url || !/-1600\.webp(\?|$)/.test(url)) return undefined;
  return ([480, 960, 1600] as const).map((w) => `${eventImage(url, w)} ${w}w`).join(", ");
}
