// A member's language (Part N, shared/i18n): chosen on the welcome page,
// sign-up, Essentials or Settings, kept here so it follows them to a new
// phone and so pushes go out in it. English when they never chose.
import type { Express, Request } from "express";
import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import { memberLanguages } from "@shared/schema";
import { asLang, translate, type Lang, type TKey, type TVars } from "@shared/i18n";

export async function ensureMemberLanguageTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS member_languages (
      user_id varchar PRIMARY KEY,
      lang text NOT NULL,
      updated_at timestamp NOT NULL DEFAULT now()
    )`);
}

export async function langOf(userId: string): Promise<Lang> {
  try {
    const [row] = await db.select({ lang: memberLanguages.lang }).from(memberLanguages).where(eq(memberLanguages.userId, userId));
    return asLang(row?.lang);
  } catch {
    return "en";
  }
}

/** This member's words for a push or bell row. */
export async function tFor(userId: string, key: TKey, vars?: TVars): Promise<string> {
  return translate(await langOf(userId), key, vars);
}

export async function setLang(userId: string, lang: Lang): Promise<void> {
  await db
    .insert(memberLanguages)
    .values({ userId, lang })
    .onConflictDoUpdate({ target: memberLanguages.userId, set: { lang, updatedAt: new Date() } });
}

export function registerMemberLanguageRoutes(app: Express, getUserId: (req: Request) => string | null | undefined) {
  app.get("/api/me/language", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const [row] = await db.select().from(memberLanguages).where(eq(memberLanguages.userId, userId)).catch(() => []);
    // null: never chose, so the device's own choice stands.
    res.json({ lang: row ? asLang(row.lang) : null });
  });

  app.put("/api/me/language", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const raw = req.body?.lang;
    if (raw !== "en" && raw !== "sn" && raw !== "nd") return res.status(400).json({ message: "Unknown language" });
    try {
      await setLang(userId, raw);
      res.json({ lang: raw });
    } catch (e) {
      console.error("[language]", e);
      res.status(500).json({ message: "Couldn't save your language" });
    }
  });
}
