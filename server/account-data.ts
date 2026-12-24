// A member's right to a copy of their data, and to have it deleted (Cyber and
// Data Protection Act [Chapter 12:07], section 14; what we promise is on
// /privacy and /delete-account, client/src/pages/Legal.tsx: keep them in step).
//
// Tables are listed by name and the column that holds the member, so both
// lists read as an inventory. tests/db/account-data.test.ts fails when a new
// table with a member in it is on neither list: decide there and then whether
// it's deleted, kept, or anonymous.
import { sql, type SQL } from "drizzle-orm";
import { db } from "./db";
import { keyFromUploadUrl } from "./storage/objectStorage";

type Exec = { execute: (q: SQL) => Promise<any> };
const rowsOf = async <T = any>(q: Exec, s: SQL): Promise<T[]> => {
  const r = await q.execute(s);
  return (r.rows ?? r) as T[];
};
const id = (name: string) => sql.identifier(name);

/** Rows that are simply the member's own: gone when they delete their account.
 *  In order: a table comes before the tables it points at. */
export const DELETE_ROWS: readonly (readonly [table: string, ...columns: string[]])[] = [
  // The twin and what it knows
  ["twin_memory", "user_id"], ["twin_memory_facts", "user_id"], ["twin_memory_summary", "user_id"],
  ["twin_profiles_structured", "user_id"], ["twin_notifications", "user_id"], ["twin_alert_log", "user_id"],
  ["user_answers", "user_id"], ["question_schedule", "user_id"], ["interviews", "requester_id", "target_id"],
  // Messages, rooms and games
  ["starred_messages", "user_id"], ["message_reactions", "user_id"], ["dm_reactions", "user_id"],
  ["room_pins", "pinned_by"], ["poll_votes", "user_id"], ["room_game_scores", "user_id"], ["daily_quiz_plays", "user_id"],
  ["group_game_messages", "user_id"], ["group_game_participants", "user_id"], ["group_game_responses", "user_id"],
  ["game_night_rsvps", "user_id"], ["room_hangout_clicks", "from_id", "to_id"], ["room_hangout_rsvps", "user_id"],
  ["group_join_requests", "user_id"], ["group_moderation_logs", "user_id"], ["chat_requests", "requester_id", "target_id"],
  // Dating
  ["date_checkins", "user_id"], ["date_safety_checks", "user_id"], ["video_calls", "caller_id", "callee_id"],
  ["blocked_users", "blocker_id", "blocked_id"], ["daily_like_counts", "user_id"], ["daily_picks", "user_id"],
  ["discover_passes", "user_id", "target_id"], ["discover_rewinds", "user_id", "target_id"],
  ["discover_boost_views", "viewer_id"], ["discover_shown_daily", "user_id"], ["member_match_stats", "user_id"],
  ["crown_intros", "from_user_id", "to_user_id"], ["crown_spotlights", "viewer_id", "crown_id"],
  ["matchmaker_intros", "crown_user_id", "candidate_id"], ["matchmaker_chats", "crown_user_id"],
  ["crown_dinner_seats", "user_id"], ["crown_members", "user_id"],
  // Friends
  ["friend_post_reactions", "user_id"], ["friend_post_comments", "author_id"], ["friend_poll_votes", "user_id"],
  ["friend_posts", "author_id"], ["friend_answers", "user_id"], ["friend_pages", "user_id"], ["friend_free", "user_id"],
  ["friend_waves", "from_id", "to_id"], ["friend_hi", "user_id", "friend_id"], ["chat_prefs", "user_id"], ["friend_passes", "user_id", "target_id"], ["board_plan_requests", "user_id"],
  ["circle_plan_ins", "user_id"], ["circle_invites", "from_id", "to_id"], ["table_picks", "from_id", "to_id"],
  ["table_signups", "user_id"], ["vouches", "from_id", "to_id"], ["wingman_suggestions", "from_id", "to_id", "candidate_id"],
  // Events
  ["event_clicks", "from_id", "to_id"], ["event_contact_views", "viewer_user_id"], ["event_lead_applications", "user_id"],
  ["event_preferences", "user_id"], ["event_resource_pledges", "user_id"], ["event_roll_photos", "user_id"],
  ["event_updates", "author_id"], ["host_follows", "follower_id", "host_id"], ["place_invisibility", "user_id"],
  ["proximity_alerts", "recipient_id"],
  // Stories
  ["story_likes", "user_id"], ["story_comments", "user_id"], ["story_views", "user_id"],
  // The account, their phones, and how they found us
  ["entitlements", "user_id"], ["audit_logs", "user_id"], ["support_tickets", "user_id"], ["feedback", "user_id"],
  ["push_subscriptions", "user_id"], ["device_tokens", "user_id"], ["push_log", "user_id"], ["surface_seen", "user_id"],
  ["referrals", "referrer_user_id", "invited_user_id"], ["referral_codes", "user_id"], ["profile_view_grants", "user_id"],
  ["signup_sources", "user_id"], ["ad_match_keys", "user_id"], ["share_events", "user_id"], ["user_activity_daily", "user_id"],
  ["reminder_dismissals", "user_id"], ["first_day_rewards", "user_id"], ["billing_notices", "user_id"],
  ["member_email_proofs", "user_id"], ["member_email_log", "user_id"], ["member_languages", "user_id"], ["experiment_arms", "user_id"],
  ["password_reset_tokens", "user_id"], ["account_devices", "user_id"], ["member_sign_ins", "user_id"],
  ["verification_requests", "user_id"], ["photo_hashes", "user_id"], ["risk_flags", "user_id"], ["user_photos", "user_id"],
];

/** Handled one by one in deleteAccountData, because other rows hang off them. */
export const DELETE_WITH_CARE = [
  "matches", "direct_messages", "date_plans", "group_messages", "group_members", "polls", "group_games", "stories", "discover_boosts",
  "subscriptions", "profiles", "users", "board_plans", "circle_plans", "events", "event_attendees", "event_ratings",
  "game_nights", "room_hangouts", "llm_call_log", "places",
] as const;

/** Kept after deletion, and why. /delete-account says the same in plain words.
 *  By then the member's account row holds no name, email or photo. */
export const KEEP_ROWS: Readonly<Record<string, string>> = {
  payments: "Tax law: records of money for six years. Holds a masked phone number.",
  event_tickets: "Money: tickets, refunds and host payouts.",
  event_deposits: "Money: deposits and refunds.",
  member_credits: "Money: Destira credit given and spent.",
  date_vouchers: "Money: dates paid for at a venue.",
  reports: "Safety: a report must outlive the account it's about.",
  room_reports: "Safety: as above, for rooms.",
  moderation_actions: "Safety: warnings, holds and bans.",
  member_consents: "Proof of what was agreed to, and when.",
  admin_users: "The team's own accounts.",
  admin_invites: "The team's own accounts.",
  admin_recovery_codes: "The team's own accounts.",
  admin_audit_log: "What the team did in the console.",
  groups: "Rooms belong to everyone in them.",
  group_invite_links: "A room's link, not a person's.",
  circles: "Circles belong to everyone in them.",
  room_games: "Finished games other people played.",
  crown_dinners: "Made by the team.",
  official_story_items: "Made by the team.",
  email_alert_config: "The team's settings.",
  app_settings: "The team's settings.",
  error_groups: "The team's error log.",
};

/** Deletes everything about the member in one go: all of it or, if anything
 *  fails, none of it. Returns the files to remove from storage afterwards. */
export async function deleteAccountData(userId: string): Promise<{ fileKeys: string[]; cancelledEventIds: number[] }> {
  return db.transaction(async (tx) => {
    const q = tx as unknown as Exec;
    const run = (s: SQL) => rowsOf(q, s);
    const [me] = await run(sql`select email, profile_image_url from users where id = ${userId} for update`);
    if (!me) return { fileKeys: [], cancelledEventIds: [] };
    const fileKeys = await memberFiles(userId, q);

    // Chats: both sides of every conversation they were in. A date paid for at
    // a venue is a money record, so its plan and match stay, emptied.
    const myMatches = sql`(select id from matches where user1_id = ${userId} or user2_id = ${userId})`;
    const paidPlans = sql`(select plan_id from date_vouchers)`;
    await run(sql`delete from dm_reactions where message_id in (select id from direct_messages where match_id in ${myMatches})`);
    await run(sql`delete from direct_messages where match_id in ${myMatches}`);
    await run(sql`delete from chat_games where match_id in ${myMatches}`);
    await run(sql`delete from video_calls where match_id in ${myMatches}`);
    await run(sql`delete from date_checkins where plan_id in (select id from date_plans where match_id in ${myMatches})`);
    await run(sql`delete from date_safety_checks where plan_id in (select id from date_plans where match_id in ${myMatches})`);
    await run(sql`delete from crown_intros where match_id in ${myMatches}`);
    await run(sql`delete from date_plans where match_id in ${myMatches} and id not in ${paidPlans}`);

    // What they wrote in rooms, in every room, not only those they're still in.
    // A reported message keeps an empty row, so the report still stands.
    const myRoomMessages = sql`(select id from group_messages where user_id = ${userId})`;
    const myPolls = sql`(select id from polls where created_by = ${userId})`;
    await run(sql`delete from poll_votes where poll_id in ${myPolls}`);
    await run(sql`delete from poll_options where poll_id in ${myPolls}`);
    await run(sql`delete from polls where created_by = ${userId}`);
    await run(sql`update polls set message_id = null where message_id in ${myRoomMessages}`);
    await run(sql`update group_games set message_id = null where message_id in ${myRoomMessages}`);
    for (const t of ["message_reactions", "starred_messages", "room_pins"]) {
      await run(sql`delete from ${id(t)} where message_id in ${myRoomMessages}`);
    }
    await run(sql`update group_messages set content = '', original_content = null, nickname = null, media_url = null, media_key = null, deleted_for_everyone = true
      where user_id = ${userId} and id in (select message_id from room_reports)`);
    await run(sql`delete from group_messages where user_id = ${userId} and id not in (select message_id from room_reports)`);
    await run(sql`delete from group_members where user_id = ${userId}`);

    const myStories = sql`(select id from stories where user_id = ${userId})`;
    for (const t of ["story_media", "story_likes", "story_comments", "story_views"]) {
      await run(sql`delete from ${id(t)} where story_id in ${myStories}`);
    }
    await run(sql`delete from stories where user_id = ${userId}`);
    await run(sql`delete from discover_boost_views where boost_id in (select id from discover_boosts where user_id = ${userId})`);
    await run(sql`delete from discover_boosts where user_id = ${userId}`);

    // Things they were hosting: what's still to come is called off (ticket
    // buyers get their refund from the usual sweep), and their contact details
    // come off what's past. A payout still owed to them keeps its number.
    const cancelled = await run(sql`update events set status = 'cancelled', cancel_reason = 'The host left Destira.', cancelled_at = now()
      where host_user_id = ${userId} and status = 'published' and starts_at > now() returning id`);
    await run(sql`update events set contact_phone = null, contact_whatsapp = null, host_video_url = null, host_video_poster_url = null,
      payout_number = case when host_paid_out_at is null then payout_number end where host_user_id = ${userId}`);
    await run(sql`update events set lead_user_id = null where lead_user_id = ${userId}`);
    await run(sql`update events set co_host_ids = co_host_ids - ${userId}::text where co_host_ids @> to_jsonb(${userId}::text)`);
    await run(sql`delete from event_attendees where user_id = ${userId} and event_id in (select id from events where starts_at > now())`);
    await run(sql`update event_ratings set note = null where user_id = ${userId}`);
    await run(sql`update game_nights set status = 'cancelled' where host_id = ${userId} and starts_at > now()`);
    await run(sql`update room_hangouts set status = 'cancelled' where host_id = ${userId} and starts_at > now()`);
    await run(sql`update room_hangouts set note = null where host_id = ${userId}`);
    await run(sql`update board_plans set cancelled_at = now() where host_id = ${userId} and cancelled_at is null and starts_at > now()`);
    await run(sql`update board_plans set place_text = null where host_id = ${userId}`);
    await run(sql`update circle_plans set cancelled_at = now() where author_id = ${userId} and cancelled_at is null and starts_at > now()`);
    await run(sql`update circle_plans set place = null where author_id = ${userId}`);
    await run(sql`update proximity_alerts set subject_id = null where subject_id = ${userId}`);
    await run(sql`update places set created_by_user_id = null where created_by_user_id = ${userId}`);
    await run(sql`update llm_call_log set user_id = null where user_id = ${userId}`);

    for (const [table, ...columns] of DELETE_ROWS) {
      await run(sql`delete from ${id(table)} where ${sql.join(columns.map((c) => sql`${id(c)} = ${userId}`), sql` or `)}`);
    }
    await run(sql`delete from matches where id in ${myMatches} and id not in (select match_id from date_plans)`);
    // The payment stays; the plan it bought doesn't.
    await run(sql`update payments set subscription_id = null where subscription_id in (select id from subscriptions where user_id = ${userId})`);
    await run(sql`delete from subscriptions where user_id = ${userId}`);
    await run(sql`delete from profiles where user_id = ${userId}`);

    if (me.email) {
      const email = String(me.email).toLowerCase();
      await run(sql`delete from email_log where lower(recipient) = ${email}`);
      await run(sql`delete from email_sign_in_tokens where lower(email) = ${email}`);
      await run(sql`delete from invite_requests where lower(email) = ${email}`);
    }

    // Signed out everywhere: other phones and browsers hold sessions of their own.
    const [{ t }] = await run(sql`select to_regclass('express_sessions')::text as t`);
    if (t) await run(sql`delete from express_sessions where strpos(sess::text, ${userId}) > 0`);

    // The account row stays as an anonymous number, because the records above
    // still point at it. It can never sign in again, and the email is free.
    await run(sql`update users set email = null, password_hash = null, first_name = null, last_name = null, profile_image_url = null, updated_at = now() where id = ${userId}`);
    return { fileKeys, cancelledEventIds: cancelled.map((e: any) => Number(e.id)) };
  });
}

/** Every file in storage that is theirs: photos and their smaller sizes,
 *  voice notes, chat pictures, stories, and a selfie still waiting. */
export async function memberFiles(userId: string, q: Exec = db as unknown as Exec): Promise<string[]> {
  const keys = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v !== "string" || !v) return;
    if (v.startsWith("/uploads/")) keys.add(keyFromUploadUrl(v)!);
    else if (!/^(https?:|data:|\/)/.test(v) && /\.[a-z0-9]{2,5}$/i.test(v)) keys.add(v);
  };
  /** Follows whatever shape the column has: a link, a key, or JSON holding them. */
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
    else add(v);
  };
  const from = async (s: SQL) => { for (const r of await rowsOf(q, s)) walk(r); };
  await from(sql`select photo_url, variants from user_photos where user_id = ${userId}`);
  await from(sql`select cover_photo_url, cartoon_photo_url from profiles where user_id = ${userId}`);
  await from(sql`select profile_image_url from users where id = ${userId}`);
  await from(sql`select media_key from direct_messages where match_id in (select id from matches where user1_id = ${userId} or user2_id = ${userId})`);
  await from(sql`select media_key, media_url from group_messages where user_id = ${userId}`);
  await from(sql`select m.url from story_media m join stories s on s.id = m.story_id where s.user_id = ${userId} and s.official_item_id is null`);
  await from(sql`select photos, voice from friend_posts where author_id = ${userId}`);
  await from(sql`select cover from friend_pages where user_id = ${userId}`);
  await from(sql`select host_video_url, host_video_poster_url from events where host_user_id = ${userId}`);
  await from(sql`select selfie_key from verification_requests where user_id = ${userId}`);
  await from(sql`select url from event_roll_photos where user_id = ${userId}`);
  // Uploads are saved in several widths under one name (abc-480.webp, abc-960.webp...).
  for (const k of [...keys]) {
    const m = /^(.*)-(480|960|1600)\.webp$/.exec(k);
    if (m) for (const w of [480, 960, 1600]) keys.add(`${m[1]}-${w}.webp`);
  }
  return [...keys];
}

// ── A copy of their data ───────────────────────────────────────────────

/** Never in a download: secrets, and notes about safety checks that would help
 *  someone get round them. The privacy policy says how to ask about those. */
const NOT_EXPORTED = new Set([
  "password_reset_tokens", "device_tokens", "push_subscriptions", "risk_flags", "account_devices", "photo_hashes",
  // About the member, but someone else's words or choice.
  "blocked_users", "matchmaker_intros", "wingman_suggestions", "event_clicks", "room_hangout_clicks", "table_picks",
  "discover_passes", "friend_passes", "story_views", "discover_boost_views", "crown_spotlights", "host_follows", "twin_alert_log",
]);
const HIDDEN_COLUMNS = new Set(["selfie_key", "poll_url", "idempotency_key", "reviewed_by", "refunded_by", "token", "till_pin_hash"]);

export async function exportAccountData(userId: string): Promise<Record<string, unknown>> {
  const q = db as unknown as Exec;
  const tidy = (rows: any[]) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !HIDDEN_COLUMNS.has(k))));
  const take = async (table: string, ...columns: string[]) =>
    tidy(await rowsOf(q, sql`select * from ${id(table)} where ${sql.join(columns.map((c) => sql`${id(c)} = ${userId}`), sql` or `)}`));
  const out: Record<string, unknown> = {};
  out.account = await rowsOf(q, sql`select id, email, first_name, last_name, profile_image_url, created_at from users where id = ${userId}`);
  const own: [string, ...string[]][] = [
    ["profiles", "user_id"], ["member_consents", "user_id"], ["matches", "user1_id", "user2_id"],
    // Only what they wrote: the other person's messages are theirs.
    ["direct_messages", "sender_id"], ["group_messages", "user_id"], ["group_members", "user_id"],
    ["stories", "user_id"], ["events", "host_user_id"], ["event_attendees", "user_id"], ["event_ratings", "user_id"],
    ["board_plans", "host_id"], ["circle_plans", "author_id"],
    ["subscriptions", "user_id"], ["payments", "user_id"], ["event_tickets", "user_id"], ["event_deposits", "user_id"],
    ["member_credits", "user_id"], ["date_vouchers", "crown_user_id"], ["reports", "reporter_id"],
    ...DELETE_ROWS.filter(([t]) => !NOT_EXPORTED.has(t)).map((r) => [...r] as [string, ...string[]]),
  ];
  for (const [table, ...columns] of own) {
    const rows = await take(table, ...columns);
    if (rows.length) out[table] = rows;
  }
  // Five questions for two: their own answers, not the friend's.
  const games = await rowsOf(q, sql`select id, match_id, questions, answers -> ${userId}::text as answers, created_at from chat_games
    where match_id in (select id from matches where user1_id = ${userId} or user2_id = ${userId}) and answers -> ${userId}::text is not null`);
  if (games.length) out.chat_games = games;
  return out;
}
