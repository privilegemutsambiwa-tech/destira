// Consent records (shared/legal.ts for why).
//
//   GET  /api/legal/consent   what they've agreed to, and whether it's current
//   POST /api/legal/consent   agree to the terms and the use of sensitive details
//   POST /api/legal/ads       allow or stop telling Meta about sign-ups and payments
import type { Express, Request } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { adMatchKeys, memberConsents } from "@shared/schema";
import { LEGAL_VERSION, type ConsentKind, type LegalConsentState } from "@shared/legal";

/** Production tables are made at startup (deploys don't run drizzle push). */
export async function ensureConsentTable(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS member_consents (
    id serial PRIMARY KEY,
    user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind text NOT NULL,
    version text NOT NULL,
    granted boolean NOT NULL,
    created_at timestamp NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS member_consents_user_idx ON member_consents (user_id, kind, id)`);
}

async function latest(userId: string, kind: ConsentKind) {
  const [row] = await db.select().from(memberConsents)
    .where(and(eq(memberConsents.userId, userId), eq(memberConsents.kind, kind)))
    .orderBy(desc(memberConsents.id)).limit(1);
  return row;
}

export async function consentState(userId: string): Promise<LegalConsentState> {
  const [terms, sensitive, ads] = await Promise.all([latest(userId, "terms"), latest(userId, "sensitive"), latest(userId, "ads")]);
  const current = (r: typeof terms) => !!r?.granted && r.version === LEGAL_VERSION;
  return { version: LEGAL_VERSION, upToDate: current(terms) && current(sensitive), ads: !!ads?.granted };
}

export async function agreeToLegal(userId: string): Promise<void> {
  if ((await consentState(userId)).upToDate) return;
  await db.insert(memberConsents).values([
    { userId, kind: "terms", version: LEGAL_VERSION, granted: true },
    { userId, kind: "sensitive", version: LEGAL_VERSION, granted: true },
  ]);
}

export async function setAdsConsent(userId: string, granted: boolean): Promise<void> {
  await db.insert(memberConsents).values({ userId, kind: "ads", version: LEGAL_VERSION, granted });
  // Stopping also forgets what would have matched them to an ad.
  if (!granted) await db.delete(adMatchKeys).where(eq(adMatchKeys.userId, userId));
}

/** Nobody's sign-up or payment is reported to Meta unless they said yes. */
export async function allowsAds(userId: string): Promise<boolean> {
  return !!(await latest(userId, "ads"))?.granted;
}

export function registerLegalConsentRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.get("/api/legal/consent", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      res.json(await consentState(userId));
    } catch (e) {
      console.error("[legal] couldn't read consent:", e);
      res.status(500).json({ message: "Couldn't load this. Try again." });
    }
  });

  app.post("/api/legal/consent", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const { version, terms, sensitive } = req.body ?? {};
    // Both boxes, ticked by them, for the text they were actually shown.
    if (terms !== true || sensitive !== true) return res.status(400).json({ message: "Tick both boxes to carry on." });
    if (version !== LEGAL_VERSION) return res.status(409).json({ message: "Our terms have just changed. Refresh to read the latest." });
    try {
      await agreeToLegal(userId);
      res.json(await consentState(userId));
    } catch (e) {
      console.error("[legal] couldn't save consent:", e);
      res.status(500).json({ message: "Couldn't save that. Try again." });
    }
  });

  app.post("/api/legal/ads", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    if (typeof req.body?.allowed !== "boolean") return res.status(400).json({ message: "Say yes or no." });
    try {
      await setAdsConsent(userId, req.body.allowed);
      res.json(await consentState(userId));
    } catch (e) {
      console.error("[legal] couldn't save the ads choice:", e);
      res.status(500).json({ message: "Couldn't save that. Try again." });
    }
  });
}
