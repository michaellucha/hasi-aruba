/**
 * Org user authentication routes.
 * Mounted at /api/auth/org
 *
 * POST /api/auth/org/login            — email+password login for org_accounts
 * POST /api/auth/org/forgot-password  — send password reset link
 * POST /api/auth/org/reset-password   — consume reset token, set new password
 *
 * All three endpoints are rate-limited to prevent brute-force and reset-email abuse.
 * Passwords are hashed with bcrypt (cost factor 12) — never SHA-256.
 */
import { Router } from "express";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import { db, orgAccountsTable, directClientOrganizationsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { randomBytes } from "crypto";
import { signToken } from "../lib/auth";
import { logAudit } from "../lib/audit";
import { logger } from "../lib/logger";

const router = Router();

// ── Password helpers using bcrypt (cost 12) ───────────────────────────────────

const BCRYPT_ROUNDS = 12;

export async function hashOrgPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export async function verifyOrgPassword(plain: string, hash: string): Promise<boolean> {
  // Detect legacy SHA-256 hashes (64-char hex) so existing passwords still work
  // after migration. New passwords are always bcrypt.
  if (/^[0-9a-f]{64}$/.test(hash)) {
    // Legacy path: fall through to SHA-256 check via the existing env-salt scheme
    const { createHash } = await import("crypto");
    const salt = process.env.PASSWORD_SALT ?? "hasi-aruba-salt";
    const legacyHash = createHash("sha256").update(`${salt}:${plain}`).digest("hex");
    return legacyHash === hash;
  }
  return bcrypt.compare(plain, hash);
}

// ── Rate limiters ─────────────────────────────────────────────────────────────

/**
 * Login: 10 attempts per 15 minutes per IP.
 * Intentionally strict to limit credential stuffing / brute force.
 */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many login attempts. Please try again later." },
});

/**
 * Forgot-password: 5 emails per hour per IP.
 * Prevents reset-email flooding.
 */
const forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many password reset requests. Please try again later." },
});

/**
 * Reset-password: 10 attempts per 15 minutes per IP.
 * Prevents token guessing at scale.
 */
const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many password reset attempts. Please try again later." },
});

// ── POST /api/auth/org/login ──────────────────────────────────────────────────

router.post("/login", loginLimiter, async (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };

  if (!email || !password) {
    res.status(400).json({ error: "Email and password required" });
    return;
  }

  const normalised = email.toLowerCase().trim();

  const [account] = await db
    .select()
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.email, normalised))
    .limit(1);

  if (!account) {
    // Constant-time delay to prevent timing-based email enumeration
    await bcrypt.hash("dummy", BCRYPT_ROUNDS);
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  if (!account.isActive) {
    res.status(403).json({ error: "Account suspended" });
    return;
  }

  if (!account.hasPassword || !account.passwordHash) {
    res.status(401).json({ error: "No password set for this account. Please use the invite link." });
    return;
  }

  const valid = await verifyOrgPassword(password, account.passwordHash);
  if (!valid) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  // Opportunistically rehash legacy SHA-256 passwords to bcrypt on successful login
  if (/^[0-9a-f]{64}$/.test(account.passwordHash)) {
    const newHash = await hashOrgPassword(password);
    await db
      .update(orgAccountsTable)
      .set({ passwordHash: newHash })
      .where(eq(orgAccountsTable.id, account.id))
      .catch((err: unknown) => logger.warn({ err }, "Failed to rehash org password to bcrypt"));
  }

  // Fetch org name for the response
  const [org] = await db
    .select({ name: directClientOrganizationsTable.name })
    .from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, account.orgId))
    .limit(1);

  const token = signToken({
    sub: account.id,
    role: "org_user",
    email: account.email,
    orgId: account.orgId,
    orgRole: account.role,
  });

  res.json({
    token,
    role: "org_user",
    orgRole: account.role,
    orgId: account.orgId,
    orgName: org?.name ?? null,
    name: account.name,
  });
});

// ── POST /api/auth/org/forgot-password ────────────────────────────────────────
// Always returns 200 to prevent email enumeration.

router.post("/forgot-password", forgotPasswordLimiter, async (req, res) => {
  const { email } = req.body as { email?: string };
  if (!email || typeof email !== "string") {
    res.status(400).json({ error: "Email is required" });
    return;
  }

  const normalised = email.toLowerCase().trim();

  const [account] = await db
    .select()
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.email, normalised))
    .limit(1);

  // Respond 200 regardless — never reveal whether the email exists
  if (!account || !account.hasPassword) {
    res.json({ sent: true });
    return;
  }

  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

  await db
    .update(orgAccountsTable)
    .set({ resetToken: token, resetTokenExpiresAt: expiresAt })
    .where(eq(orgAccountsTable.id, account.id));

  // Send email (fire-and-forget)
  const { sendEmail } = await import("../lib/email");
  const publicUrl = process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com";
  const resetUrl = `${publicUrl}/org/reset-password?token=${token}`;
  const html = `
    <p>Hello ${account.name},</p>
    <p>You requested a password reset for your Property Operations account. Click the link below to set a new password:</p>
    <p><a href="${resetUrl}">${resetUrl}</a></p>
    <p>This link expires in 1 hour.</p>
    <p>If you did not request this, you can safely ignore this email.</p>
    <p>— Hasi Aruba</p>
  `;

  sendEmail({
    to: account.email,
    subject: "Reset your password — Hasi Aruba Property Operations",
    html,
    retry: false, // a 1-hour link: never retried hours later from the outbox
  }).catch((err: unknown) => {
    logger.warn({ err }, "Failed to send org password reset email");
  });

  await logAudit({
    actor: account.email,
    actorRole: "org_user",
    action: "password_reset_requested",
    entityType: "org_account",
    entityId: account.id,
    description: "Org user password reset token issued",
  });

  res.json({ sent: true });
});

// ── POST /api/auth/org/reset-password ────────────────────────────────────────

router.post("/reset-password", resetPasswordLimiter, async (req, res) => {
  const { token, password } = req.body as { token?: string; password?: string };

  if (!token || typeof token !== "string") {
    res.status(400).json({ error: "Reset token is required" });
    return;
  }
  if (!password || password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters" });
    return;
  }

  const [account] = await db
    .select()
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.resetToken, token))
    .limit(1);

  if (!account || !account.resetTokenExpiresAt || account.resetTokenExpiresAt < new Date()) {
    res.status(400).json({ error: "This reset link is invalid or has expired. Please request a new one." });
    return;
  }

  const newHash = await hashOrgPassword(password);

  await db
    .update(orgAccountsTable)
    .set({
      passwordHash: newHash,
      hasPassword: true,
      resetToken: null,
      resetTokenExpiresAt: null,
    })
    .where(eq(orgAccountsTable.id, account.id));

  await logAudit({
    actor: account.email,
    actorRole: "org_user",
    action: "password_reset_completed",
    entityType: "org_account",
    entityId: account.id,
    description: "Org user password reset successfully via email token",
  });

  res.json({ success: true });
});

export default router;
