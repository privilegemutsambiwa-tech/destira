// What one member may do to another, or to the site, by sending a request the
// app itself never sends. Through the real routes.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "net";
import type { Server } from "http";
import { createHash } from "crypto";
import { and, eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import { authStorage } from "../../server/replit_integrations/auth/storage";
import { registerGroupsRoutes } from "../../server/routes/groups";
import { registerGroupExtrasRoutes } from "../../server/routes/group-extras";
import { registerMatchesRoutes } from "../../server/routes/matches";
import { registerMessagesRoutes } from "../../server/routes/messages";
import { registerInboxRoutes } from "../../server/routes/inbox";
import { registerProfilesRoutes } from "../../server/routes/profiles";
import { registerPhotosRoutes } from "../../server/routes/photos";
import { registerStoriesRoutes } from "../../server/routes/stories";
import { registerTwinRoutes } from "../../server/routes/twin";
import { registerInterviewsRoutes } from "../../server/routes/interviews";
import { confirmFromWebhook, providerFor } from "../../server/payments";
import { PaynowProvider } from "../../server/payments/paynow";
import { claimByInbox, emailIsProven, ensureEmailProofTable } from "../../server/email-proof";
import { lockTables } from "../../server/lock-tables";
import { ownUpload } from "../../server/uploads";
import { groups, matches, payments, profiles, twinProfilesStructured } from "@shared/schema";
import { addMember } from "./fixtures";

let server: Server;
let base = "";

const call = async (method: string, path: string, user?: string, body?: unknown) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(user ? { "x-test-user": user } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = text;
  try { json = JSON.parse(text); } catch { /* plain text */ }
  return { status: res.status, body: json };
};
const upload = async (user: string, bytes: Buffer, type = "image/jpeg") => {
  const form = new FormData();
  form.append("image", new Blob([new Uint8Array(bytes)], { type }), "x.jpg");
  const res = await fetch(`${base}/api/uploads/image`, { method: "POST", headers: { "x-test-user": user }, body: form });
  return { status: res.status, body: await res.json() };
};
const picture = () => sharp({ create: { width: 40, height: 30, channels: 3, background: "#844" } })
  .withExif({ IFD0: { Copyright: "home address" } }).jpeg().toBuffer();
const room = async (owner: string, members: string[] = [], over: Record<string, unknown> = {}) => {
  const g = await storage.createGroupFull({ name: "Room", description: "", type: "custom", ownerId: owner, privacyMode: "open", ...over });
  await storage.joinGroup(g.id, owner, owner);
  await storage.updateGroupMemberRole(g.id, owner, "owner");
  for (const m of members) await storage.joinGroup(g.id, m, m);
  return g.id;
};
const match = async (a: string, b: string, status: string) => {
  const m = await storage.createMatch(a, b);
  return (await storage.updateMatchStatus(m.id, status)).id;
};

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const u = req.get("x-test-user");
    req.isAuthenticated = () => !!u;
    if (u) req.user = { claims: { sub: u } };
    next();
  });
  for (const register of [registerGroupsRoutes, registerGroupExtrasRoutes, registerMatchesRoutes, registerMessagesRoutes, registerInboxRoutes,
    registerProfilesRoutes, registerPhotosRoutes, registerStoriesRoutes, registerTwinRoutes, registerInterviewsRoutes]) register(app as any);
  server = await new Promise<Server>((r) => { const s = app.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await ensureEmailProofTable();
  for (const id of ["ana", "ben", "cee", "dee", "eve"]) await addMember(id, { isPublic: true });
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("rooms", () => {
  it("a host can't rewrite whose room it is, its kind or its official mark", async () => {
    const id = await room("ana");
    for (const method of ["PUT", "PATCH"]) {
      await call(method, `/api/groups/${id}`, "ana", { name: "New name", isOfficial: true, ownerId: "eve", type: "circle" });
    }
    const [g] = await db.select().from(groups).where(eq(groups.id, id));
    expect(g).toMatchObject({ name: "New name", isOfficial: false, ownerId: "ana", type: "custom" });
  });
  it("nobody posts as the room, or with a picture that isn't their own upload", async () => {
    const id = await room("ana", ["ben"]);
    const post = (b: object) => call("POST", `/api/groups/${id}/messages`, "ben", b);
    for (const contentType of ["system", "prompt", "poll", "game", "hangout", "voice"]) {
      expect((await post({ content: "x", contentType })).status, contentType).toBe(400);
    }
    expect((await post({ content: "", contentType: "image", mediaUrl: "https://evil.example/track.gif" })).status).toBe(400);
    expect((await post({ content: "x".repeat(5000) })).status).toBe(400);
    expect((await post({ content: "hello" })).status).toBe(201);
    const up = await upload("ben", await picture());
    expect((await post({ content: "", contentType: "image", mediaUrl: up.body.url })).status).toBe(201);
  });
  it("a host of one room has no say in another", async () => {
    const mine = await room("ana");
    const theirs = await room("dee", ["ben"], { privacyMode: "request-to-join" });
    const msg = await storage.sendGroupMessage(theirs, "ben", "ben", "hi");
    expect((await call("DELETE", `/api/groups/${mine}/messages/${msg.id}`, "ana")).status).toBe(404);
    const ask = await storage.createJoinRequest(theirs, "eve");
    expect((await call("PUT", `/api/groups/${mine}/join-requests/${ask.id}`, "ana", { status: "approved" })).status).toBe(404);
    expect(await storage.isGroupMember(mine, "eve")).toBe(false);
  });
  it("an admin can't remove the owner, and nobody is given a made-up role", async () => {
    const id = await room("ana", ["ben", "cee"]);
    await storage.updateGroupMemberRole(id, "ben", "admin");
    expect((await call("DELETE", `/api/groups/${id}/members/ana`, "ben")).status).toBe(403);
    expect((await call("DELETE", `/api/groups/${id}/members/cee`, "ben")).status).toBe(200);
    expect((await call("PUT", `/api/groups/${id}/members/role`, "ana", { targetUserId: "ben", role: "owner" })).status).toBe(400);
  });
  it("a full room and a circle can't be walked into", async () => {
    const full = await room("ana");
    await storage.updateGroup(full, { maxMembers: 1 });
    expect((await call("POST", `/api/groups/${full}/join`, "ben")).status).toBe(409);
    const circle = await room("ana", [], { type: "circle" });
    expect((await call("POST", `/api/groups/${circle}/join`, "ben")).status).toBe(404);
  });
  it("a vote is for one of the poll's own choices", async () => {
    const id = await room("ana");
    const a = await storage.createPoll(id, "ana", "Tea?", ["Yes", "No"], false);
    const b = await storage.createPoll(id, "ana", "Coffee?", ["Yes", "No"], false);
    expect((await call("POST", `/api/polls/${a.poll.id}/vote`, "ana", { optionId: b.options[0].id })).status).toBe(400);
    expect((await call("POST", `/api/polls/${a.poll.id}/vote`, "ana", { optionId: a.options[0].id })).status).toBe(201);
  });
});

describe("matches and blocks", () => {
  it("a no, or an ended match, can't be turned back into a yes", async () => {
    for (const status of ["rejected", "unmatched"]) {
      const id = await match("ben", "ana", status);
      expect((await call("PUT", `/api/matches/${id}/respond`, "ana", { action: "accept" })).status).toBe(409);
      expect((await call("POST", `/api/likes/${id}/like-back`, "ana")).status).toBe(409);
      expect((await storage.getMatch(id))?.status).toBe(status);
      await db.delete(matches).where(eq(matches.id, id));
    }
  });
  it("a block stops messages in a chat they already had, both ways, and hides the profile", async () => {
    const id = await match("cee", "dee", "matched");
    expect((await call("POST", `/api/messages/${id}`, "cee", { content: "hi" })).status).toBe(201);
    await storage.blockUser("dee", "cee");
    for (const u of ["cee", "dee"]) expect((await call("POST", `/api/messages/${id}`, u, { content: "hi" })).status).toBe(403);
    expect((await call("GET", "/api/profiles/dee", "cee")).status).toBe(404);
    expect((await call("GET", "/api/profiles/dee/answers", "cee")).body).toEqual([]);
    expect((await call("POST", "/api/interviews", "cee", { targetId: "dee" })).status).toBe(404);
    expect((await storage.searchUsers("dee", "cee")).length).toBe(0);
    expect((await storage.searchUsers("%", "ana")).length).toBe(0);
  });
});

describe("your own profile", () => {
  it("can't switch on what the server decides", async () => {
    await call("PUT", "/api/profiles/eve", "eve", {
      bio: "hello", isVerified: true, moderationStatus: "active", subscriptionTier: "ember", seeLikesUntil: "2099-01-01",
      age: 16, coverPhotoUrl: "https://evil.example/x.jpg", boostsRemaining: 99, locationLat: "1",
    });
    const [p] = await db.select().from(profiles).where(eq(profiles.userId, "eve"));
    expect(p).toMatchObject({ bio: "hello", isVerified: false, subscriptionTier: "free", seeLikesUntil: null, coverPhotoUrl: null, boostsRemaining: 0, age: null, locationLat: null });
  });
  it("is given to others without a surname, onboarding answers or the twin's notes", async () => {
    await db.update(profiles).set({ personalityProfile: { "0": "a private answer" }, twinPersona: "private" }).where(eq(profiles.userId, "eve"));
    const { body } = await call("GET", "/api/profiles/eve", "ana");
    expect(JSON.stringify(body)).not.toMatch(/private|lastName/);
  });
  it("writes only to its own twin", async () => {
    await call("PUT", "/api/twin/structured-profile", "eve", { userId: "ana", id: 1, interests: ["chess"], humorStyle: "dry" });
    const rows = await db.select().from(twinProfilesStructured);
    expect(rows.map((r) => [r.userId, r.interests])).toEqual([["eve", ["chess"]]]);
    await call("PUT", "/api/twin/structured-profile", "eve", { userId: "ana", interests: ["go"] });
    expect(await storage.getTwinProfileStructured("ana")).toBeUndefined();
  });
});

describe("photos", () => {
  it("drops where a photo was taken, and refuses a file that isn't one", async () => {
    const src = await picture();
    expect((await sharp(src).metadata()).exif).toBeTruthy();
    const up = await upload("ana", src);
    expect(up.status).toBe(200);
    const { getObjectBuffer } = await import("../../server/storage/objectStorage");
    const kept = await getObjectBuffer(up.body.filename);
    expect((await sharp(kept!).metadata()).exif).toBeFalsy();
    expect((await upload("ana", Buffer.from("<script>alert(1)</script>"))).status).toBe(415);
  });
  it("can only be added by the member who uploaded it", async () => {
    const up = await upload("ana", await picture());
    expect(ownUpload(up.body.url, "ana")).toBe(up.body.url);
    expect(ownUpload(`https://www.destira.date/m/${up.body.filename}?e=1&s=x`, "ana")).toBe(up.body.url);
    for (const photoUrl of [up.body.url, "https://evil.example/a.jpg", "/uploads/../secret"]) {
      expect((await call("POST", "/api/photos", "eve", { photoUrl })).status).toBe(400);
    }
    expect((await call("POST", "/api/photos", "ana", { photoUrl: up.body.url, variants: up.body.variants })).status).toBe(201);
  });
});

describe("payments", () => {
  const paid = (fields: Record<string, string>, key: string) => ({
    ...fields, hash: createHash("sha512").update(Object.values(fields).join("") + key).digest("hex").toUpperCase(),
  });
  it("without a gateway key, no message counts as paid", () => {
    vi.stubEnv("PAYNOW_INTEGRATION_ID", "");
    vi.stubEnv("PAYNOW_INTEGRATION_KEY", "");
    expect(new PaynowProvider().handleWebhook(paid({ reference: "1", amount: "5.00", status: "Paid" }, ""))).toBeNull();
    vi.unstubAllEnvs();
  });
  it("a paid message for too little, or from the wrong gateway, switches nothing on", async () => {
    vi.stubEnv("PAYNOW_INTEGRATION_ID", "7");
    vi.stubEnv("PAYNOW_INTEGRATION_KEY", "k");
    const { paynowWebhookProvider, nardopayWebhookProvider } = await import("../../server/payments");
    const make = async (key: string) => (await db.insert(payments).values({
      userId: "ben", tier: "flame", period: "monthly", amount: 500, currency: "usd", status: "pending", provider: "paynow_ecocash", idempotencyKey: key,
    }).returning())[0].id;
    const status = async (id: number) => (await db.select().from(payments).where(eq(payments.id, id)))[0].status;
    const short = await make("k1"), wrong = await make("k2"), good = await make("k3");
    await confirmFromWebhook(paynowWebhookProvider(), String(short), 1);
    await confirmFromWebhook(nardopayWebhookProvider(), String(wrong), 500);
    expect([await status(short), await status(wrong)]).toEqual(["failed", "pending"]);
    await confirmFromWebhook(paynowWebhookProvider(), String(good), 500);
    expect(await status(good)).toBe("paid");
    vi.unstubAllEnvs();
  });
  it("the pretend gateway is never used on the live site", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PAYMENTS_MOCK", "1");
    vi.stubEnv("PAYNOW_INTEGRATION_ID", "");
    expect(() => providerFor("ecocash")).toThrow(/not configured/);
    vi.unstubAllEnvs();
  });
});

describe("accounts", () => {
  it("an account made with someone else's email stops working for its maker once the real owner signs in", async () => {
    const u = await authStorage.createUser({ email: "owner@test.local", passwordHash: "attacker", firstName: "X", lastName: "" } as any);
    const after = await claimByInbox(u);
    expect(after.passwordHash).toBeNull();
    expect(await emailIsProven(after)).toBe(true);
    // A password they set afterwards is theirs, and stays.
    const own = await authStorage.updateUser(u.id, { passwordHash: "theirs" });
    expect((await claimByInbox(own)).passwordHash).toBe("theirs");
  });
});

describe("the database's public address", () => {
  it("is closed on every table, for the two public roles too, and the app still reads and writes", async () => {
    await db.execute(sql`CREATE ROLE anon`);
    await db.execute(sql`GRANT SELECT ON profiles TO anon`);
    expect((await lockTables()).locked).toBeGreaterThan(50);
    expect((await lockTables()).locked).toBe(0);
    const open = await db.execute(sql`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public' AND NOT rowsecurity`);
    expect((open.rows[0] as any).n).toBe(0);
    const can = await db.execute(sql`SELECT has_table_privilege('anon', 'profiles', 'SELECT') AS ok`);
    expect((can.rows[0] as any).ok).toBe(false);
    await storage.updateProfile("ana", { bio: "still works" });
    expect((await storage.getProfile("ana"))?.bio).toBe("still works");
    expect((await db.select().from(profiles).where(and(eq(profiles.userId, "ana")))).length).toBe(1);
  });
});
