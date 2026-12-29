// Photos at the size they're shown.
//
// A member's photo is kept as they sent it (up to 5 MB), and most screens show
// it as a small circle. Every download counts against the storage plan's
// monthly allowance and the member's data, so a link can ask for a width
// ("?w=160") and gets a small webp copy, made the first time it's needed and
// kept beside the original. A link with no width never gets the original
// either: 1600 px is the largest any screen shows.
import { getObjectBuffer, objectExists, putObject } from "./storage/objectStorage";
import { openPicture } from "./uploads";
import { PHOTO_WIDTHS, copyName, type PhotoWidth } from "@shared/photo-sizes";

const LARGEST: PhotoWidth = 1600;
const QUALITY: Record<PhotoWidth, number> = { 160: 74, 480: 76, 800: 78, 1600: 80 };

/** The width asked for in a link, or null for none (or one we don't keep). */
export function askedWidth(raw: unknown): PhotoWidth | null {
  const n = Number(raw);
  return (PHOTO_WIDTHS as readonly number[]).includes(n) ? (n as PhotoWidth) : null;
}

/** The copy that serves this file at this width; the file itself when it has
 *  no smaller copy (videos, GIFs, files that are already a copy). */
export function copyFor(key: string, width: PhotoWidth | null): string {
  // Event and Friends photos are stored only as a set of sizes.
  const set = /^(.*)-(1600|1080)\.webp$/.exec(key);
  if (set) {
    if (!width || width >= Number(set[2])) return key;
    if (width <= 480) return `${set[1]}-480.webp`;
    return set[2] === "1600" ? `${set[1]}-960.webp` : key;
  }
  if (/-(480|960)\.webp$/.test(key)) return key;
  const copy = /^(.*)\.w(800|1600)\.webp$/.exec(key);
  if (copy) return width && width < Number(copy[2]) ? `${copy[1]}.w${width}.webp` : key;
  return copyName(key, width ?? LARGEST) ?? key;
}

// Two at a time: resizing is the heaviest thing this server does.
let running = 0;
const waiting: (() => void)[] = [];
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next(); // hands its place straight over
    else running--;
  }
}

const making = new Map<string, Promise<string>>();
// Files that wouldn't resize: served as they are, without trying every time.
const wontResize = new Set<string>();

async function make(key: string, copy: string, width: PhotoWidth): Promise<string> {
  // From the 800 px copy when there is one: a far smaller file to fetch.
  const mid = copy.replace(/\.w\d+\.webp$/, ".w800.webp");
  const source = (width < 800 && mid !== key ? await getObjectBuffer(mid) : null) ?? (await getObjectBuffer(key));
  if (!source) return key;
  try {
    const small = await openPicture(source).resize({ width, withoutEnlargement: true }).webp({ quality: QUALITY[width] }).toBuffer();
    await putObject(copy, small, "image/webp");
    return copy;
  } catch (e) {
    console.error(`[photo-sizes] couldn't make ${copy}:`, e);
    if (wontResize.size > 5000) wontResize.clear();
    wontResize.add(copy);
    return key;
  }
}

/** The stored file to send for this link. Makes the copy if it's missing. */
export async function sizedKey(key: string, width: PhotoWidth | null): Promise<string> {
  const copy = copyFor(key, width);
  if (copy === key || wontResize.has(copy)) return key;
  if (await objectExists(copy)) return copy;
  // A set's sizes are all made at upload. One that's missing stays missing.
  const made = /\.w(\d+)\.webp$/.exec(copy);
  if (!made) return key;
  let job = making.get(copy);
  if (!job) {
    job = inTurn(() => make(key, copy, Number(made[1]) as PhotoWidth)).finally(() => making.delete(copy));
    making.set(copy, job);
  }
  return job;
}
