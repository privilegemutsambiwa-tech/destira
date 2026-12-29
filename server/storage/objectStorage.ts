import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { PHOTO_WIDTHS, copyName } from "@shared/photo-sizes";

// Dual-mode, same shape as server/db.ts's DATABASE_URL branch: a real
// service-role key switches every upload/read/delete to Supabase Storage;
// without one (local dev, or before this is configured) everything falls
// back to the local uploads/ disk directory exactly as before this
// migration, so nothing breaks for a dev running without cloud credentials.
export const UPLOAD_DIR = path.join(process.cwd(), "uploads");
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

export const BUCKET = "user-photos";

const supabaseUrl = process.env.VITE_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Deliberately the service-role key, never the VITE_-prefixed anon key —
// this bucket is private, and only server-side code (never the client
// bundle) should be able to read or write it directly. Client access only
// ever happens through a short-lived signed URL minted below.
let client: SupabaseClient | null = null;
if (supabaseUrl && serviceRoleKey) {
  client = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
} else if (process.env.NODE_ENV === "production") {
  console.warn(
    "[SECURITY] SUPABASE_SERVICE_ROLE_KEY (or VITE_SUPABASE_URL) is not set in production — " +
      "uploads are falling back to local disk, which does not survive a container restart/redeploy.",
  );
}

export const isObjectStorageEnabled = !!client;

function assertClient(): SupabaseClient {
  if (!client) throw new Error("Object storage is not configured (missing SUPABASE_SERVICE_ROLE_KEY)");
  return client;
}

/** Creates the bucket if it doesn't already exist. Safe to call repeatedly. */
export async function ensureBucketExists(): Promise<void> {
  const c = assertClient();
  const { data: buckets, error: listError } = await c.storage.listBuckets();
  if (listError) throw new Error(`Failed to list buckets: ${listError.message}`);
  if (buckets?.some((b) => b.name === BUCKET)) return;

  const { error: createError } = await c.storage.createBucket(BUCKET, {
    public: false,
    fileSizeLimit: "10MB",
  });
  if (createError) throw new Error(`Failed to create bucket "${BUCKET}": ${createError.message}`);
}

// Every stored file gets a fresh, unique name (generateFilename, or a content
// hash), so a key's bytes never change: phones may keep a copy for 30 days
// instead of asking again every hour (Supabase's default).
const OBJECT_CACHE_SECONDS = String(30 * 24 * 3600);

export async function putObject(key: string, data: Buffer, contentType: string): Promise<void> {
  if (client) {
    const { error } = await client.storage.from(BUCKET).upload(key, data, { contentType, upsert: true, cacheControl: OBJECT_CACHE_SECONDS });
    if (error) throw new Error(`Object storage upload failed for "${key}": ${error.message}`);
    return;
  }
  await fs.promises.writeFile(path.join(UPLOAD_DIR, key), data);
}

export async function getObjectBuffer(key: string): Promise<Buffer | null> {
  if (client) {
    const { data, error } = await client.storage.from(BUCKET).download(key);
    if (error || !data) return null;
    return Buffer.from(await data.arrayBuffer());
  }
  try {
    return await fs.promises.readFile(path.join(UPLOAD_DIR, key));
  } catch {
    return null;
  }
}

/** Deletes the file and every smaller copy made of it (server/photo-sizes.ts). */
export async function deleteObject(key: string): Promise<void> {
  const keys = [key, ...PHOTO_WIDTHS.map((w) => copyName(key, w)).filter((k): k is string => !!k)];
  for (const k of keys) signedCache.delete(k);
  if (client) {
    await client.storage.from(BUCKET).remove(keys);
    await linkStore?.drop(keys.map(linkKey)).catch((e) => console.error("[storage] couldn't drop saved links:", e));
    return;
  }
  await Promise.all(keys.map((k) => fs.promises.unlink(path.join(UPLOAD_DIR, k)).catch(() => {})));
}

/** Whether the file is there. With storage on, asking leaves its link ready. */
export async function objectExists(key: string): Promise<boolean> {
  if (client) return !!(await getSignedUrl(key, MEDIA_LINK_SECONDS));
  return fs.promises.access(path.join(UPLOAD_DIR, key)).then(() => true, () => false);
}

/** Recovers the object key from a stored "/uploads/<key>" URL, or null for
 *  anything else (empty, or some other host/scheme entirely) — the shape a
 *  DB column holds when a record predates uploads, or was never a photo. */
export function keyFromUploadUrl(url: string | null | undefined): string | null {
  if (!url || !url.startsWith("/uploads/")) return null;
  return url.slice("/uploads/".length);
}

// Signed links handed out recently, reused while they have at least half
// their life left. Supabase mints a different link on every call, and a
// different link is a different file to the phone's cache: without this,
// every photo was downloaded again each time a screen asked for it.
const signedCache = new Map<string, { url: string; until: number }>();
const SIGNED_CACHE_MAX = 20_000;
/** How long a photo's storage link works. A phone keeps its copy for as long
 *  as the link stays the same, which is at least half of this. */
export const MEDIA_LINK_SECONDS = 14 * 86_400;

// The same links, kept through a restart (server/media-links.ts sets this).
type Link = { url: string; until: number };
interface LinkStore {
  get(key: string): Promise<Link | null>;
  keep(key: string, link: Link, enough: number): Promise<Link>;
  drop(keys: string[]): Promise<void>;
}
let linkStore: LinkStore | null = null;
export const setLinkStore = (s: LinkStore | null) => { linkStore = s; };
// Marked with the key that signed it, so changing that key retires them all.
const signer = crypto.createHash("sha256").update(serviceRoleKey ?? "").digest("hex").slice(0, 12);
const linkKey = (key: string) => `${signer}:${key}`;
const signing = new Map<string, Promise<string | null>>();

/** Null when object storage isn't configured — callers fall back to streaming the buffer instead. */
export async function getSignedUrl(key: string, expiresInSeconds = 3600): Promise<string | null> {
  if (!client) return null;
  const enough = Date.now() + (expiresInSeconds * 1000) / 2;
  const hit = signedCache.get(key);
  if (hit && hit.until > enough) return hit.url;
  // One at a time per file, so a screen of the same face gets one link.
  const slot = `${key}|${expiresInSeconds}`;
  let job = signing.get(slot);
  if (!job) {
    job = findOrSign(client, key, expiresInSeconds, enough).finally(() => signing.delete(slot));
    signing.set(slot, job);
  }
  return job;
}

async function findOrSign(c: SupabaseClient, key: string, expiresInSeconds: number, enough: number): Promise<string | null> {
  // The saved links are a saving, never a reason for a photo not to load.
  const trouble = (e: unknown) => { console.error("[storage] saved links unavailable:", e); return null; };
  let link = (await linkStore?.get(linkKey(key)).catch(trouble)) ?? null;
  if (!link || link.until <= enough) {
    const { data, error } = await c.storage.from(BUCKET).createSignedUrl(key, expiresInSeconds);
    if (error || !data) return null;
    link = { url: data.signedUrl, until: Date.now() + expiresInSeconds * 1000 };
    // Short links (a console preview) aren't worth keeping.
    if (linkStore && expiresInSeconds >= 86_400) link = (await linkStore.keep(linkKey(key), link, enough).catch(trouble)) ?? link;
  }
  if (signedCache.size >= SIGNED_CACHE_MAX) signedCache.delete(signedCache.keys().next().value as string);
  signedCache.delete(key);
  signedCache.set(key, link);
  return link.url;
}

export function generateFilename(originalname: string, fallbackExt = ".jpg"): string {
  const uniqueSuffix = Date.now() + "-" + crypto.randomBytes(12).toString("hex");
  // The sender names the file, so only an ending we know is kept.
  const sent = path.extname(originalname).toLowerCase();
  return `${uniqueSuffix}${sent in EXT_CONTENT_TYPES ? sent : fallbackExt}`;
}

const EXT_CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

/** Best-effort content-type from a file's extension — used by callers (e.g.
 *  the uploads-to-storage migration script) that don't have a multer-supplied
 *  mimetype to go on. */
export function inferContentType(filename: string): string {
  return EXT_CONTENT_TYPES[path.extname(filename).toLowerCase()] ?? "application/octet-stream";
}

// ── App downloads ──
// The Android APK people install from destira.date/download/android. Its
// own private bucket: the photo bucket caps files at 10MB, and an APK is
// bigger. Uploaded by script/publish-apk.ts; handed out as a short-lived
// signed link by server/app-update.ts.
export const APP_BUCKET = "app-downloads";
export const ANDROID_APK_KEY = "android/Destira.apk";
/** What version ANDROID_APK_KEY is: { versionCode, versionName, publishedAt }. */
export const ANDROID_MANIFEST_KEY = "android/latest.json";

export async function putAppDownload(key: string, data: Buffer, contentType: string): Promise<void> {
  const c = assertClient();
  const { data: buckets, error: listError } = await c.storage.listBuckets();
  if (listError) throw new Error(`Failed to list buckets: ${listError.message}`);
  if (!buckets?.some((b) => b.name === APP_BUCKET)) {
    const { error } = await c.storage.createBucket(APP_BUCKET, { public: false, fileSizeLimit: "50MB" });
    if (error) throw new Error(`Failed to create bucket "${APP_BUCKET}": ${error.message}`);
  }
  const { error } = await c.storage.from(APP_BUCKET).upload(key, data, { contentType, upsert: true, cacheControl: "60" });
  if (error) throw new Error(`Upload of "${key}" failed: ${error.message}`);
}

/** A small JSON file from the app-downloads bucket; null if it isn't there. */
export async function readAppDownloadJson<T>(key: string): Promise<T | null> {
  if (!client) return null;
  const { data, error } = await client.storage.from(APP_BUCKET).download(key);
  if (error || !data) return null;
  try {
    return JSON.parse(await data.text()) as T;
  } catch {
    return null;
  }
}

/** A link that downloads the file under `filename`; null when storage isn't configured or the file isn't there. */
export async function appDownloadUrl(key: string, filename: string, expiresInSeconds = 600): Promise<string | null> {
  if (!client) return null;
  const { data, error } = await client.storage.from(APP_BUCKET).createSignedUrl(key, expiresInSeconds, { download: filename });
  if (error || !data) return null;
  return data.signedUrl;
}
