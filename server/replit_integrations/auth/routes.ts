import type { Express } from "express";
import { authStorage } from "./storage";
import { isAuthenticated, createSessionUser } from "./replitAuth";
import { hashPassword, verifyPassword, PASSWORD_MAX } from "./password";
import { supabaseAuthClient } from "./supabase";
import type { User } from "@shared/models/auth";
import { attributeNewSignup } from "../../growth";
import { storage } from "../../storage";
import { generateOpaqueToken, hashOpaqueToken } from "../../admin/crypto";
import { sendViaResend, resendConfigured } from "../../email/resend";
import { publicAppUrl } from "../../public-url";
import { recordSignIn } from "../../member-sign-ins";
import { claimByInbox, dropResetLinks, markEmailProven } from "../../email-proof";
import { endMemberSessions } from "../../member-sessions";
import { createEmailLink, recordSignupArm, useEmailLink } from "../../signup-test";

// A profile only counts as onboarded once the mandatory matching fields —
// gender and who they're seeking — are actually filled in. Used to decide
// whether a Google sign-in should land on Discover or get routed back into
// profile setup first.
async function checkIsOnboarded(userId: string): Promise<boolean> {
  const profile = await storage.getProfile(userId);
  return !!profile?.gender && Array.isArray(profile.seekingGenders) && profile.seekingGenders.length > 0;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeUser(user: User) {
  const { passwordHash, ...safe } = user as User & { passwordHash?: string | null };
  return safe;
}

// Basic brute-force guard: too many failed attempts for one email locks it
// out for a window, regardless of which password is tried next.
const loginAttempts = new Map<string, { count: number; firstAttempt: number }>();
const MAX_ATTEMPTS = 8;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

function isLockedOut(key: string): boolean {
  const entry = loginAttempts.get(key);
  if (!entry) return false;
  if (Date.now() - entry.firstAttempt > ATTEMPT_WINDOW_MS) {
    loginAttempts.delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function recordFailedAttempt(key: string) {
  const entry = loginAttempts.get(key);
  if (!entry || Date.now() - entry.firstAttempt > ATTEMPT_WINDOW_MS) {
    loginAttempts.set(key, { count: 1, firstAttempt: Date.now() });
  } else {
    entry.count += 1;
  }
}

function clearAttempts(key: string) {
  loginAttempts.delete(key);
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of loginAttempts.entries()) {
    if (now - entry.firstAttempt > ATTEMPT_WINDOW_MS) loginAttempts.delete(key);
  }
}, 5 * 60 * 1000);

// Same shape, separate budget — a forgot-password spam risk (repeatedly
// emailing someone else's inbox) is different from a login brute-force one,
// so it gets its own counter rather than sharing loginAttempts' budget.
const resetRequests = new Map<string, { count: number; firstAttempt: number }>();
const MAX_RESET_REQUESTS = 3;
const RESET_WINDOW_MS = 60 * 60 * 1000;

function resetRequestAllowed(key: string): boolean {
  const entry = resetRequests.get(key);
  if (!entry || Date.now() - entry.firstAttempt > RESET_WINDOW_MS) {
    resetRequests.set(key, { count: 1, firstAttempt: Date.now() });
    return true;
  }
  if (entry.count >= MAX_RESET_REQUESTS) return false;
  entry.count += 1;
  return true;
}

const PASSWORD_RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

// A Supabase session says someone signed in to Supabase, not how. Only one that
// came through Google, for the same address, proves the email is theirs.
export function provenByGoogle(u: { email?: string; identities?: { provider?: string; identity_data?: Record<string, unknown> }[] | null }): boolean {
  const email = u.email?.trim().toLowerCase();
  return !!email && (u.identities ?? []).some((i) =>
    i.provider === "google" &&
    String(i.identity_data?.email ?? "").trim().toLowerCase() === email &&
    i.identity_data?.email_verified !== false);
}

// Register auth-specific routes
export function registerAuthRoutes(app: Express): void {
  // Get current authenticated user
  app.get("/api/auth/user", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const user = await authStorage.getUser(userId);
      if (!user) return res.status(404).json({ message: "User not found" });
      res.json(sanitizeUser(user));
    } catch (error) {
      console.error("Error fetching user:", error);
      res.status(500).json({ message: "Failed to fetch user" });
    }
  });

  app.post("/api/auth/signup", async (req: any, res) => {
    try {
      const { email, password, name, signupArm } = req.body || {};
      if (typeof email !== "string" || typeof password !== "string") {
        return res.status(400).json({ message: "Email and password are required" });
      }
      const normalizedEmail = email.trim().toLowerCase();
      if (normalizedEmail.length > 254 || !EMAIL_RE.test(normalizedEmail)) {
        return res.status(400).json({ message: "Enter a valid email address" });
      }
      if (password.length < 8) {
        return res.status(400).json({ message: "Password must be at least 8 characters" });
      }
      if (password.length > PASSWORD_MAX) {
        return res.status(400).json({ message: `Keep your password under ${PASSWORD_MAX} characters` });
      }

      const existing = await authStorage.getUserByEmail(normalizedEmail);
      if (existing) {
        return res.status(409).json({ message: "An account with this email already exists" });
      }

      let firstName: string | undefined;
      let lastName: string | undefined;
      if (typeof name === "string" && name.trim()) {
        const parts = name.trim().slice(0, 100).split(/\s+/);
        firstName = parts.shift();
        lastName = parts.length ? parts.join(" ") : undefined;
      }

      const passwordHash = await hashPassword(password);
      let user: User;
      try {
        user = await authStorage.createUser({
          email: normalizedEmail,
          passwordHash,
          firstName,
          lastName,
        });
      } catch (err: any) {
        // Race with another signup for the same email between the check
        // above and the insert — the unique index on users.email is the
        // real guard.
        if (err?.code === "23505") {
          return res.status(409).json({ message: "An account with this email already exists" });
        }
        throw err;
      }

      storage.startTrialSubscription(user.id).catch((err) => {
        console.error("[signup] failed to start trial subscription:", err);
      });

      req.login(createSessionUser(user), async (err: any) => {
        if (err) {
          console.error("[signup] req.login failed:", err);
          return res.status(500).json({ message: "Account created, but sign-in failed. Please log in." });
        }
        recordSignIn(req, user.id, "signup");
        // Referral code (?ref=) and where they came from, if the client
        // stamped either before signup.
        await attributeNewSignup(user.id, req, res);
        // Which version of sign-up they came through (Part H3).
        await recordSignupArm(user.id, signupArm).catch((e) => console.error("[signup] arm:", e));
        res.status(201).json(sanitizeUser(user));
      });
    } catch (error) {
      console.error("Signup error:", error);
      res.status(500).json({ message: "Failed to create account" });
    }
  });

  app.post("/api/auth/login", async (req: any, res) => {
    try {
      const { email, password } = req.body || {};
      if (typeof email !== "string" || typeof password !== "string") {
        return res.status(400).json({ message: "Email and password are required" });
      }
      const normalizedEmail = email.trim().toLowerCase();
      if (normalizedEmail.length > 254 || password.length > PASSWORD_MAX) {
        return res.status(401).json({ message: "Invalid email or password" });
      }

      if (isLockedOut(normalizedEmail)) {
        return res.status(429).json({ message: "Too many attempts. Try again in a few minutes." });
      }

      const user = await authStorage.getUserByEmail(normalizedEmail);
      const valid = await verifyPassword(password, user?.passwordHash);
      if (!user || !valid) {
        recordFailedAttempt(normalizedEmail);
        return res.status(401).json({ message: "Invalid email or password" });
      }

      clearAttempts(normalizedEmail);

      const profile = await storage.getProfile(user.id);
      if (profile?.moderationStatus === "banned" || profile?.moderationStatus === "suspended") {
        return res.status(403).json({
          message: profile.moderationStatus === "banned"
            ? "This account has been removed for violating our terms."
            : "This account is temporarily suspended.",
        });
      }

      req.login(createSessionUser(user), (err: any) => {
        if (err) {
          console.error("[login] req.login failed:", err);
          return res.status(500).json({ message: "Login failed" });
        }
        recordSignIn(req, user.id, "password");
        res.json(sanitizeUser(user));
      });
    } catch (error) {
      console.error("Login error:", error);
      res.status(500).json({ message: "Failed to log in" });
    }
  });

  // Always the same generic response regardless of whether the email is
  // registered, or the send actually succeeded — never confirm/deny an email's
  // existence to an unauthenticated caller. The real outcome is only
  // observable by the person who controls that inbox.
  app.post("/api/auth/forgot-password", async (req, res) => {
    const GENERIC = { message: "If that email has an account, we've sent a reset link." };
    try {
      const { email } = req.body || {};
      if (typeof email !== "string" || !EMAIL_RE.test(email.trim())) {
        return res.status(400).json({ message: "Enter a valid email address" });
      }
      const normalizedEmail = email.trim().toLowerCase();
      if (!resetRequestAllowed(normalizedEmail)) {
        // Still generic — a 429 here would itself confirm the email exists
        // to an attacker probing which addresses are registered.
        return res.json(GENERIC);
      }

      const user = await authStorage.getUserByEmail(normalizedEmail);
      // An account with no password (made with Google) can choose one this way:
      // the link goes to the inbox that owns it.
      if (user) {
        const { raw, hash } = generateOpaqueToken();
        await authStorage.createPasswordResetToken(user.id, hash, new Date(Date.now() + PASSWORD_RESET_TOKEN_TTL_MS));
        const resetUrl = `${publicAppUrl()}/reset-password?token=${raw}`;
        if (resendConfigured()) {
          sendViaResend({
            to: normalizedEmail,
            subject: "Reset your Destira password",
            text: `Someone (hopefully you) asked to reset your Destira password.\n\n${resetUrl}\n\nThis link works once and expires in an hour. If you didn't ask for this, ignore this email — your password hasn't changed.`,
          }).catch((e) => console.error("[forgot-password] send failed:", e));
        } else {
          console.log(`[forgot-password] (no-op, RESEND_API_KEY not set) reset link for ${normalizedEmail}: ${resetUrl}`);
        }
      }
      res.json(GENERIC);
    } catch (error) {
      console.error("Forgot-password error:", error);
      // Even a server error stays generic on this endpoint.
      res.json(GENERIC);
    }
  });

  app.post("/api/auth/reset-password", async (req, res) => {
    try {
      const { token, password } = req.body || {};
      if (typeof token !== "string" || !token) {
        return res.status(400).json({ message: "Invalid or expired reset link" });
      }
      if (typeof password !== "string" || password.length < 8) {
        return res.status(400).json({ message: "Password must be at least 8 characters" });
      }
      if (password.length > PASSWORD_MAX) {
        return res.status(400).json({ message: `Keep your password under ${PASSWORD_MAX} characters` });
      }
      const row = await authStorage.usePasswordResetToken(hashOpaqueToken(token));
      if (!row) return res.status(400).json({ message: "Invalid or expired reset link" });
      const user = await authStorage.updateUser(row.userId, { passwordHash: await hashPassword(password) });
      // Whoever knew the old password is signed out, everywhere.
      await dropResetLinks(row.userId);
      await endMemberSessions(row.userId);
      if (user.email) {
        await markEmailProven(user.id, user.email);
        clearAttempts(user.email.toLowerCase());
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Reset-password error:", error);
      res.status(500).json({ message: "Failed to reset password" });
    }
  });

  // Sign in with a link instead of a password (Part H3, server/signup-test.ts).
  // Works for a new email (the account is made when the link is opened, so
  // nobody gets an account for an inbox they don't have) and for an existing
  // one, Google or password. Always the same answer, like forgot-password.
  app.post("/api/auth/email-link", async (req, res) => {
    const GENERIC: Record<string, unknown> = { message: "Check your email for a link to sign in." };
    try {
      const { email, signupArm } = req.body || {};
      if (typeof email !== "string" || !EMAIL_RE.test(email.trim())) {
        return res.status(400).json({ message: "Enter a valid email address" });
      }
      const normalizedEmail = email.trim().toLowerCase();
      if (!resetRequestAllowed(`link:${normalizedEmail}`)) return res.json(GENERIC);
      const raw = await createEmailLink(normalizedEmail, signupArm);
      const link = `${publicAppUrl()}/auth/email?token=${raw}`;
      if (resendConfigured()) {
        sendViaResend({
          to: normalizedEmail,
          subject: "Your Destira sign-in link",
          text: `Tap to sign in to Destira:\n\n${link}\n\nThis link works once and expires in 20 minutes. If you didn't ask for it, ignore this email.`,
        }).catch((e) => console.error("[email-link] send failed:", e));
      } else {
        console.log(`[email-link] (no-op, RESEND_API_KEY not set) sign-in link for ${normalizedEmail}: ${link}`);
        // Local development only: hand the link back so it can be tested.
        if (process.env.NODE_ENV !== "production") GENERIC.devLink = `/auth/email?token=${raw}`;
      }
      res.json(GENERIC);
    } catch (error) {
      console.error("Email-link error:", error);
      res.json(GENERIC);
    }
  });

  app.post("/api/auth/email-link/verify", async (req: any, res) => {
    try {
      const { token } = req.body || {};
      const claimed = typeof token === "string" ? await useEmailLink(token) : null;
      if (!claimed) return res.status(400).json({ message: "That link has expired or was already used. Ask for a new one." });

      let user = await authStorage.getUserByEmail(claimed.email);
      const isNewUser = !user;
      if (!user) {
        try {
          user = await authStorage.createUser({ email: claimed.email });
        } catch (err: any) {
          if (err?.code !== "23505") throw err;
          user = await authStorage.getUserByEmail(claimed.email);
        }
        if (!user) throw new Error("user missing after create");
        storage.startTrialSubscription(user.id).catch((err) => {
          console.error("[email-link] failed to start trial subscription:", err);
        });
      }
      user = await claimByInbox(user);

      const profile = await storage.getProfile(user.id);
      if (profile?.moderationStatus === "banned" || profile?.moderationStatus === "suspended") {
        return res.status(403).json({
          message: profile.moderationStatus === "banned"
            ? "This account has been removed for violating our terms."
            : "This account is temporarily suspended.",
        });
      }
      clearAttempts(claimed.email);

      req.login(createSessionUser(user), async (err: any) => {
        if (err) {
          console.error("[email-link] req.login failed:", err);
          return res.status(500).json({ message: "Couldn't sign you in. Try the link again." });
        }
        recordSignIn(req, user!.id, isNewUser ? "signup" : "email-link");
        if (isNewUser) {
          await attributeNewSignup(user!.id, req, res);
          await recordSignupArm(user!.id, claimed.signupArm).catch((e) => console.error("[email-link] arm:", e));
        }
        res.json({ ...sanitizeUser(user!), isNewUser });
      });
    } catch (error) {
      console.error("Email-link verify error:", error);
      res.status(500).json({ message: "Couldn't sign you in. Try the link again." });
    }
  });

  // Completes a Google sign-in: the client already ran Supabase's OAuth
  // flow and got a Supabase session back. Here we verify that session's
  // access token against Supabase (proves it's real, not just any string
  // the client sent), then create-or-link our own user record by email and
  // establish our own session cookie exactly like /login and /signup do.
  app.post("/api/auth/google-callback", async (req: any, res) => {
    try {
      const { access_token } = req.body || {};
      if (typeof access_token !== "string" || !access_token) {
        return res.status(400).json({ message: "Missing access token" });
      }
      if (!supabaseAuthClient) {
        return res.status(500).json({ message: "Google sign-in is not configured" });
      }

      const { data, error } = await supabaseAuthClient.auth.getUser(access_token);
      if (error || !data?.user?.email || !provenByGoogle(data.user)) {
        return res.status(401).json({ message: "Could not verify Google sign-in" });
      }

      const normalizedEmail = data.user.email.trim().toLowerCase();
      const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
      const fullName = typeof meta.full_name === "string" ? meta.full_name : typeof meta.name === "string" ? meta.name : "";
      const avatarUrl = typeof meta.avatar_url === "string" ? meta.avatar_url : typeof meta.picture === "string" ? meta.picture : undefined;

      let firstName: string | undefined;
      let lastName: string | undefined;
      if (fullName.trim()) {
        const parts = fullName.trim().split(/\s+/);
        firstName = parts.shift();
        lastName = parts.length ? parts.join(" ") : undefined;
      }

      let user = await authStorage.getUserByEmail(normalizedEmail);
      const isNewUser = !user;
      if (user) {
        if (avatarUrl && !user.profileImageUrl) {
          user = await authStorage.updateUser(user.id, { profileImageUrl: avatarUrl });
        }
      } else {
        user = await authStorage.createUser({
          email: normalizedEmail,
          firstName,
          lastName,
          profileImageUrl: avatarUrl,
        });
        storage.startTrialSubscription(user.id).catch((err) => {
          console.error("[google-callback] failed to start trial subscription:", err);
        });
      }
      user = await claimByInbox(user);

      const profile = await storage.getProfile(user.id);
      if (profile?.moderationStatus === "banned" || profile?.moderationStatus === "suspended") {
        return res.status(403).json({
          message: profile.moderationStatus === "banned"
            ? "This account has been removed for violating our terms."
            : "This account is temporarily suspended.",
        });
      }

      const isOnboarded = await checkIsOnboarded(user.id);

      req.login(createSessionUser(user), async (err: any) => {
        if (err) {
          console.error("[google-callback] req.login failed:", err);
          return res.status(500).json({ message: "Signed in with Google, but session setup failed." });
        }
        recordSignIn(req, user!.id, isNewUser ? "signup" : "google");
        // Google signups used to skip referral attribution entirely.
        if (isNewUser) await attributeNewSignup(user!.id, req, res);
        res.json({ ...sanitizeUser(user!), isOnboarded });
      });
    } catch (error) {
      console.error("Google callback error:", error);
      res.status(500).json({ message: "Google sign-in failed" });
    }
  });
}
