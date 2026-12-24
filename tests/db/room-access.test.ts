// Who can see inside a room (server/room-access.ts), through the real routes:
// nothing without signing in, and people, photos and invite links only for
// the people in it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import type { AddressInfo } from "net";
import type { Server } from "http";
import { storage } from "../../server/storage";
import { registerGroupsRoutes } from "../../server/routes/groups";
import { registerChatRequestsRoutes } from "../../server/routes/chat-requests";
import { registerInboxRoutes } from "../../server/routes/inbox";
import { addMember } from "./fixtures";

let server: Server;
let base = "";
let closed: number, open: number, circle: number, secretMsg: number;

const get = async (path: string, user?: string) => {
  const res = await fetch(base + path, { headers: user ? { "x-test-user": user } : {}, redirect: "manual" });
  const text = await res.text();
  return { status: res.status, body: text.startsWith("{") || text.startsWith("[") || text === "null" ? JSON.parse(text) : text };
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
  registerGroupsRoutes(app);
  registerChatRequestsRoutes(app);
  registerInboxRoutes(app);
  server = await new Promise<Server>((r) => { const s = app.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  await addMember("ra-in", { gender: "woman" });
  await addMember("ra-out");
  const make = async (name: string, type: string, privacyMode: string) => {
    const g = await storage.createGroupFull({ name, description: "", type, ownerId: "ra-in", privacyMode });
    await storage.joinGroup(g.id, "ra-in", "Tari");
    return g.id;
  };
  closed = await make("Closed", "custom", "invite-only");
  open = await make("Open", "custom", "open");
  circle = await make("Our circle", "circle", "invite-only");
  secretMsg = (await storage.sendGroupMessage(closed, "ra-in", "Tari", "a photo", { contentType: "image", mediaUrl: "/uploads/x.jpg" })).id;
  await storage.createInviteLink(closed, "ra-in", "tok123", new Date(Date.now() + 86_400_000));
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("signed out", () => {
  it("answers nothing about rooms", async () => {
    for (const p of ["", `/${open}`, `/${open}/members`, `/${open}/media`, `/${open}/invite-links`, `/${open}/starred`]) {
      expect((await get(`/api/groups${p}`)).status, p).toBe(401);
    }
  });
  it("doesn't draw a closed room's share card without its hash", async () => {
    expect((await get(`/api/groups/${closed}/share-card/guess.jpg`)).status).toBe(302);
  });
});

describe("signed in, not in the room", () => {
  it("sees the room and how many are in it, never who, their photos or the way in", async () => {
    for (const id of [open, closed]) {
      const r = await get(`/api/groups/${id}`, "ra-out");
      expect(r.body).toMatchObject({ memberCount: 1, members: [], isMember: false });
      expect((await get(`/api/groups/${id}/members`, "ra-out")).body).toEqual([]);
      expect((await get(`/api/groups/${id}/media`, "ra-out")).body).toEqual([]);
      expect((await get(`/api/groups/${id}/invite-links`, "ra-out")).body).toBeNull();
    }
  });
  it("isn't told a circle exists", async () => {
    expect((await get(`/api/groups/${circle}`, "ra-out")).status).toBe(404);
    const list = (await get("/api/groups", "ra-out")).body;
    expect(list.map((g: any) => g.id)).not.toContain(circle);
    expect(list.map((g: any) => g.id)).toContain(open);
  });
  it("can't read a message by starring it", async () => {
    const r = await fetch(`${base}/api/messages/${secretMsg}/star`, {
      method: "POST", headers: { "x-test-user": "ra-out", "content-type": "application/json" }, body: JSON.stringify({ groupId: open }),
    });
    expect(r.status).toBe(403);
    // A star left from before this rule shows nothing either.
    await storage.starMessage(secretMsg, "ra-out", closed);
    expect((await get(`/api/groups/${closed}/starred`, "ra-out")).body).toEqual([]);
  });
});

describe("in the room", () => {
  it("still sees everyone, the photos, the link and their stars", async () => {
    const r = await get(`/api/groups/${closed}`, "ra-in");
    expect(r.body.members).toHaveLength(1);
    expect(r.body.members[0]).toMatchObject({ userId: "ra-in", gender: "woman" });
    expect((await get(`/api/groups/${closed}/members`, "ra-in")).body).toHaveLength(1);
    expect((await get(`/api/groups/${closed}/media`, "ra-in")).body).toHaveLength(1);
    expect((await get(`/api/groups/${closed}/invite-links`, "ra-in")).body).toMatchObject({ token: "tok123" });
    expect((await get(`/api/groups/${circle}`, "ra-in")).status).toBe(200);
    await storage.starMessage(secretMsg, "ra-in", closed);
    expect((await get(`/api/groups/${closed}/starred`, "ra-in")).body).toHaveLength(1);
  });
});
