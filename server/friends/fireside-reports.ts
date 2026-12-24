// A report from Fireside. It cites one message, or the evening as a whole;
// either way only the reported person's words are shown, and only when both
// people were in that group.
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "../db";
import { firesideLines, firesideSeats, firesides } from "@shared/schema";

type Report = { subjectId: string; reporterId: string };

/** The evening a report is about, if the two of them really shared it. */
async function citedFire(type: string, id: number, r: Report): Promise<number | null> {
  if (!Number.isInteger(id)) return null;
  const fireId = type === "fireside" ? id
    : (await db.select({ id: firesideLines.fireId }).from(firesideLines).where(and(eq(firesideLines.id, id), eq(firesideLines.userId, r.subjectId))))[0]?.id;
  if (!fireId) return null;
  const both = await db.select({ id: firesideSeats.userId }).from(firesideSeats)
    .where(and(isNotNull(firesideSeats.fireId), eq(firesideSeats.fireId, fireId), inArray(firesideSeats.userId, [r.subjectId, r.reporterId])));
  return both.length === 2 ? fireId : null;
}
const cited = (type: string, id: number, fireId: number, r: Report) =>
  and(eq(firesideLines.fireId, fireId), eq(firesideLines.userId, r.subjectId), type === "fireside_line" ? eq(firesideLines.id, id) : undefined);

/** Its words are kept for the safety team instead of being deleted. */
export async function keepForReport(type: string, id: number, r: Report): Promise<void> {
  const fireId = await citedFire(type, id, r);
  if (fireId) await db.update(firesides).set({ reported: true }).where(eq(firesides.id, fireId));
}

export async function firesideWords(type: string, id: number, r: Report): Promise<string | null> {
  const fireId = await citedFire(type, id, r);
  if (!fireId) return null;
  const rows = await db.select({ body: firesideLines.body }).from(firesideLines).where(cited(type, id, fireId, r)).orderBy(asc(firesideLines.id));
  return rows.map((l) => l.body).join("\n") || null;
}

export async function removeFiresideWords(type: string, id: number, r: Report): Promise<boolean> {
  const fireId = await citedFire(type, id, r);
  return !!fireId && (await db.delete(firesideLines).where(cited(type, id, fireId, r)).returning({ id: firesideLines.id })).length > 0;
}
