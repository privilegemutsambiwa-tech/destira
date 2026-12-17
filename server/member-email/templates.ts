// Member lifecycle email templates. Each builder returns subject + HTML +
// plain text from REAL data only: a digest with nothing real to say isn't
// built at all (the caller skips the send), never padded with filler.
//
// HTML is table-based with inline styles, the only thing every mail client
// (Gmail app, Outlook, Apple Mail) renders reliably. Light warm ground with
// the ember accent, the app's own light theme, since most mail apps don't
// dark-mode custom backgrounds consistently.

export interface EmailContent {
  subject: string;
  preheader: string;
  html: string;
  text: string;
}

export interface LayoutCtx {
  origin: string;
  firstName: string;
  unsubscribeUrl: string;
  /** What the unsubscribe link turns off, e.g. "the weekly digest". */
  unsubscribeLabel: string;
}

const C = {
  ground: "#FBF8F5",
  card: "#FFFFFF",
  ink: "#1A1418",
  muted: "#6B5F67",
  faint: "#9A8F96",
  line: "#EDE6E0",
  ember: "#B34B34",
  emberSoft: "#FBEDE8",
  mint: "#0E7F62",
  mintSoft: "#E8F5F0",
};

// Tonight's three (server/daily-picks.ts): released at 19:00 Harare time.
const TONIGHT_LINE =
  "Every evening at 19:00, your twin brings you <strong>Tonight's three</strong>: people it picked for you, each with the reason it thinks you'd click.";
const TONIGHT_TEXT =
  "Every evening at 19:00, your twin brings you Tonight's three: people it picked for you, each with the reason it thinks you'd click.";

/** ", Tariro" when we know their name, "" when we don't. */
function comma(ctx: LayoutCtx): string {
  return ctx.firstName ? `, ${ctx.firstName}` : "";
}
function lead(ctx: LayoutCtx, withName: string, without: string): string {
  return ctx.firstName ? withName.replace("{name}", ctx.firstName) : without;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function button(href: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 6px"><tr><td style="background:${C.ember};border-radius:999px">
<a href="${esc(href)}" style="display:inline-block;padding:13px 26px;font:600 15px/1 Helvetica,Arial,sans-serif;color:#FFFFFF;text-decoration:none">${esc(label)}</a>
</td></tr></table>`;
}

export function para(html: string): string {
  return `<p style="margin:0 0 14px;font:400 15.5px/1.6 Helvetica,Arial,sans-serif;color:${C.ink}">${html}</p>`;
}

/** A tinted aside, for the one idea an email is built around. */
export function note(label: string, html: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 18px"><tr><td style="background:${C.mintSoft};border-radius:16px;padding:16px 18px">
<div style="font:600 11px/1.4 Helvetica,Arial,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:${C.mint}">${esc(label)}</div>
<div style="margin-top:6px;font:400 15px/1.55 Helvetica,Arial,sans-serif;color:${C.ink}">${html}</div>
</td></tr></table>`;
}

/** A quiet line under the main button. */
export function small(html: string): string {
  return `<p style="margin:14px 0 0;font:400 13px/1.55 Helvetica,Arial,sans-serif;color:${C.muted}">${html}</p>`;
}

export function heading(text: string): string {
  return `<h1 style="margin:0 0 14px;font:400 30px/1.15 Georgia,'Times New Roman',serif;color:${C.ink}">${esc(text)}</h1>`;
}

/** A compact list of real items (events, people counts, steps). */
export function itemList(items: { title: string; detail?: string; href?: string }[]): string {
  const rows = items
    .map((it) => {
      const title = it.href
        ? `<a href="${esc(it.href)}" style="color:${C.ink};text-decoration:none;font-weight:600">${esc(it.title)}</a>`
        : `<span style="font-weight:600">${esc(it.title)}</span>`;
      return `<tr><td style="padding:12px 0;border-top:1px solid ${C.line};font:400 14.5px/1.45 Helvetica,Arial,sans-serif;color:${C.ink}">
${title}${it.detail ? `<div style="color:${C.muted};font-size:13.5px;margin-top:2px">${esc(it.detail)}</div>` : ""}
</td></tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 4px">${rows}</table>`;
}

export function layout(ctx: LayoutCtx, preheader: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>Destira</title></head>
<body style="margin:0;padding:0;background:${C.ground}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.ground}"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="padding:0 6px 18px">
<a href="${esc(ctx.origin)}" style="text-decoration:none"><img src="${esc(ctx.origin)}/brand/destira-icon-192.png" width="36" height="36" alt="Destira" style="border-radius:9px;vertical-align:middle;border:0">
<span style="font:400 22px/36px Georgia,serif;color:${C.ink};vertical-align:middle;margin-left:8px">destira</span></a>
</td></tr>
<tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:20px;padding:30px 28px">${body}</td></tr>
<tr><td style="padding:18px 8px;font:400 12px/1.6 Helvetica,Arial,sans-serif;color:${C.faint}">
${
    ctx.unsubscribeUrl
      ? `You're getting this because you have a Destira account.
<a href="${esc(ctx.unsubscribeUrl)}" style="color:${C.faint}">Stop ${esc(ctx.unsubscribeLabel)}</a>
· `
      : `A record of a payment on your Destira account. `
  }<a href="${esc(ctx.origin)}/settings" style="color:${C.faint}">Email settings</a>
</td></tr>
</table></td></tr></table></body></html>`;
}

export function textFooter(ctx: LayoutCtx): string {
  if (!ctx.unsubscribeUrl) return `\n\n—\nDestira · ${ctx.origin}`;
  return `\n\n—\nDestira · ${ctx.origin}\nStop ${ctx.unsubscribeLabel}: ${ctx.unsubscribeUrl}`;
}

// ── kinds ───────────────────────────────────────────────────────────

export function welcomeEmail(ctx: LayoutCtx, d: { nextStepHref: string; nextStepLabel: string; eventsThisWeek: number; city: string | null; trialEndsOn?: string | null }): EmailContent {
  const subject = `Welcome to Destira${comma(ctx)}`;
  const preheader = "Your twin does the awkward first part. Every evening at 19:00, three people picked for you.";
  const where = d.city ? ` in ${d.city}` : "";
  const eventsLine = d.eventsThisWeek > 0
    ? `There ${d.eventsThisWeek === 1 ? "is" : "are"} <strong>${d.eventsThisWeek} event${d.eventsThisWeek === 1 ? "" : "s"}${esc(where)}</strong> this week you can join.`
    : `Lounges and events are where people actually meet. Have a look around.`;
  const body = [
    heading(`You're in${comma(ctx)}.`),
    para("Here's how Destira works. Your AI twin learns what you're like from a few questions, then has the first chat with other members' twins. You hear about the people you'd actually get on with, and why. No endless swiping, no cold openers."),
    d.trialEndsOn ? note("Your first week is on us", `Everything on Destira is unlocked for you, free, until <strong>${esc(d.trialEndsOn)}</strong>. After that you're on Free, unless you pick a plan. Nothing is charged.`) : "",
    note("Every evening", TONIGHT_LINE),
    para(eventsLine),
    para("The one thing that helps most right now:"),
    button(d.nextStepHref, d.nextStepLabel),
    small(`On an Android phone? <a href="${esc(ctx.origin)}/download/android" style="color:${C.muted}">Get the app</a> so replies and Tonight's three reach you.`),
  ].join("");
  const trialText = d.trialEndsOn ? `Your first week is on us: everything on Destira is unlocked for you, free, until ${d.trialEndsOn}. After that you're on Free, unless you pick a plan. Nothing is charged.\n\n` : "";
  const text = `You're in${comma(ctx)}.\n\nYour AI twin learns what you're like from a few questions, then has the first chat with other members' twins. You hear about the people you'd actually get on with, and why.\n\n${trialText}${TONIGHT_TEXT}\n\n${d.nextStepLabel}: ${d.nextStepHref}\n\nAndroid app: ${ctx.origin}/download/android`;
  return { subject, preheader, html: layout(ctx, preheader, body), text: text + textFooter(ctx) };
}

export function finishProfileEmail(ctx: LayoutCtx, d: { steps: { title: string; detail: string; href: string }[]; rewardLine: string }): EmailContent {
  const subject = lead(ctx, "{name}, you're a few steps from being seen", "You're a few steps from being seen");
  const preheader = "Profiles with a photo and answers are the ones people say yes to.";
  const body = [
    heading("A few steps and you're visible."),
    para("Right now people can't get a real sense of you yet. These take a couple of minutes:"),
    itemList(d.steps),
    para(esc(d.rewardLine)),
    button(d.steps[0]?.href ?? ctx.origin, "Pick up where you left off"),
  ].join("");
  const text = `A few steps and you're visible.\n\n${d.steps.map((s) => `• ${s.title}: ${s.href}`).join("\n")}\n\n${d.rewardLine}`;
  return { subject, preheader, html: layout(ctx, preheader, body), text: text + textFooter(ctx) };
}

export function likesWaitingEmail(ctx: LayoutCtx, d: { count: number; href: string }): EmailContent {
  const who = d.count === 1 ? "Someone" : `${d.count} people`;
  const subject = `${who} liked you on Destira`;
  const preheader = "See it on your Likes page. Like them back and it's a match.";
  const body = [
    heading(`${who} liked you.`),
    para(`${d.count === 1 ? "They're" : "They're all"} waiting on your Likes page. Like them back and it's an instant match, so you can start talking straight away. They also show up early in your Discover.`),
    button(d.href, "See your likes"),
  ].join("");
  const text = `${who} liked you on Destira. ${d.count === 1 ? "They're" : "They're all"} waiting on your Likes page. Like them back and it's a match: ${d.href}`;
  return { subject, preheader, html: layout(ctx, preheader, body), text: text + textFooter(ctx) };
}

export function digestEmail(
  ctx: LayoutCtx,
  d: { city: string | null; newPeople: number; events: { title: string; detail: string; href: string }[]; likesWaiting: number; eventsHref: string; discoverHref: string },
): EmailContent {
  const place = d.city ?? "your area";
  const subject = d.events.length > 0
    ? `This week in ${place}: ${d.events[0].title}${d.events.length > 1 ? ` and ${d.events.length - 1} more` : ""}`
    : `${d.newPeople} new ${d.newPeople === 1 ? "person" : "people"} near you on Destira this week`;
  const preheader = "What's happening this week, from real people near you.";
  const parts = [heading(`This week in ${place}`)];
  if (d.likesWaiting > 0) {
    parts.push(para(`<strong>${d.likesWaiting} ${d.likesWaiting === 1 ? "person has" : "people have"} liked you</strong> and ${d.likesWaiting === 1 ? "is" : "are"} waiting on your side.`));
  }
  if (d.newPeople > 0) {
    parts.push(para(`<strong>${d.newPeople} new ${d.newPeople === 1 ? "person" : "people"}</strong> joined near you this week.`));
  }
  if (d.events.length > 0) {
    parts.push(para("Coming up, with seats open:"));
    parts.push(itemList(d.events));
    parts.push(button(d.eventsHref, "See all events"));
  } else {
    parts.push(button(d.discoverHref, "See who's new"));
  }
  const text = [
    `This week in ${place}`,
    d.likesWaiting > 0 ? `${d.likesWaiting} liked you and are waiting on your side.` : "",
    d.newPeople > 0 ? `${d.newPeople} new people joined near you.` : "",
    ...d.events.map((e) => `• ${e.title} (${e.detail}): ${e.href}`),
  ].filter(Boolean).join("\n");
  return { subject, preheader, html: layout(ctx, preheader, parts.join("")), text: text + textFooter(ctx) };
}

export function winBackEmail(
  ctx: LayoutCtx,
  d: { daysAway: number; newPeople: number; likesWaiting: number; nextEvent: { title: string; detail: string; href: string } | null; href: string },
): EmailContent {
  const subject = d.likesWaiting > 0
    ? `${lead(ctx, "{name}, ", "")}${d.likesWaiting === 1 ? (ctx.firstName ? "someone is" : "Someone is") : `${d.likesWaiting} people are`} waiting on you`
    : lead(ctx, "{name}, here's what you missed on Destira", "Here's what you missed on Destira");
  const preheader = "A quick catch-up on what changed while you were away.";
  const lines: string[] = [];
  if (d.likesWaiting > 0) lines.push(`<strong>${d.likesWaiting} ${d.likesWaiting === 1 ? "like" : "likes"}</strong> you haven't seen yet`);
  if (d.newPeople > 0) lines.push(`<strong>${d.newPeople} new ${d.newPeople === 1 ? "person" : "people"}</strong> near you`);
  const body = [
    heading("Here's what changed while you were away."),
    lines.length ? para(lines.join(" · ")) : "",
    d.nextEvent ? para("Coming up near you:") + itemList([d.nextEvent]) : "",
    note("Every evening", TONIGHT_LINE),
    button(d.href, "Open Destira"),
  ].join("");
  const text = [
    "Here's what changed while you were away.",
    d.likesWaiting > 0 ? `${d.likesWaiting} likes you haven't seen yet.` : "",
    d.newPeople > 0 ? `${d.newPeople} new people near you.` : "",
    d.nextEvent ? `Coming up: ${d.nextEvent.title} (${d.nextEvent.detail}) ${d.nextEvent.href}` : "",
    TONIGHT_TEXT,
    d.href,
  ].filter(Boolean).join("\n");
  return { subject, preheader, html: layout(ctx, preheader, body), text: text + textFooter(ctx) };
}

/** Paragraphs from an admin's plain text: blank lines split paragraphs,
 *  single line breaks stay, and https links become clickable. */
function richText(text: string): string {
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((p) =>
      para(
        esc(p.trim())
          .replace(/\n/g, "<br>")
          .replace(/https:\/\/[^\s<]*[^\s<.,;:!?)]/g, (u) => `<a href="${u}" style="color:${C.ember}">${u}</a>`),
      ),
    )
    .join("");
}

/** A one-off message to every member (Console → Member emails → Announcements). */
export function announcementEmail(
  ctx: LayoutCtx,
  d: { subject: string; heading: string; body: string; button: { label: string; href: string } | null },
): EmailContent {
  const preheader = d.body.trim().split("\n")[0].slice(0, 120);
  const html = [
    heading(d.heading),
    ctx.firstName ? para(`Hi ${esc(ctx.firstName)},`) : "",
    richText(d.body),
    d.button ? button(d.button.href, d.button.label) : "",
  ].join("");
  const text = [
    d.heading,
    ctx.firstName ? `Hi ${ctx.firstName},` : "",
    d.body.trim(),
    d.button ? `${d.button.label}: ${d.button.href}` : "",
  ].filter(Boolean).join("\n\n");
  return { subject: d.subject, preheader, html: layout(ctx, preheader, html), text: text + textFooter(ctx) };
}

// ── money (server/billing.ts) ───────────────────────────────────────

export interface PlanEndingData {
  planName: string;
  /** 3 days before, the day before, or the day it ended. */
  when: "3d" | "1d" | "ended";
  endsOn: string;
  renewHref: string;
  /** e.g. "$9.99 a month" */
  priceLine: string;
  /** e.g. "or $3.49 a week"; null to leave out. */
  cheaperLine: string | null;
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");
}

export function planEndingEmail(ctx: LayoutCtx, d: PlanEndingData): EmailContent {
  const subject =
    d.when === "ended" ? `Your ${d.planName} plan has ended` : d.when === "1d" ? `Your ${d.planName} plan ends tomorrow` : `Your ${d.planName} plan ends in 3 days`;
  const preheader =
    d.when === "ended" ? "Your matches and chats are all still there. Renewing takes a minute with EcoCash." : `It ends on ${d.endsOn}. Renewing takes a minute with EcoCash.`;
  const head =
    d.when === "ended"
      ? `${lead(ctx, "{name}, your", "Your")} ${d.planName} plan has ended.`
      : `${lead(ctx, "{name}, your", "Your")} ${d.planName} plan ends ${d.when === "1d" ? "tomorrow" : "in 3 days"}.`;
  const what =
    d.when === "ended"
      ? `You're on the free plan now. Your matches, chats and profile are all still there; only the ${esc(d.planName)} extras are paused.`
      : `It ends on <strong>${esc(d.endsOn)}</strong>. Nothing renews by itself, so if you'd like to keep ${esc(d.planName)}, renew before then and the new time is added on top of what's left.`;
  const price = `${d.priceLine}${d.cheaperLine ? `, ${d.cheaperLine}` : ""}`;
  const body = [
    heading(head),
    para(what),
    button(d.renewHref, `Renew ${d.planName}`),
    small(`${esc(price)}. EcoCash, OneMoney, InnBucks or card.`),
  ].join("");
  const text = `${head} ${stripTags(what)}\n\nRenew (${price}): ${d.renewHref}`;
  return { subject, preheader, html: layout(ctx, preheader, body), text: text + textFooter(ctx) };
}

export function trialEndingEmail(ctx: LayoutCtx, d: PlanEndingData): EmailContent {
  const subject =
    d.when === "ended"
      ? `Your free ${d.planName} trial has ended`
      : d.when === "1d"
        ? `Your free ${d.planName} trial ends tomorrow`
        : `Your free ${d.planName} trial ends in 3 days`;
  const preheader =
    d.when === "ended" ? "Everything you made is still there. Keep the extras from a few dollars." : `It ends on ${d.endsOn}. Keep it from a few dollars, or carry on free.`;
  const head =
    d.when === "ended"
      ? `${lead(ctx, "{name}, your", "Your")} free ${d.planName} trial has ended.`
      : `${lead(ctx, "{name}, your", "Your")} free ${d.planName} trial ends ${d.when === "1d" ? "tomorrow" : "in 3 days"}.`;
  const what =
    d.when === "ended"
      ? `You're on the free plan now, and everything you made is still there. If you'd like the ${esc(d.planName)} extras back, it takes a minute with EcoCash.`
      : `It ends on <strong>${esc(d.endsOn)}</strong>. You don't have to do anything: you'll simply move to the free plan. If you'd like to keep ${esc(d.planName)}, you can do it now.`;
  const price = `${d.priceLine}${d.cheaperLine ? `, ${d.cheaperLine}` : ""}`;
  const body = [
    heading(head),
    para(what),
    button(d.renewHref, `Keep ${d.planName}`),
    small(`${esc(price)}. Nothing renews by itself.`),
  ].join("");
  const text = `${head} ${stripTags(what)}\n\nKeep it (${price}): ${d.renewHref}`;
  return { subject, preheader, html: layout(ctx, preheader, body), text: text + textFooter(ctx) };
}

export interface ReceiptData {
  receiptNo: string;
  paidOn: string;
  planName: string;
  /** "week", "month", "6 months" */
  periodLabel: string;
  amount: string;
  method: string;
  /** e.g. "07•• ••• 1234"; null for card. */
  phoneMasked: string | null;
  activeUntil: string | null;
  historyHref: string;
  /** A one-off purchase (a voucher, a boost), not a plan. */
  oneOff?: boolean;
}

export function receiptEmail(ctx: LayoutCtx, d: ReceiptData): EmailContent {
  const subject = `Receipt ${d.receiptNo}: Destira ${d.planName}, ${d.amount}`;
  const preheader = `Paid ${d.amount} on ${d.paidOn}.${d.activeUntil ? ` ${d.planName} is yours until ${d.activeUntil}.` : ""}`;
  const rows: { title: string; detail: string }[] = [
    { title: "Receipt", detail: d.receiptNo },
    { title: "Paid on", detail: d.paidOn },
    d.oneOff
      ? { title: "Bought", detail: d.planName }
      : { title: "Plan", detail: `${d.planName}, ${d.periodLabel === "6 months" ? "6 months" : `one ${d.periodLabel}`}` },
    { title: "Amount", detail: `${d.amount} (USD)` },
    { title: "Paid with", detail: d.phoneMasked ? `${d.method}, ${d.phoneMasked}` : d.method },
  ];
  if (d.activeUntil) rows.push({ title: "Active until", detail: d.activeUntil });
  const body = [
    heading(`Thank you${comma(ctx)}.`),
    para(d.oneOff ? `Your payment for ${esc(d.planName)} went through. Keep this email as your receipt.` : `Your payment went through and ${esc(d.planName)} is on. Keep this email as your receipt.`),
    itemList(rows),
    small(
      `${d.oneOff ? "This was a one-off payment." : "Nothing renews by itself; we'll remind you before it ends."} All your payments are in <a href="${esc(d.historyHref)}" style="color:${C.ember}">Settings</a>. A question about a payment? Email support@destira.date.`,
    ),
  ].join("");
  const text =
    `Thank you${comma(ctx)}. ${d.oneOff ? `Your payment for ${d.planName} went through.` : `Your payment went through and ${d.planName} is on.`} Keep this email as your receipt.\n\n` +
    rows.map((r) => `${r.title}: ${r.detail}`).join("\n") +
    `\n\n${d.oneOff ? "This was a one-off payment." : "Nothing renews by itself; we'll remind you before it ends."} All your payments: ${d.historyHref}
A question about a payment? Email support@destira.date.`;
  return { subject, preheader, html: layout(ctx, preheader, body), text: text + textFooter(ctx) };
}
