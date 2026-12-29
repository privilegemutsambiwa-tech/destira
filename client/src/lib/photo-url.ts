// The address of a member's photo at the size it's shown. A face in a list is
// a few KB this way, not the whole photo (server/photo-sizes.ts makes the
// copies). Each width is its own download, so there are only a few.
import { PHOTO_WIDTHS, type PhotoWidth } from "@shared/photo-sizes";

// "/uploads/..." on the website, a signed ".../m/..." link in the app.
const OURS = /^(?:https?:\/\/[^/]+)?\/(?:uploads|m)\/[^?#]+\.(?:jpe?g|png|webp)(?:\?[^#]*)?$/i;

export function sized(url: string, width: PhotoWidth): string;
export function sized(url: string | null | undefined, width: PhotoWidth): string | undefined;
export function sized(url: string | null | undefined, width: PhotoWidth): string | undefined {
  if (!url) return undefined;
  if (!OURS.test(url) || /[?&]w=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}w=${width}`;
}

/** For something this many CSS pixels wide, sharp on a phone's screen. */
export const widthFor = (cssPx: number): PhotoWidth => PHOTO_WIDTHS.find((w) => w >= cssPx * 2.5) ?? 1600;
