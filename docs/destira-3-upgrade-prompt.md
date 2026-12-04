# Destira 3.0: the upgrade prompt

> Hand this whole file to the engineer (or Claude) doing the work. Execute it
> one **Part** at a time, in the order of the delivery plan (section 5). Each
> Part ships on its own, is verified locally, and is committed only when the
> owner says so.
>
> Written 21 November 2026 from a read of the code as it stands on main
> (commit 7934ae7). The earlier `docs/destira-upgrade-prompt.md` ("Destira
> 2.0") was a design and UX pass and most of it has shipped. This one is about
> **what the product does**: trust, matching, conversation, money, events,
> reliability, and turning ad clicks into members who stay.

---

## 0. Your role and the mission

You are the lead engineer and product designer on Destira, a dating and social
app for Zimbabwe (Harare first). It runs as a website (destira.date) and an
Android app (Capacitor). Members meet people, date, join groups ("the Lounge")
and go to events. An AI "twin", built from each member's answers, talks to
other members' twins and explains why two people might click.

**The mission:** make Destira the app a Zimbabwean single person trusts,
enjoys and pays for. That takes four things:

1. **Trust.** Real people, verified for real, kept safe from scammers.
2. **Matches that turn into dates.** Better matching, better conversations,
   an easy path from a chat to meeting in person.
3. **A reason to come back every day,** without nagging or fake activity.
4. **Money that works in Zimbabwe.** EcoCash and Paynow, no card
   subscriptions, prices people can afford, renewals that don't get forgotten.

---

## 1. House rules (non-negotiable; these override anything below)

- **Honesty.** Never show a fake count, invented activity, a made-up
  compatibility number or a fake "online now". Demo or example content is
  labelled "example". Never use real members' photos in marketing. Every
  "reason you'd click" is a fact both people actually put on their profiles,
  or something the app actually saw them do.
- **Privacy.** No location or personal data in URLs. Evidence in moderation
  is scoped and audit-logged (see `server/admin/reports.ts`). Never expose
  exact location; places, not coordinates.
- **Gates live in one place.** `shared/entitlements.ts` (LIMITS, FEATURES,
  LIMIT_KEY, gateCopy), enforced in `server/gate.ts`, prompted on the client
  through `usePaywall().guard()`. A new paid feature adds a row there. Never
  scatter tier checks.
- **Git.** Never `git add`, commit or push unless the owner asks in that turn.
  Another session pushes to this repo, so `git fetch` first. The video-date
  work currently uncommitted in the working tree stays out of unrelated
  commits (partial staging, see section 6). Never commit keystores, APKs,
  AABs, `uploads/`, `reports/` or `research_notes/`.
- **Secrets.** API keys (Firebase, Resend, LiveKit, Paynow, DeepSeek/Hive,
  any new provider) go into Render env vars, entered by the owner. Code reads
  them from `process.env` and degrades gracefully when one is missing.
- **Production.** Database commands on production are run by the owner. No
  test accounts or passwords on production. New tables ship with a
  `scripts/migrate-*.ts` script the owner runs.
- **Copy.** Plain, warm, short. Use they/them when the person is unknown.
  One name per thing (section 6.2 of the 2.0 prompt still applies).
- **Data is expensive in Zimbabwe.** Every feature respects data saver
  (`client/src/lib/data-saver.ts`) and sends the smallest image that works.

---

## 2. Ground truth: what Destira is today

Read this before touching anything. It's the inventory the audit is based on.

### 2.1 Member journey

| Stage | What exists | Where |
|---|---|---|
| Landing | Love-first hero, `?v=` headline variants (default, love, twin, events, serious), "What you'll find", Made in Harare, events, safety, AI sections, FAQ | `client/src/pages/Landing.tsx` |
| Sign up | Email then password (one field per screen), or Google; name, date of birth, city | `Signup.tsx`, `google-signin.ts` |
| Essentials | 5 taps: gender, seeking, intent, age range, area | `Essentials.tsx` |
| Twin setup | Disclosure choices, 10 "soul-mapping" questions, meet your twin | `TwinDisclosure.tsx`, `Onboarding.tsx`, `MeetYourTwin.tsx`, `server/onboarding.ts` |
| First day | 5 starter actions; finishing earns 7 more days of Flame | `first-day-card.tsx`, `server/first-day.ts` |
| Trial | New accounts start on a Flame trial | `trial-banner.tsx` |

### 2.2 Core features

- **Discover**: one card at a time, like or pass (no skipping), daily order
  fixed per member per day, likers dealt back in first, free = 30 likes and
  50 passes a day. "Why you might click" reasons from real shared facts.
  Resonance panel uses Big Five estimates from answers (`server/personality.ts`).
  **Note:** `server/resonance.ts` admits there is no pairwise compatibility;
  the "resonance" is the average of one person's own traits.
- **Tonight's three**: 3 picks released at 19:00 Harare daily
  (`server/daily-picks.ts`).
- **Likes** (`/matches`): who liked you (count only on free; names on Spark+),
  sent likes, like back.
- **Twin interviews**: your twin talks to their twin; you read the transcript
  (free: 2 lines; Flame+: all). Disclosure rules filter what a twin may say
  (`server/disclosure.ts`).
- **Twin chat**: talk to your own twin; it sends you event and proximity
  alerts (`server/services/twin-*-alerts.ts`).
- **Chats**: direct messages with replies, stars, seen state, link previews,
  an offline outbox and AI reply suggestions (`DirectChat.tsx`). No photos,
  voice notes or reactions in DMs yet. Video dates are built (LiveKit) but
  not shipped.
- **Stories**: photo and text stories with likes, comments, viewers. Daily
  official Destira status (`server/official-stories.ts`).
- **Lounge**: group rooms with replies, reactions, polls, pins, stars,
  search, media, invite links, join requests, roles and group games
  (`server/group-games.ts`, Game Night). Free can join 3 rooms; Flame+ can
  create rooms.
- **Events**: feed ranked by fit (`server/events-fit.ts`), RSVP, balanced
  seating (women/men quotas), event chat, photos, resources, share cards,
  public event pages, member hosting (Flame+), official events with
  volunteer leads and an autopilot that keeps the calendar full.
- **Proximity**: "someone worth knowing is at the same place" alerts, place
  based, with quiet hours, pause and invisibility.
- **Referrals**: a qualified referral gives both people a free week.
- **Plans**: Free, Spark $4.99, Flame $9.99, Ember $19.99 a month. Paid via
  Paynow (EcoCash, OneMoney, cards) or NardoPay. One-off periods, **no
  auto-renew**. A stuck-payment sweep re-asks Paynow for 48 hours.
- **Notifications**: categorised push (web and native, with deep links).
  Member emails through Resend: welcome, finish profile, likes waiting,
  weekly digest, win back, announcements (08:00 to 20:00 Harare, 90 a day).
- **Safety**: block, report (moderation queue with scoped evidence,
  suspend/ban, remove photo or message), app lock, twin disclosure.
- **Admin console** (`client/src/admin`): overview, metrics, growth,
  reports, pending events, official events and status, feedback, member
  email, alert config, team with TOTP and step-up.
- **App**: offline cache (TanStack Query persisted to IndexedDB), lounge
  warm-up, in-app update prompt, Android APK download from the site.

### 2.3 Platform

React + wouter + TanStack Query v5 + Tailwind; Express + Drizzle; Supabase
Postgres and storage in production, PGlite locally; Render hosting; Capacitor
Android; LLM through Hive (DeepSeek) in `server/ai.ts`; Resend email;
Firebase push; LiveKit video; Meta pixel on the landing page.

---

## 3. The audit: what's holding Destira back

Ranked by how much each one costs in members, trust or money.

1. **Verification is fake.** `POST /api/profile/verify` sets "pending" and
   flips to "verified" after 60 seconds with no check at all
   (`server/routes.ts`, around line 5418). The verified badge currently means
   nothing, and on a dating app that's a safety and legal risk. Fix first.
2. **No defence against romance scams.** Nothing looks for the classic
   patterns: asking for money or airtime, moving to WhatsApp in the first
   messages, overseas "soldier/engineer" stories, stolen photos. Photos are
   not checked when uploaded.
3. **Ad clicks don't become members, and Meta can't learn.** The pixel fires
   PageView, Lead, CompleteRegistration and a download event only, from the
   browser only. No server-side Conversions API (so iOS and ad-blocked
   visits are lost) and no `Purchase`/`Subscribe` event, so Meta can't
   optimise for paying members. There's no funnel view from ad click to
   first match to first payment.
4. **Profiles are thin for how Zimbabweans choose a partner.** No faith or
   church, children (has, wants), languages, education, work, height,
   drinking or smoking, marriage timeline, or diaspora status. Members can't
   filter on what matters to them, so likes are wasted and chats die.
5. **Matching isn't really matching.** No pairwise compatibility; Discover
   order is mostly eligibility plus freshness. No dealbreakers. No signal
   for "this person actually replies".
6. **Chats stall and don't become dates.** No photos, voice notes or
   reactions in DMs; no nudge when a chat goes quiet; nothing that helps two
   people pick a place and a time. Video dates are built but parked.
7. **Money leaks.** Plans don't renew and nobody is reminded before they
   lapse (no "plan ending" push or email). No cheaper entry point (weekly
   plans are the norm locally). `boostsRemaining` and
   `superMatchesRemaining` exist on profiles but nothing uses them. Events
   can't sell tickets.
8. **Engagement emails stop at the basics.** No email or push for a new
   match, an unread message, a plan ending, an event tomorrow or a trial
   ending.
9. **Reliability is unguarded.** No unit or end-to-end test suite (only a
   few `scripts/assert-*.ts`), no error monitoring beyond the in-house
   client-error log, very large page files (`Settings.tsx` 2,222 lines,
   `Landing.tsx` 1,682, `Discover.tsx` 1,465, `GroupInfo.tsx` 1,229,
   `routes.ts` thousands of lines).
10. **The console can't look up a member.** Admins act only through
    reports; there's no member search, account view, payment history,
    refund note, manual verification review or scam queue.

---

## 4. The upgrade, part by part

Each Part has: **Why**, **Build**, **Where**, and **Done when** (the checks
that must pass before it's offered for commit).

### Part A. Real verification (trust first)

**Why.** The badge is the single strongest trust signal on a dating app, and
today it's a 60-second timer.

**Build.**
1. Delete the auto-approve timer. Existing "verified" members keep the badge
   only if an admin re-confirms; otherwise they're set back to unverified and
   asked, kindly, to verify for real (one push, one in-app card).
2. **Selfie with a pose.** The member is shown a random pose ("hold up two
   fingers", "touch your left ear"), takes a live selfie in the app (camera
   only, no gallery), and it's stored privately (never shown on the profile).
3. **Review.** v1: a console queue (`/console/verification`) where an admin
   sees the selfie next to the profile photos and the requested pose, and
   approves or rejects with a reason. v2 (optional, needs the owner's OK on
   cost): an automated face-match provider pre-scores each request and only
   doubtful ones go to a human.
4. Badge shows on cards, profiles, chats and Lounge member lists, with a tap
   explaining what it means ("Destira checked this person's selfie matches
   their photos").
5. **Verified-only** option in Discover and for who can message you
   (a privacy setting, free for everyone: safety is never paywalled).
6. Re-verify when the main photo changes substantially.

**Where.** `server/routes.ts` (verify route, move into a new
`server/verification.ts`), new `verification_requests` table and migration,
`client/src/pages/Settings.tsx` (or a new `/verify` page), new admin page,
`server/admin/index.ts`.

**Done when.** No code path sets `isVerified` except an admin approval (or a
provider result if v2 is turned on); a rejected selfie gets a clear reason
and can retry; the selfie is only readable by the owner and admins, and
every admin view is audit-logged.

### Part B. Scam and abuse defence

**Why.** Romance scams are the number one reason women leave dating apps in
the region, and one bad story on Facebook undoes months of ads.

**Build.**
1. **Photo checks on upload.** Reject nudity and obvious stock or celebrity
   images. v1: an LLM vision or moderation call through the existing AI
   client, with a safe fallback (queue for review, don't block) when the
   provider is down. Rejected photos explain why.
2. **Message risk scanner** for the first 20 messages of every new chat:
   requests for money, airtime, EcoCash, gift cards, crypto, "investment";
   phone numbers or WhatsApp links before both people have sent 5 messages;
   known scam scripts. Outcomes, in order of strength: a gentle safety tip
   shown to the receiver ("Never send money to someone you haven't met"),
   then auto-flag to a new console **Risk** queue, then hold the account for
   review on repeated hits. Never silently delete a message.
3. **Account signals:** many likes sent in minutes, the same photo on
   several accounts (perceptual hash), sign-ups from the same device after a
   ban. Feed the Risk queue, not auto-bans.
4. **Ban that sticks.** Banned members can't sign up again with the same
   email, Google account or device id (native) for 90 days.
5. **Report flow polish:** report from any card, chat, story, room or event
   in two taps; the reporter is told when action is taken ("We've taken
   action on your report"), without details.
6. **Date safety kit** (free): "Share my date" sends a trusted contact (by
   SMS or WhatsApp share sheet, typed by the member) who, where and when;
   an optional check-in push 1 hour into the date ("All good?") with a
   one-tap "I'm fine" or "Get help" that shows emergency numbers for
   Zimbabwe and notifies the trusted contact.

**Where.** New `server/safety/` (scanner, photo check, risk signals), hooks
in the message send paths in `server/routes.ts` and `server/storage.ts`,
`PhotoManager.tsx`, new admin Risk page, `DirectChat.tsx` (safety tip
banner, Share my date in the chat menu).

**Done when.** A test chat asking for "EcoCash" shows the receiver a tip and
lands in the Risk queue; a nude test image is refused at upload; a banned
test account can't re-register with the same email; every scanner decision
is logged with the rule that fired.

### Part C. Richer profiles that fit Zimbabwe

**Why.** People here choose on faith, family plans and seriousness. If the
app can't show or filter on those, likes are wasted.

**Build.**
1. New optional profile fields, each with "prefer not to say":
   - faith (Christian: denomination list incl. Apostolic, Pentecostal,
     Catholic, Methodist, SDA, Anglican; Muslim; traditional; spiritual;
     none) and how important it is
   - children: has (none, yes, live with me) and wants (yes, no, open, not sure)
   - marriage: "looking to marry within" (1 year, 2 to 3 years, someday,
     not looking to marry)
   - languages (English, Shona, Ndebele, others)
   - education, work (free text job title), height
   - drinking, smoking
   - where I'm based: in Zimbabwe (suburb) or diaspora (country), and "moving
     back" for diaspora members
2. Collect them **lightly**: 3 of them in Essentials (faith, children, marriage
   timeline as one-tap chips), the rest offered one at a time later through
   the existing "one note at a time" prompts. Never a long form.
3. Show them as compact chips on the card and profile, in a fixed order.
4. Feed them into "Why you might click" (same faith, both want children,
   both speak Shona) and into the twin's facts, respecting disclosure.
5. **Profile strength** meter rebuilt on real things that get replies
   (3+ photos, verified, a prompt answer, faith/children/marriage filled).

**Where.** `shared/schema.ts` (profiles columns or one `details` jsonb with a
typed schema in `shared/`), migration script, `Essentials.tsx`,
`Profile.tsx`, `ProfileView.tsx`, Discover card, `server/click-reasons.ts`,
`server/onboarding.ts` (twin facts).

**Done when.** A new member can sign up without touching any new field; a
member who fills them sees them on their own preview; "Why you might click"
uses them only when both people filled the same thing.

### Part D. Matching that actually matches

**Why.** Today Discover ranks by eligibility and freshness, and "resonance"
is one person's own trait average. Better order means more mutual likes per
session, which is the number that keeps people.

**Build.**
1. **Filters** (Discover settings): age, distance or suburb, faith,
   children, marriage timeline, verified only, has photos. Basic filters
   (age, distance, verified) free; the rest Spark+ as "advanced filters" (new
   `advanced_filters` feature in entitlements).
2. **Dealbreakers:** any filter can be marked "must". Must = hard filter;
   otherwise it's a preference that only affects order.
3. **A real pairwise score** (server only, never shown as a number): mutual
   preference fit, shared details from Part C, distance, age fit, answer
   overlap on the onboarding questions, plus **reply likelihood** (how often
   this person answers first messages, recent activity). Replace
   `server/resonance.ts` and the client `getResonance()` so there's one
   honest model. The resonance panel then shows only true statements.
4. **Fairness:** nobody is shown to everyone at once and nobody is buried.
   Cap how often the same very popular profile is dealt per day; give new
   members a fair first week.
5. **Rewind** last pass (Spark+, 1 a day on Spark, unlimited Flame+).
6. **Super like** ("They'll see you first"): uses the existing
   `superMatchesRemaining` column; Flame gets a few a week, Ember more, and
   it's sold singly (Part G). Shown honestly to the receiver.
7. **Boost** (30 minutes at the front of nearby decks): uses
   `boostsRemaining`; Ember gets one a week, others buy (Part G). Only real
   placement, labelled for the member who bought it.
8. **Diaspora mode:** a member abroad can choose to see and be seen in
   Harare (and vice versa: "open to diaspora").

**Where.** `server/routes.ts` discover route, `server/storage.ts`
(`getDiscoverableProfiles`), new `server/matching.ts`, `Discover.tsx`,
`shared/entitlements.ts`, `server/daily-picks.ts` (use the same score).

**Done when.** The 4 local test accounts get different, explainable orders;
an assert script (like `scripts/assert-feed-sort.ts`) proves dealbreakers
are never violated and blocked or passed people never come back; free users
still can't skip (the no-jump rule from commit 7bed509 holds).

### Part E. Conversations that become dates

**Why.** A match that never meets is a member who leaves.

**Build.**
1. **DMs catch up with the Lounge:** reactions, photo messages (with a
   "view once" option), voice notes (max 60 s, compressed), typing
   indicator, unsend within 10 minutes, edit within 10 minutes.
2. **Openers that aren't "hi":** when a match opens an empty chat, show 3
   openers drawn from the other person's real profile (their prompt answer,
   an event they're going to, a shared detail). Reuses the existing suggest
   endpoint.
3. **Quiet-chat nudge:** if a chat with real back-and-forth goes quiet for
   48 hours, one gentle push to the person who owes a reply. Once per chat.
4. **"Let's meet" planner:** a button in the chat that proposes a date:
   pick a type (coffee, lunch, walk, an upcoming Destira event), the app
   suggests public places in their suburbs, both confirm a time, and it
   becomes a card in the chat with "Add to calendar" (.ics) and the Part B
   "Share my date" button.
5. **Ship video dates** (the parked LiveKit work): owner sets LiveKit env
   vars, then finish, test on two phones, commit, and publish an APK.
6. **After the date:** next day, a private "How did it go?" (great, okay,
   not for me, report). Feeds matching quality (Part D) and safety (Part B).
   Never shown to the other person.

**Where.** `DirectChat.tsx` (split into components first; see Part K),
messages schema (`contentType` already exists), `server/routes.ts` message
routes, storage for media (`server/storage/objectStorage.ts`), push.

**Done when.** Two local accounts can exchange a photo, a voice note and a
reaction offline-first through the outbox; a date proposal becomes a
confirmed card with a working .ics; the nudge fires once and never again for
that chat.

### Part F. The twin, sharper and cheaper

**Why.** The twin is the difference, but it should help people meet, not be
a second app.

**Build.**
1. **Twin weekly note** (push and in Twin chat, Sunday evening): what
   happened this week, one person worth a look and why (true reasons only),
   one tip to get more replies. Opt-out in settings.
2. **Dating coach in Twin chat:** "help me reply", "is this a scam?" (runs
   the Part B scanner on a pasted message), "plan a first date".
3. **Profile writer:** the existing about-me and prompt generators,
   surfaced at the moment a profile is weakest, never auto-published.
4. **Cost and speed:** cache interview transcripts per pair, cap tokens,
   stream everywhere, log latency and cost per feature in the existing LLM
   log, and keep a canned fallback for every AI surface when the provider is
   down.
5. **Twin honesty tests:** extend `scripts/assert-disclosure.ts` so closed
   categories (and the new Part C fields when private) never leak.

**Where.** `server/ai.ts`, `TwinChat.tsx`, `InterviewChat.tsx`,
`server/disclosure.ts`, admin `llm-log.ts`.

**Done when.** Every AI feature works with `DEEPSEEK_API_KEY` unset (canned
fallback); the weekly note never names a reason that isn't true; disclosure
asserts pass.

### Part G. Money that works in Zimbabwe

**Why.** No card subscriptions means every renewal is a fresh decision. Make
it easy, timely and cheap to say yes.

**Build.**
1. **Renewal reminders:** push and email 3 days and 1 day before a plan or
   trial ends, and on the day it ends, each with one tap to the right plan
   pre-selected on `/plans/pay`. New member email kinds `plan_ending`,
   `trial_ending`.
2. **Weekly plans** alongside monthly (owner sets prices; suggested: Spark
   $1.50/week, Flame $3/week), and a 3-month option at a discount.
3. **Consumables:** super likes, boosts, and "see who liked you" for 24
   hours, bought singly through Paynow. A new `purchases` path that credits
   `superMatchesRemaining` / `boostsRemaining` on confirmation, reusing the
   payment, webhook and stuck-payment machinery.
4. **Paid event tickets:** hosts (Flame+) can set a ticket price; members pay
   through Paynow to take a seat; seats are only held once paid; refunds if
   the host cancels (owner approves the payout model first: Destira fee and
   payout schedule).
5. **Receipts:** an email receipt for every payment, and a payment history
   in Settings.
6. **Paywall review:** every gate's copy says what you get, in one line,
   with the price per week as well as per month.
7. **Meta Purchase event** fired server-side on every confirmed payment
   (Part H).

**Where.** `shared/entitlements.ts` (plan cards, prices), `server/payments/`,
`PlansPay.tsx`, `Plans.tsx`, `server/member-email/`, `server/push.ts`,
`server/event-seats.ts`, events routes.

**Done when.** On local mock payments: a weekly plan activates for 7 days;
a single super like credits exactly once even if the webhook fires twice; a
paid seat is released if the payment fails or expires; reminder emails
preview correctly in the console.

### Part H. From ad click to paying member (growth and measurement)

**Why.** Ads are bringing visits; the job is to know exactly where people
drop and to let Meta find more people like those who pay.

**Build.**
1. **Meta Conversions API** (server side) for CompleteRegistration,
   StartTrial, Subscribe and Purchase (with value and currency), deduplicated
   with the browser pixel by event id. Token is an env var the owner sets.
   Respect a member's choice to opt out of ad measurement.
2. **Funnel in the console:** visit, sign-up started, account created,
   Essentials done, first like, first match, first message, first payment,
   by `?v=` variant and by source (`vf_src`). Daily and weekly.
3. **Shorter sign-up:** Google first on Android, email magic-link option,
   and ask date of birth and city in Essentials instead of sign-up if the
   funnel shows a drop there. Measure before and after.
4. **First session "aha" in 2 minutes:** right after Essentials, show 3 real
   people who fit (not the twin setup first); the twin questions come after
   the first like. A/B test against today's order using the funnel.
5. **Shareable growth:** event and group share cards already exist; add a
   "Destira story" share to WhatsApp Status (an image + link) for events and
   for "I just joined", with referral codes baked in.
6. **SEO pages:** public, indexable event pages and a city page ("Dating in
   Harare") that lists upcoming public events (no member data).

**Where.** `client/src/lib/pixel.ts`, new `server/meta-capi.ts`,
`server/growth.ts`, admin `AdminGrowth.tsx`, `Signup.tsx`, `Essentials.tsx`,
`App.tsx` routing order, `server/event-share.ts`.

**Done when.** Meta's Test Events tool shows server events deduplicated with
browser ones; the funnel shows numbers that match the database for local
test runs; no personal data goes to Meta unhashed.

### Part I. Coming back every day, without nagging

**Build.**
1. New push and email moments, each in its own preference category:
   new match, unread message (after 2 hours, once), event tomorrow and event
   in 2 hours, someone you liked is going to your event, plan ending (Part
   G), weekly twin note (Part F).
2. **One notification budget:** max pushes per member per day (e.g. 4,
   matches and messages exempt), quiet hours 21:00 to 08:00 local, and a
   digest instead of a burst.
3. **In-app activity page** (the bell): every notification, grouped by day,
   each opening the right screen (same URLs as push).
4. **Streak-free habits:** Tonight's three at 19:00 stays the daily ritual;
   add a small "new since you last looked" marker on Discover, Lounge and
   Events. No streaks, no guilt.

**Where.** `server/push.ts` (budget in `sendCategorizedPush`),
`server/member-email/`, `/notifications` routes, `layout-shell.tsx`.

**Done when.** A test member can't receive a 5th non-exempt push in a day;
quiet hours hold; every notification type has a switch in Settings and
honours it.

### Part J. Lounge and events, the social side

**Build (Lounge).**
1. Room discovery: categories (faith, fitness, food, music, business,
   diaspora, by suburb), "rooms your matches are in", trending this week by
   real message counts.
2. @mentions with notifications, and reply notifications.
3. Moderator tools: slow mode, mute a member for a time, remove a message
   with a reason, room rules shown on join.
4. Scheduled Game Nights: a host schedules a game for a time; members get a
   reminder; the room fills at the start.
5. Voice notes in rooms (same component as Part E).

**Build (Events).**
1. Calendar (.ics) and reminders (Part I).
2. **QR check-in** at the door for hosts (seat ticket already exists:
   `seat-ticket.tsx`), so "went" is real.
3. **After the event, "Who did you click with?":** each attendee privately
   picks people they'd like to see again; mutual picks become a match with a
   note "You both met at Saturday's Braai". This is the signature event
   feature.
4. Host profile and ratings (attendees rate the event, not people).
5. Venue partners: an admin can mark a place as a partner (discount for
   Destira members), shown on event and date-planner suggestions.

**Where.** `GroupChat.tsx`, `GroupInfo.tsx`, `Lounge.tsx`, `server/groups*`
in routes, `EventDetail.tsx`, `HostEvent.tsx`, `server/events.ts`,
`server/official-events.ts`.

**Done when.** A mutual "click" after a test event creates exactly one
match; check-in by QR marks attendance once; mentions notify only members
who haven't muted the room.

### Part K. Quality, speed and reliability

**Build.**
1. **Tests.** Add Vitest for pure logic (entitlements, gates, discover
   ordering, payments state machine, click reasons, scam scanner) and a
   Playwright smoke suite (sign up, Essentials, like, match, message, pay
   with the mock gateway, join a room, RSVP) that runs against the local
   PGlite server. Fold the existing `scripts/assert-*.ts` into it.
2. **Split the giant files** without behaviour changes, one per commit:
   `Settings.tsx` into sections, `Discover.tsx` (card, deck, resonance,
   filters), `GroupInfo.tsx`, `DirectChat.tsx`, `Landing.tsx` sections, and
   `server/routes.ts` into route modules by area.
3. **Error monitoring:** extend the in-house client-error log with server
   errors, a console page with grouping, and an alert email when a new error
   spikes (reuse the alert config).
4. **Rate limits** on login, sign-up, password reset, likes, messages,
   reports and AI endpoints.
5. **Performance budget:** first load of the landing page under 200 KB of
   JS on a phone; route-level code splitting checked; images through the
   width variants only; measure on a throttled 3G profile.
6. **Accessibility:** labels on all icon buttons, focus order, contrast,
   `aria-live` for toasts and new messages, text scaling to 200%.
7. **Backups:** a documented daily Supabase backup check and a restore drill
   (owner runs it).

**Done when.** `npm test` and the smoke suite pass locally; tsc is clean;
the landing page meets the JS budget; no route file is over ~800 lines.

### Part L. Console for running the business

**Build.**
1. **Member lookup:** search by name, email, phone or id; view profile,
   plan, payments, reports made and received, verification, risk flags,
   recent sign-ins (no message content unless through a report).
2. **Actions with reasons and audit:** grant plan days, credit a super
   like or boost, mark a refund as given (Paynow refunds are manual), reset
   verification, suspend, ban, unban.
3. **Queues:** verification (Part A), risk (Part B), reports (exists),
   events pending (exists).
4. **Revenue page:** daily revenue, active paid members by plan, renewals
   due this week, renewal rate, failed and stuck payments.

**Where.** `client/src/admin/`, `server/admin/`.

**Done when.** Every action writes an audit row; step-up is required for
ban, refund note and plan grants; the revenue numbers match the payments
table for a local test set.

### Part M. Interface polish, everywhere

1. One visual pass with the 2.0 design system: same card, chip, sheet,
   button and empty-state components on every page; remove one-off styles.
2. Empty states that point somewhere useful ("No likes yet: here are three
   people who fit", "No rooms yet: these are popular in Harare").
3. Loading skeletons that match the real layout; no layout jumps.
4. Light and dark both checked on every page.
5. Android: back button behaviour on every sheet, edge-to-edge safe areas,
   keyboard never covers inputs (the native keyboard fix ships in the next
   APK), haptics on like, match and send.
6. Play Store listing refresh with the love-first message; in-app review
   prompt after a member's first match (never after a bad moment).

### Part O. Destira Friends: a real way to make friends

**Why.** Dating is one reason to open the app; friendship is a reason to open
it every week. In Harare, new people (graduates, people who moved for work,
returning diaspora, recently single) have nowhere easy to meet friends. If
Destira is where you find your people, it's also where you'll find your
person. This should be a headline reason to join, on the landing page and
in ads.

**The idea in one line:** every week, Destira seats you at a table with five
people you'd get on with, and you meet in person.

**Build.**
1. **Friends mode** (free for everyone). In Essentials and Settings: "What
   are you here for? Love / Friends / Both". Friends is its own space, never
   romantic: separate deck, separate likes ("Wave"), separate chats tab
   section, any gender, clear "Here for friends" label. Someone in Love only
   is never shown in the Friends deck, and the reverse.
2. **The Sunday Table** (the signature). Members opt in by Thursday 18:00
   for the coming weekend. On Friday the app groups them into tables of six
   (3 women, 3 men where possible, or as the member chooses), by suburb, age
   band, interests, faith and language, using the Part D score. Each table
   gets a group chat, a time and a public partner place (lunch, braai,
   coffee, a walk at the Botanical Gardens), revealed in steps: Friday the
   vibe ("a table of 6, aged 26 to 33, who love music and church"), Saturday
   morning the place, at the table the names and faces. After, each person
   privately picks who they'd like to see again: mutual picks become friends
   (or a match, if both chose Love and picked each other for that).
   Free members can join one table a month; Spark+ every week. Pay at the
   venue for your own food (no money through the app in v1).
3. **Friend circles.** Small private groups (up to 8) that form from a table,
   an event or by invitation, with a chat, shared plans ("Saturday: Mukuvisi
   walk?"), polls and a shared photo album. Lighter than a Lounge room;
   circles are where friendships live.
4. **Plans board** ("Who's in?"): any member posts a casual plan for the
   next 7 days ("Gym at 6am in Avondale, anyone?", "Watching the match at
   Sam Levy's, 2 seats"), with a cap on seats. Others tap "I'm in". The host
   approves. Faster and smaller than an event, no hosting tier needed. Safety
   rules from Part B apply: public places only, report in two taps.
5. **Vouches.** Friends you've met through Destira can vouch for you
   ("Met at a Sunday Table, genuinely kind"). Up to 3 shown on your dating
   profile: the strongest trust signal a dating profile can carry, and only
   possible from people who actually met you (a shared table, event check-in
   or circle).
6. **Wingman.** In a circle, a friend can suggest someone from Discover to
   you ("I think you'd like her"); you see who suggested and why. Brings
   friends into the dating side and makes the two halves feed each other.
7. **Landing and ads:** add Friends to the hero offers and a "Make friends"
   card, and a `?v=friends` headline ("New in Harare? Find your people.").

**Where.** New `server/friends/` (tables, matcher, circles, plans board,
vouches), `shared/schema.ts` + migration, `Essentials.tsx`, `Discover.tsx`
(deck mode), new pages `/friends`, `/tables`, `/circles/:id`, `/plans-board`,
`layout-shell.tsx` (nav), `Landing.tsx`.

**Done when.** A Love-only member never appears in a Friends deck; a weekend
run with the 4 local accounts plus seeded examples forms tables that respect
suburb and age bands; mutual "see again" picks create exactly one friendship;
a vouch can only be written by someone with a real shared meeting.

### Part P. Destira Crown: the VIP membership ($100)

**Why.** Some members want the best and are happy to pay for it. A visible,
exclusive tier is revenue, and it raises how the whole app is seen. It must
feel like a private club, not a pay-to-spam pass.

**Name and look.** "Crown" (fits Zimbabwe's love of status and avoids
copying other brands' "Black" or "Gold" cards). A small crown mark and a
thin gold-to-ember gradient frame on the member's card, photo ring and name,
everywhere: Discover, Tonight's three, Likes, chats, Lounge, events, stories.
Tapping the crown explains: "Crown member. Verified by Destira, with a
personal introduction service."

**Price.** $100 a month, or $270 for 3 months. Check Paynow and EcoCash
transaction limits for $100; offer card and bank through Paynow if mobile
money caps are lower.

**Rules that protect everyone (non-negotiable).**
- **Crown requires full verification** (Part A selfie, plus a human check by
  the team). No unverified crown, ever. A fake rich profile is the worst scam
  on the app, so this is the point of the badge.
- **Crown never overrides anyone's choices:** filters, dealbreakers, blocks,
  "verified only", Love vs Friends, and age ranges all still apply. Being
  seen more is not the same as being forced on people.
- **No buying people.** No feature lets a Crown member pay another member,
  and the scam scanner (Part B) watches Crown chats for "allowance" or
  transactional language. Abuse loses the crown without refund (in the
  Terms).
- **Real scarcity only.** A hard cap on Crown seats per city (start: 100 in
  Harare). The "seats left" number is the real count from the database.

**What Crown gets (everything in Ember, plus):**
1. **The crown, everywhere** (above), and a profile intro line written with
   the team.
2. **Crown Spotlight:** shown near the top of the deck for people who fit
   them, at most once per viewer per day (fair, and never ahead of someone
   who already liked the viewer).
3. **Direct introductions:** send a short note with a like (3 a day). It
   lands as a request; the other person accepts or declines. No reply is
   owed and declining is silent.
4. **Personal matchmaker:** a monthly call or chat with a Destira team member,
   and up to 4 hand-picked introductions a month, each accepted by both
   people before names are shared. Run from a new console queue.
5. **Crown Table:** a private monthly dinner at a partner venue with other
   Crown members and invited guests, and a reserved seat at every official
   event and Sunday Table.
6. **Date on me:** when planning a date (Part E), a Crown member can attach a
   prepaid voucher at a partner venue (coffee, dinner), paid by them through
   Paynow. The guest sees "Your date has covered this". Venue partners give
   Crown members a member price.
7. **Private mode:** only people they've liked can see them; hide age or
   distance; read receipts; see who viewed their profile.
8. **Gift a plan:** gift a month of Spark to someone they matched with, or to
   a friend (a generous first impression, and growth for the app).
9. **Profile styling:** the team reviews their profile and photos; a member
   price on a session with a partner photographer.
10. **Concierge line:** priority support on WhatsApp, answered by a person,
    and first access to every new feature.

**Build.**
1. Add `crown` to `TIERS` in `shared/entitlements.ts` (rank above ember) with
   null limits, and new features: `direct_intro`, `crown_spotlight`,
   `private_mode`, `date_on_me`, `gift_plan`. Prices and plan cards there.
2. Crown sign-up flow: `/crown` page (what you get, seats left in Harare),
   apply, verification check, then pay. Applications land in a console
   queue; an admin approves, then the member can pay.
3. Crown UI kit: `crown-badge.tsx` and a frame wrapper used by every avatar
   and card component (one component, used everywhere).
4. Console: Crown members list, applications, matchmaker queue (intros
   proposed, accepted, declined), seat cap setting, revoke with reason.
5. Paynow plan for $100/$270 through the existing payment rails; Meta
   `Purchase` event with value.

**Where.** `shared/entitlements.ts`, `server/gate.ts`, `server/payments/`,
Discover ordering (`server/matching.ts` from Part D), all avatar and card
components, new `client/src/pages/Crown.tsx`, `client/src/admin/`.

**Done when.** Only an approved, verified member can pay for Crown; the
badge shows on every surface listed; Spotlight never breaks a viewer's
filters or blocks (assert script); the seat count is real; revoking Crown
removes the badge everywhere within one refresh.

### Part N. Language (later, if the numbers ask for it)

Prepare for Shona and Ndebele: move strings into a dictionary
(start with Landing, sign-up, Essentials and push copy), keep English as the
default, add a language switch. Do this only after Parts A to I ship.

---

## 5. Delivery plan (ship in this order)

Each phase is several small commits. Verify each on the local server
(`dev-local`, port 5001, test accounts `spark/free/flame/ember@local.test`)
before offering it for commit.

| Phase | Parts | Why this order |
|---|---|---|
| 1. Trust | A, B (photo checks, scanner, ban that sticks, report polish) | Fixes a real risk today; everything else builds on trust |
| 2. Measure | H1, H2 (CAPI, funnel), K4 (rate limits) | So every later change is measured against ad spend |
| 3. Money | G1, G2, G5, G6 (reminders, weekly plans, receipts, paywall copy), L4 | Fastest revenue lift, small changes |
| 3b. Crown | P (badge, plan, applications, Spotlight, direct intros, private mode) | Needs real verification (phase 1); matchmaker, Crown Table and Date on me follow in phase 6 |
| 4. Profiles and matching | C, D | Biggest lift to mutual likes |
| 4b. Friends | O1, O2, O7 (Friends mode, Sunday Table, landing) | The new reason to join; needs the Part D score |
| 5. Conversations | E (video dates ship here), I | Turns matches into dates |
| 6. Social | J, O3 to O6 (circles, plans board, vouches, wingman), P4 to P6, G3, G4 | Builds on payments, events and friends |
| 7. Twin | F | Sharper once matching and chat are better |
| 8. Hardening | K (tests, splits, monitoring), L (rest), M | Can run alongside from phase 2 |
| 9. Later | B6 date safety kit if not done, H3 to H6, N | Driven by the funnel |

---

## 6. How to work in this repo

- **Local dev:** start with the Browser pane's `preview_start` (`dev-local`).
  Server code changes need a restart; the first page load is slow. Wait for
  `/api/auth/user` to return 401 before testing.
- **Verify like a member:** Playwright scripts against localhost (the
  scratchpad has `playwright-core@1.47.2`), screenshots on a 390x844 phone
  and a 1440x900 desktop, and API checks with the 4 test accounts.
- **Partial staging** while the video work is uncommitted: build the file
  without the video hunks, `git hash-object -w --no-filters`, then
  `git update-index --cacheinfo 100644,<hash>,<path>`; check the staged tree
  with `git checkout-index -a --prefix=<scratch>/staged-tree/` and tsc.
- **Migrations:** every schema change gets a `scripts/migrate-*.ts` that is
  safe to run twice; tell the owner the exact command.
- **Each Part ends with a short report to the owner:** what changed, what
  was verified (with proof), what needs their action (env vars, prices,
  provider sign-ups), and "say 'commit …' to push it".

---

## 7. Decisions the owner needs to make (ask before building these)

1. Verification v2: pay for an automated face-match provider, or keep human
   review only?
2. Photo and message moderation: which provider (LLM vision through Hive,
   or a dedicated moderation API), and the monthly budget.
3. Weekly and 3-month prices; prices for single super likes, boosts and
   24-hour "see who liked you".
4. Paid event tickets: Destira's fee, payout schedule to hosts, refund rule.
5. Which features move between tiers (advanced filters, rewind, super likes).
6. Meta Conversions API token (owner creates it in Events Manager and adds it
   to Render).
8. Crown: the name, the $100 / $270 prices, the Harare seat cap (suggested
   100), who on the team runs matchmaking and the concierge line, and the
   first partner venues for Crown Table and Date on me.
9. Sunday Table: launch weekend, the first partner places, and whether free
   members get one table a month.
10. Whether to send SMS (for trusted contacts and sign-in) and through which
   provider, or keep to the share sheet.

---

## 8. Don't

- Don't invent numbers, activity, compatibility or reasons. Ever.
- Don't paywall safety: verification, blocking, reporting, the date safety
  kit and "verified only" are free.
- Don't send more notifications to fix engagement; send better ones.
- Don't add a feature without its gate row, its notification switch (if it
  notifies), its empty state and its offline behaviour.
- Don't break what works: no skipping in Discover, daily order, likes dealt
  back in, Tonight's three at 19:00, stuck-payment checks, offline Lounge.
- Don't commit without the owner saying so.

---

## 9. The finish line

Destira 3.0 is done when a new member from a Meta ad can, within one
evening: sign up in under 2 minutes, see people who share their faith and
plans, verify with a selfie, match, chat with photos and voice notes, plan a
first date at a public place with a friend told where they are, and, if they
choose to pay, do it with EcoCash in a few taps and get reminded before it
runs out. And the owner can see every step of that in the console.
