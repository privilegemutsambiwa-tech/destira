// The widths a member's photo is kept at. Each one is a separate download for
// a phone, so screens share this short list (client/src/lib/photo-url.ts asks,
// server/photo-sizes.ts makes them).
export const PHOTO_WIDTHS = [160, 480, 800, 1600] as const;
export type PhotoWidth = (typeof PHOTO_WIDTHS)[number];

/** The name of a photo's copy at this width; null for a file with no copies. */
export function copyName(key: string, width: PhotoWidth): string | null {
  const m = /^(.+)\.(?:jpe?g|png|webp)$/i.exec(key);
  return m && !/\.w\d+$/.test(m[1]) ? `${m[1]}.w${width}.webp` : null;
}
