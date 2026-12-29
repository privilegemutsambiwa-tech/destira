// Storage links against a stand-in for Supabase Storage: what a phone is sent
// before and after a restart, and how the small copies get made.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import http from "http";
import type { AddressInfo } from "net";
import sharp from "sharp";

const files = new Map<string, Buffer>();
let signed = 0;
let server: http.Server;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c)).on("end", () => {
      const body = Buffer.concat(chunks);
      const url = decodeURIComponent(req.url!.split("?")[0]);
      const json = (status: number, v: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
      const key = url.split("/user-photos/")[1];
      if (url.includes("/object/sign/")) {
        if (!files.has(key)) return json(400, { statusCode: "404", error: "not_found", message: "Object not found" });
        return json(200, { signedURL: `/object/sign/user-photos/${key}?token=${++signed}` });
      }
      if (req.method === "DELETE") {
        for (const k of JSON.parse(body.toString()).prefixes) files.delete(k);
        return json(200, []);
      }
      if (req.method === "GET") {
        const f = files.get(key);
        if (!f) return json(400, { message: "Object not found" });
        res.writeHead(200, { "content-type": "image/jpeg" });
        return res.end(f);
      }
      files.set(key, body);
      json(200, { Key: key, Id: "1" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  vi.stubEnv("VITE_SUPABASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key");
});
afterAll(() => { vi.unstubAllEnvs(); server.close(); });
beforeEach(() => { files.clear(); signed = 0; });

const saved = new Map<string, { url: string; until: number }>();
const store = {
  get: async (k: string) => saved.get(k) ?? null,
  keep: async (k: string, l: { url: string; until: number }) => { saved.set(k, l); return l; },
  drop: async (ks: string[]) => { ks.forEach((k) => saved.delete(k)); },
};
/** The server's memory starts empty, as after a deploy. */
async function restart(withStore: typeof store | null = store) {
  vi.resetModules();
  const s = await import("../../server/storage/objectStorage");
  s.setLinkStore(withStore);
  return { ...s, ...(await import("../../server/photo-sizes")) };
}

it("hands out the same link before and after a restart, until the photo is deleted", async () => {
  files.set("a.jpg", Buffer.from("x"));
  let s = await restart();
  const [one, two] = await Promise.all([s.getSignedUrl("a.jpg", s.MEDIA_LINK_SECONDS), s.getSignedUrl("a.jpg", s.MEDIA_LINK_SECONDS)]);
  expect(two).toBe(one);
  s = await restart();
  expect(await s.getSignedUrl("a.jpg", s.MEDIA_LINK_SECONDS)).toBe(one);
  expect(signed).toBe(1);
  await s.deleteObject("a.jpg");
  expect(await s.getSignedUrl("a.jpg", s.MEDIA_LINK_SECONDS)).toBeNull();
});

it("still hands out links when the saved ones can't be reached", async () => {
  files.set("b.jpg", Buffer.from("x"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const down = async () => { throw new Error("database down"); };
  const s = await restart({ get: down, keep: down, drop: down } as any);
  expect(await s.getSignedUrl("b.jpg", s.MEDIA_LINK_SECONDS)).toContain("token=");
});

it("makes a missing small copy once and removes it with the photo", async () => {
  files.set("c.jpg", await sharp({ create: { width: 1200, height: 900, channels: 3, background: "#a33" } }).jpeg().toBuffer());
  const s = await restart();
  expect(await s.sizedKey("c.jpg", 160)).toBe("c.w160.webp");
  expect((await sharp(files.get("c.w160.webp")!).metadata()).width).toBe(160);
  expect(await s.getSignedUrl("c.w160.webp", s.MEDIA_LINK_SECONDS)).toContain("c.w160.webp");
  await s.deleteObject("c.jpg");
  expect(files.size).toBe(0);
});
