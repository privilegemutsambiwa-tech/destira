// Deleting an account and downloading its data (server/account-data.ts), and
// the record of what a member agreed to (server/legal-consent.ts).
import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "../../server/db";
import { DELETE_ROWS, DELETE_WITH_CARE, KEEP_ROWS, deleteAccountData, exportAccountData } from "../../server/account-data";
import { agreeToLegal, allowsAds, consentState, setAdsConsent } from "../../server/legal-consent";
import { rememberAdMatchKeys } from "../../server/meta-capi";
import { LEGAL_VERSION } from "@shared/legal";
import { addMember, DAY } from "./fixtures";

const rows = async (q: ReturnType<typeof sql>): Promise<any[]> => { const r: any = await db.execute(q); return r.rows ?? r; };
const count = async (table: string, where: ReturnType<typeof sql>) =>
  Number((await rows(sql`select count(*) n from ${sql.identifier(table)} where ${where}`))[0].n);

describe("deleting an account", () => {
  let files: string[] = [];
  let cancelled: number[] = [];
  let eventId = 0;

  beforeAll(async () => {
    await addMember("ann", { gender: "woman", coverPhotoUrl: "/uploads/cover.webp" }, { tier: "flame", endsInDays: 20 });
    await addMember("ben");
    await rows(sql`insert into matches (user1_id, user2_id, status) values ('ann', 'ben', 'matched')`);
    // The rows that used to stop a deletion halfway: a reaction on a chat
    // message, a date plan with a check-in, a reaction on a room message.
    await rows(sql`insert into direct_messages (match_id, sender_id, content, content_type, media_key) values (1, 'ann', 'hi', 'image', 'dm-1.webp'), (1, 'ben', 'hello', 'text', null)`);
    await rows(sql`insert into dm_reactions (message_id, user_id, emoji) values (1, 'ben', '❤️')`);
    await rows(sql`insert into date_plans (match_id, proposer_id, kind, place_name, times, status) values (1, 'ann', 'coffee', 'Cafe', '[]', 'confirmed')`);
    await rows(sql`insert into date_checkins (plan_id, user_id, answer) values (1, 'ben', 'good')`);
    await rows(sql`insert into groups (name, type, owner_id) values ('Hikers', 'custom', 'ben')`);
    await rows(sql`insert into group_members (group_id, user_id, nickname) values (1, 'ann', 'Annie'), (1, 'ben', 'B')`);
    await rows(sql`insert into group_messages (group_id, user_id, nickname, content, content_type, media_key) values
      (1, 'ann', 'Annie', 'voice', 'voice', 'room-1.webm'), (1, 'ann', 'Annie', 'rude', 'text', null), (1, 'ben', 'B', 'hey', 'text', null)`);
    await rows(sql`insert into message_reactions (message_id, user_id, reaction) values (1, 'ben', '👍')`);
    await rows(sql`insert into room_reports (group_id, message_id, reporter_id, subject_id, reason) values (1, 2, 'ben', 'ann', 'rude')`);
    await rows(sql`insert into reports (reporter_id, subject_id, category) values ('ben', 'ann', 'harassment')`);
    await rows(sql`insert into user_photos (user_id, photo_url, order_index, variants) values ('ann', '/uploads/p.jpg', 0, '{"w800": "/uploads/p-800.webp"}')`);
    await rows(sql`insert into verification_requests (user_id, selfie_key) values ('ann', 'vselfie-1.jpg')`);
    await rows(sql`insert into account_devices (user_id, device_id) values ('ann', 'phone')`);
    await rows(sql`insert into vouches (from_id, to_id, body, met_label, status) values ('ben', 'ann', 'Kind', 'friends', 'shown')`);
    await rows(sql`insert into payments (user_id, subscription_id, amount, status, phone_number_masked) values ('ann', 1, 500, 'paid', '07•• ••• 1234')`);
    const [e] = await rows(sql`insert into events (host_user_id, title, starts_at, seat_model, status, contact_phone, payout_number, visibility)
      values ('ann', 'Braai', ${new Date(Date.now() + 5 * DAY).toISOString()}, 'capped', 'published', '0771234567', '0771234567', 'public') returning id`);
    eventId = Number(e.id);
    await rows(sql`insert into event_roll_photos (event_id, user_id, url) values (${eventId}, 'ann', '/uploads/roll-1600.webp')`);
    await rows(sql`insert into express_sessions (sid, sess, expire) values ('s1', '{"passport":{"user":{"claims":{"sub":"ann"}}}}', now() + interval '1 day'), ('s2', '{"passport":{"user":{"claims":{"sub":"ben"}}}}', now() + interval '1 day')`);
    await rows(sql`insert into member_email_proofs (user_id, email) values ('ann', 'ann@example.test')`);
    await rows(sql`insert into chat_prefs (user_id, chat_key, muted) values ('ann', 'm:1', true)`);
    await rows(sql`insert into friend_hi (user_id, friend_id, shown_at) values ('ben', 'ann', now())`);
    await rows(sql`insert into chat_games (match_id, questions, answers) values (1, '[]', '{"ann": [1, 0], "ben": [0, 1]}')`);
    await agreeToLegal("ann");
    const before = await exportAccountData("ann");
    expect(before.member_email_proofs).toHaveLength(1);
    expect((before.chat_games as any[])[0].answers).toEqual([1, 0]);
    ({ fileKeys: files, cancelledEventIds: cancelled } = await deleteAccountData("ann"));
  }, 180_000);

  it("leaves nothing of theirs in any table on the delete list", async () => {
    for (const [table, ...columns] of DELETE_ROWS) {
      for (const c of columns) expect(await count(table, sql`${sql.identifier(c)} = 'ann'`), `${table}.${c}`).toBe(0);
    }
    for (const t of ["matches", "date_plans", "direct_messages", "chat_games"]) expect(await count(t, sql`true`), t).toBe(0);
    expect(await count("profiles", sql`user_id = 'ann'`)).toBe(0);
  });

  it("empties the account row and signs them out, and only them", async () => {
    const [u] = await rows(sql`select * from users where id = 'ann'`);
    expect([u.email, u.password_hash, u.first_name, u.last_name, u.profile_image_url]).toEqual([null, null, null, null, null]);
    expect((await rows(sql`select sid from express_sessions`)).map((r) => r.sid)).toEqual(["s2"]);
    expect(await count("profiles", sql`user_id = 'ben'`)).toBe(1);
    expect(await count("group_messages", sql`user_id = 'ben'`)).toBe(1);
  });

  it("keeps the payment and the reports, without what identified them", async () => {
    expect(await count("payments", sql`user_id = 'ann' and subscription_id is null`)).toBe(1);
    expect(await count("reports", sql`subject_id = 'ann'`)).toBe(1);
    const left = await rows(sql`select content, nickname from group_messages where user_id = 'ann'`);
    expect(left).toEqual([{ content: "", nickname: null }]);
  });

  it("calls off what they were hosting", async () => {
    expect(cancelled).toEqual([eventId]);
    const [e] = await rows(sql`select status, contact_phone from events where id = ${eventId}`);
    expect(e).toEqual({ status: "cancelled", contact_phone: null });
  });

  it("lists every file of theirs to remove", () => {
    for (const k of ["p.jpg", "p-800.webp", "cover.webp", "dm-1.webp", "room-1.webm", "vselfie-1.jpg", "roll-480.webp", "roll-960.webp", "roll-1600.webp"]) expect(files, k).toContain(k);
  });
});

it("every table that holds a member is deleted, kept for a reason, or dealt with", async () => {
  const known = new Set<string>([...DELETE_ROWS.map(([t]) => t), ...DELETE_WITH_CARE, ...Object.keys(KEEP_ROWS)]);
  const tables = await rows(sql`select distinct table_name t from information_schema.columns
    where table_schema = 'public' and column_name ~ '^(user|user1|requester|target|blocker|sender|owner|host|host_user|author|from|to|from_user|to_user|crown_user|candidate|viewer|viewer_user|follower|reporter|subject|recipient|caller|proposer|created_by|started_by|creator|member|invited_user|referrer_user|target_user|admin_user)(_id)?$'`);
  const missing = tables.map((r) => r.t).filter((t) => !known.has(t) && t !== "email_log");
  expect(missing, "add these to server/account-data.ts").toEqual([]);
});

describe("a copy of their data", () => {
  it("has their own words, not the other person's, and no secrets", async () => {
    await addMember("cat", { displayName: "Cat" });
    await addMember("dan");
    const [m] = await rows(sql`insert into matches (user1_id, user2_id, status) values ('cat', 'dan', 'matched') returning id`);
    await rows(sql`insert into direct_messages (match_id, sender_id, content, content_type) values (${m.id}, 'cat', 'mine', 'text'), (${m.id}, 'dan', 'not mine', 'text')`);
    await rows(sql`insert into device_tokens (user_id, token, platform) values ('cat', 'secret-token', 'android')`);
    await rows(sql`insert into blocked_users (blocker_id, blocked_id) values ('dan', 'cat')`);
    await rows(sql`update users set password_hash = 'secret-hash' where id = 'cat'`);
    const out = await exportAccountData("cat");
    const text = JSON.stringify(out);
    expect(text).toContain("mine");
    expect(text).toContain("cat@test.local");
    for (const no of ["not mine", "secret-token", "secret-hash"]) expect(text).not.toContain(no);
    expect(out).not.toHaveProperty("blocked_users");
  });
});

describe("consent", () => {
  it("is asked until both are agreed to, for this version", async () => {
    await addMember("eve");
    expect(await consentState("eve")).toEqual({ version: LEGAL_VERSION, upToDate: false, ads: false });
    await agreeToLegal("eve");
    await agreeToLegal("eve");
    expect((await consentState("eve")).upToDate).toBe(true);
    expect(await count("member_consents", sql`user_id = 'eve'`)).toBe(2);
    await rows(sql`update member_consents set version = 'older' where user_id = 'eve'`);
    expect((await consentState("eve")).upToDate).toBe(false);
  });

  it("nothing is kept for Meta unless they said yes, and no takes it away", async () => {
    await addMember("fay");
    const req = (cookie: string) => ({ headers: { cookie }, socket: {}, get: () => "browser" }) as any;
    await rememberAdMatchKeys("fay", req("_fbp=x; destira_ads=no"));
    await rememberAdMatchKeys("fay", req("_fbp=x"));
    expect(await allowsAds("fay")).toBe(false);
    expect(await count("ad_match_keys", sql`user_id = 'fay'`)).toBe(0);
    await rememberAdMatchKeys("fay", req("_fbp=x; destira_ads=yes"));
    expect(await allowsAds("fay")).toBe(true);
    expect(await count("ad_match_keys", sql`user_id = 'fay'`)).toBe(1);
    await setAdsConsent("fay", false);
    expect(await allowsAds("fay")).toBe(false);
    expect(await count("ad_match_keys", sql`user_id = 'fay'`)).toBe(0);
  });
});
