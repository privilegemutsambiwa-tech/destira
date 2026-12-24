// Console: Fireside (server/friends/fireside.ts). Open it to members, choose
// who can try it before then, and see how each evening went.
//   GET   /api/admin/fireside
//   PATCH /api/admin/fireside   { open?, testers?: emails }
import type { Express } from "express";
import { inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { users } from "@shared/schema";
import { harareDay } from "@shared/friend-questions";
import { firesideNights, firesideSettings, setFiresideSettings } from "../friends/fireside";
import { adminRoute } from "./auth";
import { auditAdmin } from "./audit";

const TESTERS_MAX = 50;

async function overview() {
  const [s, log] = await Promise.all([firesideSettings(), firesideNights()]);
  const testers = s.testers.length ? await db.select({ email: users.email }).from(users).where(inArray(users.id, s.testers)) : [];
  return { open: s.open, testers: testers.flatMap((t) => t.email ?? []), today: harareDay(), ...log };
}

export function registerAdminFiresideRoutes(app: Express) {
  adminRoute(app, "get", "/api/admin/fireside", "support", async (_req, res) => {
    try {
      res.json(await overview());
    } catch (e) {
      console.error("[admin fireside] load failed:", e);
      res.status(500).json({ message: "Couldn't load" });
    }
  });

  adminRoute(app, "patch", "/api/admin/fireside", "admin", async (req, res) => {
    const by = (req as any).admin.userId;
    const patch: { open?: boolean; testers?: string[] } = {};
    if (typeof req.body?.open === "boolean") patch.open = req.body.open;
    try {
      if (Array.isArray(req.body?.testers)) {
        const emails = Array.from(new Set((req.body.testers as unknown[]).map((e) => String(e).trim().toLowerCase()).filter(Boolean)));
        if (emails.length > TESTERS_MAX) return res.status(400).json({ message: `${TESTERS_MAX} people at most.` });
        const found = emails.length ? await db.select({ id: users.id, email: users.email }).from(users).where(inArray(sql`lower(${users.email})`, emails)) : [];
        const missing = emails.filter((e) => !found.some((f) => f.email?.toLowerCase() === e));
        if (missing.length) return res.status(400).json({ message: `No account with ${missing.join(", ")}.` });
        patch.testers = found.map((f) => f.id);
      }
      await setFiresideSettings(patch, by);
      await auditAdmin(req, by, "fireside.settings", { details: { open: patch.open, testers: patch.testers?.length } });
      res.json(await overview());
    } catch (e) {
      console.error("[admin fireside] save failed:", e);
      res.status(500).json({ message: "Couldn't save" });
    }
  });
}
