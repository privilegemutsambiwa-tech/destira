// Payment orchestration. The ONE place that turns a confirmed payment into a
// live subscription. Webhook/poll confirmation activates the plan — never the
// client's word.

import { db } from "../db";
import { payments, subscriptions, profiles } from "@shared/schema";
import { periodPriceCents, PERIOD_DAYS, type BillingPeriod } from "@shared/entitlements";
import { and, eq, gte, lt, isNull, or } from "drizzle-orm";
import { MockProvider } from "./mock";
import { PaynowProvider, paynowConfigured } from "./paynow";
import { NardoPayProvider } from "./nardopay";
import { maskPhone, type PaymentMethod, type PaymentProvider, type PaymentStatus } from "./types";
import { alertPaymentSuccess, alertPaymentFailed, alertPaymentStuck } from "../email/templates";
import { sendMetaEvent } from "../meta-capi";
import { sendReceipt } from "../billing";
import { activateCrown } from "../crown";
import { crownPriceCents, isCrownPeriod, type PayPeriod, type PayTier } from "@shared/crown";
import { purchaseKind } from "../purchase-kinds";

const mock = new MockProvider();
const paynow = new PaynowProvider();
const nardopay = new NardoPayProvider();

// Paynow is the active gateway for every method (EcoCash/OneMoney/InnBucks
// wallets and card); mock is the fallback so the flow is always reviewable
// without live creds. NardoPay no longer takes new payments — it stays wired
// up below (providerByStoredName + its webhook) only so payments it started
// before the switch can still confirm.
export function providerFor(method: PaymentMethod): { provider: PaymentProvider; name: string } {
  // The stand-in says "paid" without any money moving, so the live site never
  // uses it: with no gateway set up, paying simply isn't available.
  if (process.env.NODE_ENV === "production") {
    if (!paynowConfigured()) throw new Error("Payments are not configured");
  } else if (process.env.PAYMENTS_MOCK === "1") return { provider: mock, name: "mock" };
  if (paynowConfigured()) {
    const name = method === "card" || method === "ecocash_card" ? "paynow_card" : `paynow_${method}`;
    return { provider: paynow, name };
  }
  return { provider: mock, name: "mock" };
}

// refreshPayment() needs the provider that actually handled a given row, not
// whatever providerFor(method) currently resolves to — the active gateway
// can change (env toggled, provider added) between a payment being created
// and it being polled later.
function providerByStoredName(name: string): PaymentProvider {
  if (name.startsWith("nardopay")) return nardopay;
  if (name.startsWith("paynow")) return paynow;
  return mock;
}

export function priceCentsFor(tier: PayTier, period: PayPeriod = "monthly"): number {
  // Crown (shared/crown.ts) has its own prices and periods.
  if (tier === "crown") {
    if (!isCrownPeriod(period)) throw new Error("Crown is monthly or 3 months");
    return crownPriceCents(period);
  }
  if (period === "threeMonth") throw new Error("3 months is a Crown period");
  return periodPriceCents(tier, period);
}

// A retried initiate for the same (user, tier, period, method) inside 15 min
// reuses the existing row instead of inserting a new one — idempotencyKey is
// UNIQUE, so a second INSERT with the same key (a double-tap, or a retry
// after the first attempt failed/expired/cancelled) would otherwise crash on
// payments_idempotency_key_unique. Still-pending or already-paid rows are
// handed straight back; failed/expired/cancelled rows are reset to pending
// and reused for the new attempt.
export async function initiatePayment(
  userId: string,
  tier: PayTier,
  period: PayPeriod,
  method: PaymentMethod,
  phone: string | undefined,
  authEmail: string | undefined,
  sourceFeature?: string,
  resend?: boolean,
) {
  const amountCents = priceCentsFor(tier, period);
  const windowStart = new Date(Date.now() - 15 * 60 * 1000);
  const key = `${userId}:${tier}:${period}:${method}`;

  // idempotencyKey is UNIQUE and has no time component, so there can only
  // ever be one row per (user, tier, period, method) in the table's entire
  // history — this lookup must find it regardless of age, or a retry after
  // more than 15 minutes falls through to the INSERT below and crashes on
  // payments_idempotency_key_unique. The 15-minute window only decides
  // whether a still-pending/paid row is fresh enough to hand back as-is
  // versus reset and reused for a new attempt — an explicit `resend` skips
  // that short-circuit entirely, since the whole point of resend is to
  // actually re-trigger the gateway, not hand back the same unconfirmed
  // attempt the user already said didn't arrive.
  const [existing] = await db
    .select()
    .from(payments)
    .where(eq(payments.idempotencyKey, key));
  const existingIsFresh = !!existing?.createdAt && existing.createdAt >= windowStart;
  if (!resend && existing && existingIsFresh && (existing.status === "pending" || existing.status === "paid")) {
    return { paymentId: existing.id, status: existing.status as PaymentStatus, pollUrl: existing.pollUrl, resumed: true };
  }

  const { provider, name } = providerFor(method);
  const [row] = existing
    ? await db
        .update(payments)
        .set({
          amount: amountCents,
          currency: "usd",
          status: "pending",
          provider: name,
          phoneNumberMasked: maskPhone(phone),
          providerReference: null,
          pollUrl: null,
          rawStatus: null,
          failureReason: null,
          lastPolledAt: null,
          sourceFeature: sourceFeature ?? null,
          createdAt: new Date(), // restart the idempotency/stuck-payment window for this retry
        })
        .where(eq(payments.id, existing.id))
        .returning()
    : await db
        .insert(payments)
        .values({
          userId,
          tier,
          period,
          amount: amountCents,
          currency: "usd",
          status: "pending",
          provider: name,
          phoneNumberMasked: maskPhone(phone),
          idempotencyKey: key,
          sourceFeature: sourceFeature ?? null,
        })
        .returning();

  try {
    const r = await provider.initiate({
      reference: String(row.id),
      amountCents,
      currency: "usd",
      method,
      phone,
      authEmail,
      userId,
      tier,
      period,
    });
    await db
      .update(payments)
      .set({
        providerReference: r.providerReference ?? null,
        pollUrl: r.pollUrl ?? null,
        rawStatus: r.rawStatus ?? null,
        status: r.status === "failed" ? "failed" : "pending",
        failureReason: r.failureReason ?? null,
      })
      .where(eq(payments.id, row.id));

    return {
      paymentId: row.id,
      status: (r.status === "failed" ? "failed" : "pending") as PaymentStatus,
      instructions: r.instructions,
      redirectUrl: r.redirectUrl,
      pollUrl: r.pollUrl,
      failureReason: r.failureReason,
      authorizationCode: r.authorizationCode,
      authorizationExpires: r.authorizationExpires,
      deepLink: r.deepLink,
    };
  } catch (e: any) {
    const reason = String(e?.message || e);
    await db.update(payments).set({ status: "failed", failureReason: reason }).where(eq(payments.id, row.id));
    await alertPaymentFailed({ userId, tier, amountCents, method: name, reason });
    throw e;
  }
}

/** Whose payment this is, asked before anything is looked up at the gateway. */
export async function paymentOwner(paymentId: number): Promise<string | null> {
  const [row] = await db.select({ userId: payments.userId }).from(payments).where(eq(payments.id, paymentId));
  return row?.userId ?? null;
}

export async function refreshPayment(paymentId: number) {
  const [row] = await db.select().from(payments).where(eq(payments.id, paymentId));
  if (!row) return null;
  if (row.status !== "pending") return row;
  if (!row.pollUrl) return row;

  const provider = providerByStoredName(row.provider);
  if (provider === mock && process.env.NODE_ENV === "production") return row;
  const r = await provider.pollStatus(row.pollUrl);
  await db
    .update(payments)
    .set({ rawStatus: r.rawStatus ?? row.rawStatus, lastPolledAt: new Date(), failureReason: r.failureReason ?? row.failureReason })
    .where(eq(payments.id, paymentId));

  if (r.status === "paid") {
    const expected = row.amount;
    if (r.settledCents != null && !provider.verifyAmount(r.settledCents, expected)) {
      await db.update(payments).set({ status: "failed", failureReason: "Settled amount did not match" }).where(eq(payments.id, paymentId));
      await alertPaymentFailed({ userId: row.userId, tier: row.tier || "?", amountCents: row.amount, method: row.provider, reason: "Settled amount did not match" });
      return { ...row, status: "failed" as const };
    }
    await activateFromPayment(paymentId);
    const [fresh] = await db.select().from(payments).where(eq(payments.id, paymentId));
    return fresh;
  }
  if (r.status === "failed" || r.status === "cancelled" || r.status === "expired") {
    await db.update(payments).set({ status: r.status }).where(eq(payments.id, paymentId));
    if (r.status === "failed") {
      await alertPaymentFailed({ userId: row.userId, tier: row.tier || "?", amountCents: row.amount, method: row.provider, reason: row.failureReason ?? r.failureReason ?? null });
    }
  }
  const [fresh] = await db.select().from(payments).where(eq(payments.id, paymentId));
  return fresh;
}

// Payments left "pending" too long with the gateway never confirming them —
// the "took money, gave nothing" case. Before anyone is alerted, the gateway
// is asked again (refreshPayment, the same check the app's own polling uses):
//   - paid       -> the plan switches on by itself (activateFromPayment)
//   - cancelled / expired / failed -> the payment is closed
//   - still pending, or the gateway can't be reached -> one alert, saying
//     what the gateway last said
// Each pending payment is re-asked every 20 minutes for 48 hours, so a
// payment that confirms late (a slow EcoCash approval) still activates; after
// that it's left for a human and never polled again.
//
// "Once" has to survive a restart: the set below is only memory, so every
// deploy (or saving an env var on Render, which restarts the service) used
// to email about every old pending payment again, eating the email quota.
// Only payments that became stuck within the last few hours are alerted.
// The sweep runs every 5 minutes, so each one is caught in that window, and
// anything older was already reported.
const STUCK_AFTER_MS = 20 * 60 * 1000;
const ALERT_WINDOW_MS = 6 * 60 * 60 * 1000;
const RECHECK_FOR_MS = 48 * 60 * 60 * 1000;
/** Gateway checks per sweep, so a backlog can't hammer Paynow. */
const RECHECKS_PER_SWEEP = 20;
const alertedStuck = new Set<number>();
export async function sweepStuckPayments(): Promise<number> {
  const now = Date.now();
  const cutoff = new Date(now - STUCK_AFTER_MS);
  const stuck = await db
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.status, "pending"),
        lt(payments.createdAt, cutoff),
        gte(payments.createdAt, new Date(now - RECHECK_FOR_MS)),
        or(isNull(payments.lastPolledAt), lt(payments.lastPolledAt, cutoff)),
      ),
    )
    .orderBy(payments.createdAt)
    .limit(RECHECKS_PER_SWEEP);
  let alerted = 0;
  for (const p of stuck) {
    let after: typeof p = p;
    let reached = false;
    if (p.pollUrl) {
      try {
        after = (await refreshPayment(p.id)) ?? p;
        reached = true;
      } catch (e) {
        console.error(`[payments] couldn't check #${p.id} with the gateway:`, e);
      }
    }
    if (after.status !== "pending") {
      console.log(`[payments] #${p.id} settled by the stuck check: ${after.status}${after.rawStatus ? ` (gateway said "${after.rawStatus}")` : ""}`);
      continue;
    }
    // Still pending. Alert once, while it's recent; keep re-checking quietly.
    if (p.createdAt!.getTime() < now - STUCK_AFTER_MS - ALERT_WINDOW_MS) continue;
    if (alertedStuck.has(p.id)) continue;
    alertedStuck.add(p.id);
    alerted++;
    await alertPaymentStuck({
      paymentId: p.id,
      userId: p.userId,
      tier: p.tier || "?",
      amountCents: p.amount,
      minutesStuck: Math.round((now - p.createdAt!.getTime()) / 60000),
      gatewaySaid: reached ? after.rawStatus ?? null : undefined,
    });
  }
  return alerted;
}

/** A gateway's own message that a payment went through. The plan switches on
 *  only if it's a payment this gateway was handling, for the full amount. */
export async function confirmFromWebhook(gateway: PaymentProvider, reference: string, settledCents: number | undefined): Promise<void> {
  const id = Number(reference);
  if (!Number.isInteger(id)) return;
  const [row] = await db.select().from(payments).where(eq(payments.id, id));
  if (!row || row.status === "paid") return;
  if (providerByStoredName(row.provider) !== gateway) {
    console.error(`[payments] #${id} was confirmed by ${gateway.id} but belongs to ${row.provider}; ignored`);
    return;
  }
  if (settledCents == null || !gateway.verifyAmount(settledCents, row.amount)) {
    await db.update(payments).set({ status: "failed", failureReason: "Settled amount did not match" }).where(eq(payments.id, id));
    await alertPaymentFailed({ userId: row.userId, tier: row.tier || "?", amountCents: row.amount, method: row.provider, reason: "Settled amount did not match" });
    return;
  }
  await activateFromPayment(id);
}

// Idempotent. Writes the payment as paid, creates/extends the subscription,
// sets profiles.subscriptionTier. Features are live on the next request — no
// logout.
//
// The client's 3s poll and the gateway's webhook can both call this for the
// same paymentId within milliseconds of each other. The whole thing runs
// inside one transaction with a row lock on the payments row (`for("update")`,
// same pattern as server/events.ts/server/admin/team.ts) so a second caller
// blocks until the first one's write commits, then sees status === "paid"
// and returns immediately — without the lock, both could pass the
// status-check before either writes and double-extend currentPeriodEnd.
export async function activateFromPayment(paymentId: number): Promise<void> {
  const result = await db.transaction(async (tx) => {
    const [pay] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for("update");
    if (!pay || pay.status === "paid") return null;
    // A one-off purchase (server/purchase-kinds.ts): paid and given together,
    // never a plan.
    if (pay.purchaseKind) {
      const kind = purchaseKind(pay.purchaseKind);
      await tx.update(payments).set({ status: "paid" }).where(eq(payments.id, paymentId));
      if (kind) await kind.onPaid(tx, { id: pay.id, userId: pay.userId, purchaseRef: pay.purchaseRef, amount: pay.amount });
      else console.error(`[payments] paid purchase ${paymentId} has no handler for ${pay.purchaseKind}`);
      return { userId: pay.userId, tier: `purchase:${pay.purchaseKind}`, amountCents: pay.amount, method: pay.provider, phoneMasked: pay.phoneNumberMasked };
    }
    // Crown is Ember plus the crown (shared/crown.ts): the plan underneath is
    // Ember, for the Crown period's length, and the crown itself is switched
    // on in the same transaction.
    const isCrownPay = pay.tier === "crown" && isCrownPeriod(pay.period);
    const tier = (isCrownPay ? "ember" : pay.tier) as "spark" | "flame" | "ember";
    const period = (isCrownPay ? "monthly" : pay.period || "monthly") as BillingPeriod;
    const durationMs = isCrownPay
      ? (pay.period === "threeMonth" ? 93 : 31) * 24 * 60 * 60 * 1000
      : PERIOD_DAYS[period] * 24 * 60 * 60 * 1000;

    const now = new Date();
    const periodEnd = new Date(now.getTime() + durationMs);

    const [existingSub] = await tx.select().from(subscriptions).where(eq(subscriptions.userId, pay.userId));
    let subId: number;
    if (existingSub) {
      const base =
        existingSub.currentPeriodEnd && existingSub.currentPeriodEnd.getTime() > now.getTime()
          ? existingSub.currentPeriodEnd
          : now;
      const [s] = await tx
        .update(subscriptions)
        .set({
          tier,
          period,
          status: "active",
          cancelAtPeriodEnd: false,
          provider: pay.provider,
          providerReference: pay.providerReference,
          currentPeriodStart: now,
          currentPeriodEnd: new Date(base.getTime() + durationMs),
          updatedAt: now,
        })
        .where(eq(subscriptions.id, existingSub.id))
        .returning();
      subId = s.id;
    } else {
      const [s] = await tx
        .insert(subscriptions)
        .values({
          userId: pay.userId,
          tier,
          period,
          status: "active",
          provider: pay.provider,
          providerReference: pay.providerReference,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        })
        .returning();
      subId = s.id;
    }

    await tx.update(payments).set({ status: "paid", subscriptionId: subId }).where(eq(payments.id, paymentId));
    await tx.update(profiles).set({ subscriptionTier: tier }).where(eq(profiles.userId, pay.userId));
    if (isCrownPay) await activateCrown(tx, pay.userId, pay.period as "monthly" | "threeMonth", now);
    return { userId: pay.userId, tier: isCrownPay ? "crown" : tier, amountCents: pay.amount, method: pay.provider, phoneMasked: pay.phoneNumberMasked };
  });

  // The success alert is a side effect outside the DB, deliberately fired
  // only when THIS call actually did the activating (result is null for the
  // call that lost the race) — never once per racing caller.
  if (result) {
    await alertPaymentSuccess(result);
    // Meta: a real payment, with its value, so ads can optimise for members
    // who pay (server/meta-capi.ts). Once per payment: this branch only runs
    // for the call that did the activating.
    sendMetaEvent({
      name: "Purchase",
      eventId: `pay-${paymentId}`,
      userId: result.userId,
      value: result.amountCents / 100,
      currency: "USD",
      contentName: result.tier,
    }).catch(() => {});
    // The member's receipt (server/billing.ts); once per payment, same reason.
    sendReceipt(paymentId).catch(() => {});
  }
}

// Cancel: as easy as subscribing. Keep the tier until the paid period ends,
// then it drops to free on the next request (getEffectiveTier handles the
// expiry). Content created at the higher tier is never deleted.
export async function cancelSubscription(userId: string): Promise<{ endsAt: Date | null }> {
  const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId));
  if (!sub || sub.status !== "active") return { endsAt: null };
  await db
    .update(subscriptions)
    .set({ cancelAtPeriodEnd: true, status: sub.currentPeriodEnd ? "active" : "cancelled", updatedAt: new Date() })
    .where(eq(subscriptions.id, sub.id));
  if (!sub.currentPeriodEnd) {
    await db.update(profiles).set({ subscriptionTier: "free" }).where(eq(profiles.userId, userId));
  }
  return { endsAt: sub.currentPeriodEnd ?? null };
}

export function paynowWebhookProvider(): PaymentProvider {
  return paynow;
}

export function nardopayWebhookProvider(): PaymentProvider {
  return nardopay;
}
