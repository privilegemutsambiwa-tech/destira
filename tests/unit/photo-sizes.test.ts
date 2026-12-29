import { afterAll, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { UPLOAD_DIR, deleteObject, putObject } from "../../server/storage/objectStorage";
import { askedWidth, copyFor, sizedKey } from "../../server/photo-sizes";
import { sized, widthFor } from "../../client/src/lib/photo-url";
import { eventImage, eventImageSrcSet } from "../../client/src/lib/event-image";
import { roomPhotos } from "../../client/src/lib/lounge-warmup";

const base = `test-sizes-${process.pid}`;
const here = (k: string) => fs.existsSync(path.join(UPLOAD_DIR, k));
const clean = () => fs.readdirSync(UPLOAD_DIR).filter((f) => f.startsWith(base)).forEach((f) => fs.unlinkSync(path.join(UPLOAD_DIR, f)));
beforeEach(clean);
afterAll(clean);
const photo = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: "#a33", noise: { type: "gaussian", mean: 128, sigma: 40 } } as any }).jpeg({ quality: 90 }).toBuffer();

describe("which copy serves a link", () => {
  it("never hands out the original of a photo", () => {
    expect(copyFor("a-b.jpg", null)).toBe("a-b.w1600.webp");
    expect(copyFor("a-b.png", 160)).toBe("a-b.w160.webp");
  });
  it("goes down from a copy, never up", () => {
    expect(copyFor("a.w800.webp", 160)).toBe("a.w160.webp");
    expect(copyFor("a.w800.webp", 1600)).toBe("a.w800.webp");
    expect(copyFor("a.w800.webp", null)).toBe("a.w800.webp");
  });
  it("uses the sizes event and Friends photos already have", () => {
    expect(copyFor("e-1600.webp", 160)).toBe("e-480.webp");
    expect(copyFor("e-1600.webp", 800)).toBe("e-960.webp");
    expect(copyFor("e-1600.webp", null)).toBe("e-1600.webp");
    expect(copyFor("f-1080.webp", 480)).toBe("f-480.webp");
    expect(copyFor("f-1080.webp", 800)).toBe("f-1080.webp");
    expect(copyFor("e-960.webp", 480)).toBe("e-960.webp");
  });
  it("leaves videos and GIFs alone, and refuses other widths", () => {
    expect(copyFor("v.mp4", 160)).toBe("v.mp4");
    expect(copyFor("g.gif", 160)).toBe("g.gif");
    expect([askedWidth("160"), askedWidth("161"), askedWidth(undefined), askedWidth(["160", "480"])]).toEqual([160, null, null, null]);
  });
});

describe("making the copy", () => {
  it("makes it once, much smaller, and deletes it with the photo", async () => {
    const original = await photo(2000, 2500);
    await putObject(`${base}.jpg`, original, "image/jpeg");
    const keys = await Promise.all([1, 2, 3].map(() => sizedKey(`${base}.jpg`, 160)));
    expect(new Set(keys)).toEqual(new Set([`${base}.w160.webp`]));
    const small = fs.readFileSync(path.join(UPLOAD_DIR, keys[0]));
    expect((await sharp(small).metadata()).width).toBe(160);
    expect(small.length).toBeLessThan(original.length / 20);
    await deleteObject(`${base}.jpg`);
    expect(here(`${base}.jpg`) || here(keys[0])).toBe(false);
  });
  it("serves the file itself when it can't be resized or has no copies", async () => {
    await putObject(`${base}-bad.jpg`, Buffer.from("not a photo"), "image/jpeg");
    expect(await sizedKey(`${base}-bad.jpg`, 480)).toBe(`${base}-bad.jpg`);
    expect(await sizedKey(`${base}-gone.jpg`, 480)).toBe(`${base}-gone.jpg`);
    expect(await sizedKey(`${base}-gone-1600.webp`, 480)).toBe(`${base}-gone-1600.webp`);
  });
  it("gets through more photos than it resizes at once", async () => {
    const small = await photo(300, 300);
    const names = Array.from({ length: 7 }, (_, i) => `${base}-q${i}.jpg`);
    await Promise.all(names.map((n) => putObject(n, small, "image/jpeg")));
    const made = await Promise.all(names.map((n) => sizedKey(n, 160)));
    expect(made.every((k) => k.endsWith(".w160.webp") && here(k))).toBe(true);
  });
});

describe("addresses the screens ask for", () => {
  it("adds the width to our photos only", () => {
    expect(sized("/uploads/a.jpg", 160)).toBe("/uploads/a.jpg?w=160");
    expect(sized("https://www.destira.date/m/a.jpg?e=1&s=x", 480)).toBe("https://www.destira.date/m/a.jpg?e=1&s=x&w=480");
    for (const other of ["https://lh3.googleusercontent.com/a.jpg", "/brand/destira-icon-192.png", "blob:x", "/uploads/v.mp4"]) expect(sized(other, 160)).toBe(other);
    expect(sized(null, 160)).toBeUndefined();
    expect([widthFor(40), widthFor(64), widthFor(112), widthFor(600)]).toEqual([160, 160, 480, 1600]);
  });
  it("sizes event covers in the app too", () => {
    expect(eventImage("/uploads/e-1600.webp", 480)).toBe("/uploads/e-480.webp");
    expect(eventImage("https://d/m/e-1600.webp?e=1&s=x", 480)).toBe("https://d/m/e-1600.webp?e=1&s=x&w=480");
    expect(eventImageSrcSet("https://d/m/e-1600.webp?e=1&s=x")).toContain("&w=800 960w");
  });
  it("warms only a room's newest photos", () => {
    const m = (i: number) => ({ contentType: "image", mediaUrl: `/uploads/${i}.jpg` });
    expect(roomPhotos([m(1), m(2), m(3), { contentType: "text" }, m(4), m(5), { ...m(6), deletedForEveryone: true }])).toEqual([2, 3, 4, 5].map((i) => `/uploads/${i}.jpg?w=800`));
  });
});
