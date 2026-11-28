// A member's language (Part N, server/member-language.ts): English until
// they choose, kept on the account, and the pushes that matter most go out
// in it: a match, a like, the digest.
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../../server/db";
import { pushLog, twinNotifications } from "@shared/schema";
import { langOf, setLang, tFor } from "../../server/member-language";
import { notifyMatch } from "../../server/routes/shared";
import { addMember } from "./fixtures";

const until = async <T>(f: () => Promise<T | undefined>, ms = 3000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
};

describe("a member's language", () => {
  it("is English until they choose, then what they chose", async () => {
    await addMember("lang-a");
    expect(await langOf("lang-a")).toBe("en");
    await setLang("lang-a", "sn");
    expect(await langOf("lang-a")).toBe("sn");
    await setLang("lang-a", "nd");
    expect(await langOf("lang-a")).toBe("nd");
    expect(await tFor("lang-a", "push.liked.title")).toBe("Kukhona umuntu okuthandileyo");
    expect(await tFor("nobody", "push.liked.title")).toBe("Someone liked you");
  });

  it("sends a match to each person in their own language", async () => {
    await addMember("Tendai");
    await addMember("Rudo");
    await setLang("Tendai", "sn");
    await notifyMatch({ id: 9001, user1Id: "Tendai", user2Id: "Rudo" });
    const bell = async (u: string) => (await db.select().from(twinNotifications).where(eq(twinNotifications.userId, u)))[0];
    expect((await bell("Tendai")).title).toBe("Mawirirana!");
    expect((await bell("Tendai")).body).toBe("Iwe naRudo mawirirana.");
    expect((await bell("Rudo")).title).toBe("It's a match!");
    expect((await bell("Rudo")).body).toBe("You and Tendai matched.");
    // The push itself goes out after; it lands in the push log.
    const pushed = await until(async () => (await db.select().from(pushLog).where(eq(pushLog.userId, "Tendai")))[0]);
    expect(pushed.title).toBe("Mawirirana!");
  });
});
