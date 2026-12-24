// Pictures members send in, cleaned and named in one place.
//
//  - Every picture is redrawn from its pixels before it's kept: that drops
//    where and when it was taken, and anything hidden in the file. A file that
//    isn't really a picture is refused.
//  - Each file's name carries a mark of who uploaded it, so nobody can put
//    someone else's file on their own profile (and then delete it), or point
//    a post at an address outside Destira.
import crypto from "crypto";
import path from "path";
import sharp from "sharp";
import { putObject } from "./storage/objectStorage";

const secret = () => process.env.SESSION_SECRET || "local-dev-insecure-secret";
const ownerMark = (userId: string) => crypto.createHmac("sha256", secret()).update(`upload:${userId}`).digest("hex").slice(0, 16);

export class BadPictureError extends Error {
  status = 415;
  constructor() {
    super("That photo wouldn't open. Try a JPEG or PNG, or a screenshot of it.");
  }
}

// 50 megapixels is past any phone camera's normal photo; more is a file made
// to use up the server's memory.
export const openPicture = (buf: Buffer) => sharp(buf, { limitInputPixels: 50_000_000 }).rotate();

const EXT: Record<string, string> = { jpeg: ".jpg", png: ".png", webp: ".webp", gif: ".gif" };
const TYPE: Record<string, string> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };

/** Cleans and stores a picture. Returns its "/uploads/..." path and the name
 *  its smaller copies share. */
export async function storePicture(userId: string, buf: Buffer): Promise<{ url: string; filename: string; base: string }> {
  let data: Buffer, format: string;
  try {
    const out = await openPicture(buf).toBuffer({ resolveWithObject: true });
    data = out.data;
    format = out.info.format;
  } catch {
    throw new BadPictureError();
  }
  if (!EXT[format]) throw new BadPictureError();
  const base = `${Date.now()}-${crypto.randomBytes(12).toString("hex")}-${ownerMark(userId)}`;
  const filename = `${base}${EXT[format]}`;
  await putObject(filename, data, TYPE[format]);
  return { url: `/uploads/${filename}`, filename, base };
}

/** The "/uploads/..." path of a file this member uploaded, or null for
 *  anything else. The app is given signed "/m/..." links, so those count too. */
export function ownUpload(raw: unknown, userId: string): string | null {
  if (typeof raw !== "string" || raw.length > 600) return null;
  let key: string | null = null;
  if (raw.startsWith("/uploads/")) key = raw.slice("/uploads/".length);
  else {
    try {
      const u = new URL(raw);
      if (u.pathname.startsWith("/m/")) key = decodeURIComponent(u.pathname.slice("/m/".length));
    } catch {
      return null;
    }
  }
  if (!key || key !== path.basename(key)) return null;
  const mark = /^\d+-[0-9a-f]{24}-([0-9a-f]{16})(?:\.w\d+)?\.(?:jpg|png|webp|gif)$/.exec(key)?.[1];
  return mark === ownerMark(userId) ? `/uploads/${key}` : null;
}
