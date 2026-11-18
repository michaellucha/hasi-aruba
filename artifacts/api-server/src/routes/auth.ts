import { Router, type Request, type Response } from "express";
import { db, adminAccountsTable, providerAccountsTable, providerProfilesTable, customerAccountsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import { signToken, verifyToken, requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { logAudit } from "../lib/audit";
import { logger } from "../lib/logger";

const router = Router();

// ── Password helpers ──────────────────────────────────────────────────────────

function hashPassword(plain: string): string {
  const salt = process.env.PASSWORD_SALT ?? "hasi-aruba-salt";
  return createHash("sha256").update(`${salt}:${plain}`).digest("hex");
}

function verifyPassword(plain: string, hash: string): boolean {
  return hashPassword(plain) === hash;
}

// ── Google OAuth helpers ──────────────────────────────────────────────────────

function getGoogleConfig() {
  return {
    clientId: process.env.GOOGLE_CLIENT_ID ?? "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
    redirectUri:
      process.env.GOOGLE_REDIRECT_URI ??
      (process.env.REPLIT_DEV_DOMAIN
        ? `https://${process.env.REPLIT_DEV_DOMAIN}/api/auth/google/callback`
        : "http://localhost:8080/api/auth/google/callback"),
  };
}

// Fail closed: if SESSION_SECRET is absent Google OAuth is disabled at the
// route level (checked before any redirect).  Never use a predictable fallback.
const COOKIE_SECRET: string | null = process.env.SESSION_SECRET ?? null;
const OAUTH_COOKIE = "__oauth";

// ── Secure state cookie (CSRF + PKCE) ────────────────────────────────────────
// The OAuth state nonce + PKCE verifier are stored in a signed HttpOnly SameSite
// cookie.  This binds the callback to the initiating browser session, preventing
// login-CSRF attacks where an attacker tricks a victim into loading a callback URL.

interface OAuthCookieData {
  nonce: string;
  intent: "login" | "link";
  accountId?: string; // set for link flows
  codeVerifier: string;
  exp: number;
  flow?: "provider" | "customer"; // omitted = provider (backward compat)
}

function signCookieValue(data: OAuthCookieData): string {
  if (!COOKIE_SECRET) throw new Error("SESSION_SECRET required for OAuth cookie signing");
  const encoded = Buffer.from(JSON.stringify(data)).toString("base64url");
  const sig = createHmac("sha256", COOKIE_SECRET).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function parseCookieValue(raw: string): OAuthCookieData | null {
  if (!COOKIE_SECRET) return null;
  try {
    const dotIdx = raw.lastIndexOf(".");
    if (dotIdx < 0) return null;
    const encoded = raw.slice(0, dotIdx);
    const sigReceived = raw.slice(dotIdx + 1);
    const expected = createHmac("sha256", COOKIE_SECRET).update(encoded).digest("base64url");
    // Timing-safe comparison to prevent timing attacks
    const a = Buffer.from(sigReceived);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const data = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as OAuthCookieData;
    if (data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function setOAuthCookie(res: Response, data: OAuthCookieData): void {
  res.cookie(OAUTH_COOKIE, signCookieValue(data), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/auth/google",
    maxAge: 10 * 60 * 1000, // 10 minutes
  });
}

function clearOAuthCookie(res: Response): void {
  res.clearCookie(OAUTH_COOKIE, { path: "/api/auth/google" });
}

// ── One-time exchange code store ──────────────────────────────────────────────
// After a successful callback we issue a short-lived one-time code.  The
// frontend POSTs it to /api/auth/google/exchange to get the JWT.  This prevents
// long-lived JWTs from appearing in browser history, server logs, or referrers.

interface ExchangeEntry {
  token: string;
  isNew: boolean;
  name: string;
  email: string;
  exp: number;
}
const exchangeStore = new Map<string, ExchangeEntry>();

function createExchangeCode(entry: Omit<ExchangeEntry, "exp">): string {
  const code = randomBytes(32).toString("hex");
  exchangeStore.set(code, { ...entry, exp: Date.now() + 90_000 }); // 90 s
  return code;
}

function consumeExchangeCode(code: string): ExchangeEntry | null {
  const entry = exchangeStore.get(code);
  exchangeStore.delete(code);
  if (!entry || entry.exp < Date.now()) return null;
  return entry;
}

// Periodically clean up expired exchange codes
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of exchangeStore) {
    if (v.exp < now) exchangeStore.delete(k);
  }
}, 60_000);

// ── Link-nonce store ──────────────────────────────────────────────────────────
// When a provider wants to link Google from their profile, the frontend first
// POSTs to /api/auth/google/link-init (authenticated).  The server stores a
// short-lived nonce → accountId mapping and returns a redirect URL.  The
// frontend does a full-page redirect to that URL.  No bearer token ever appears
// in a URL.

interface LinkNonceEntry {
  accountId: string;
  exp: number;
}
const linkNonceStore = new Map<string, LinkNonceEntry>();

function createLinkNonce(accountId: string): string {
  const nonce = randomBytes(24).toString("hex");
  linkNonceStore.set(nonce, { accountId, exp: Date.now() + 10 * 60_000 });
  return nonce;
}

function consumeLinkNonce(nonce: string): string | null {
  const entry = linkNonceStore.get(nonce);
  linkNonceStore.delete(nonce);
  if (!entry || entry.exp < Date.now()) return null;
  return entry.accountId;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of linkNonceStore) {
    if (v.exp < now) linkNonceStore.delete(k);
  }
}, 60_000);

// ── Rate limiter for Google OAuth endpoints ───────────────────────────────────

const googleRateMap = new Map<string, { count: number; reset: number }>();
function checkGoogleRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = googleRateMap.get(ip);
  if (!entry || entry.reset < now) {
    googleRateMap.set(ip, { count: 1, reset: now + 15 * 60_000 });
    return true;
  }
  if (entry.count >= 10) return false;
  entry.count++;
  return true;
}

// ── Google token exchange ─────────────────────────────────────────────────────

async function exchangeGoogleCode(
  code: string,
  codeVerifier: string
): Promise<{ sub: string; email: string; name: string; emailVerified: boolean } | null> {
  const { clientId, clientSecret, redirectUri } = getGoogleConfig();
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: codeVerifier, // PKCE
      }),
    });
    if (!tokenRes.ok) {
      const errBody = await tokenRes.text().catch(() => "");
  logger.warn({ status: tokenRes.status, body: errBody.slice(0, 300) }, "Google token exchange failed");
      return null;
    }
    const tokenData = (await tokenRes.json()) as { id_token?: string };
    if (!tokenData.id_token) { logger.warn("Google token response missing id_token"); return null; }

    // The ID token came directly from Google's token endpoint over HTTPS,
  // so decoding its payload locally is safe (no extra network call).
  const parts = String(tokenData.id_token).split('.');
  if (parts.length < 2 || !parts[1]) {
    logger.warn('Google id_token missing payload segment');
    return null;
  }
  let info: { aud?: string; sub?: string; email?: string; name?: string; email_verified?: string | boolean } | null = null;
  try {
    info = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch (err) {
    logger.warn({ err: String(err) }, 'Google id_token payload decode failed');
    return null;
  }
  if (!info) { logger.warn('Google id_token payload empty'); return null; }
  if (info.aud !== clientId) {
      logger.warn({ aud: info.aud, expected: clientId }, "Google ID token audience mismatch");
      return null;
    }
    if (!info.sub || !info.email) { logger.warn({ hasSub: !!info.sub, hasEmail: !!info.email }, "Google tokeninfo missing sub or email"); return null; }
    return {
      sub: info.sub,
      email: info.email,
      name: info.name ?? info.email.split("@")[0],
      emailVerified: info.email_verified === "true" || info.email_verified === true,
    };
  } catch (err) {
    logger.error({ err }, "Google code exchange error");
    return null;
  }
}

// ── Frontend base URL ─────────────────────────────────────────────────────────

function frontendBase(): string {
  if (process.env.HASI_PUBLIC_URL) return process.env.HASI_PUBLIC_URL;
  if (process.env.REPLIT_DEV_DOMAIN) return `https://${process.env.REPLIT_DEV_DOMAIN}`;
  return "http://localhost:3000";
}

// ═══════════════════════════════════════════════════════════════════════════════
// Routes
// ═══════════════════════════════════════════════════════════════════════════════

// ── Auth config (public) ──────────────────────────────────────────────────────

// GET /api/auth/config
router.get("/config", async (_req, res) => {
  // The Hasi WhatsApp number, for "Continue with WhatsApp" on the customer sign-in page
  // (only when WhatsApp is connected and a real number is set in admin settings).
  let whatsappNumber: string | null = null;
  try {
    const { whatsappEnabled } = await import("../lib/whatsapp/config");
    if (whatsappEnabled()) {
      const { platformSettingsTable } = await import("@workspace/db");
      const [s] = await db.select({ n: platformSettingsTable.hasiWhatsappNumber }).from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1);
      const digits = String(s?.n ?? "").replace(/\D/g, "");
      if (digits && digits !== "2975000000") whatsappNumber = digits;
    }
  } catch { /* the page then simply has no WhatsApp button */ }
  res.json({ googleEnabled: !!process.env.GOOGLE_CLIENT_ID, whatsappNumber });
});

// ── Standard login ────────────────────────────────────────────────────────────

// POST /api/auth/login
router.post("/login", async (req, res) => {
  const { email, password, role } = req.body as {
    email: string;
    password: string;
    role?: "admin" | "provider";
  };

  if (!email || !password) {
    res.status(400).json({ error: "Email and password required" });
    return;
  }

  const targetRole = role === "admin" ? "admin" : "provider";

  if (targetRole === "admin") {
    const [admin] = await db
      .select()
      .from(adminAccountsTable)
      .where(eq(adminAccountsTable.email, email.toLowerCase()))
      .limit(1);
    if (!admin || !verifyPassword(password, admin.passwordHash)) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }
    if (!admin.isActive) {
      res.status(403).json({ error: "Account suspended" });
      return;
    }
    const token = signToken({ sub: admin.id, role: admin.role as "admin" | "staff", email: admin.email });
    res.json({ token, role: admin.role, name: admin.name });
    return;
  }

  // Provider login
  const [account] = await db
    .select()
    .from(providerAccountsTable)
    .where(eq(providerAccountsTable.email, email.toLowerCase()))
    .limit(1);

  if (!account) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }
  if (!account.hasPassword || !account.passwordHash) {
    res.status(401).json({
      error: "This account uses Google sign-in. Please use 'Continue with Google' to log in.",
    });
    return;
  }
  if (!verifyPassword(password, account.passwordHash)) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  const [profile] = await db
    .select()
    .from(providerProfilesTable)
    .where(eq(providerProfilesTable.accountId, account.id))
    .limit(1);
  const token = signToken({
    sub: account.id,
    role: "provider",
    email: account.email,
    providerId: profile?.id,
  });
  res.json({ token, role: "provider", displayName: profile?.displayName, providerId: profile?.id });
});

// POST /api/auth/register
router.post("/register", async (req, res) => {
  const { email, password, displayName } = req.body as {
    email: string;
    password: string;
    displayName: string;
  };

  if (!email || !password || !displayName) {
    res.status(400).json({ error: "Email, password, and display name required" });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters" });
    return;
  }

  const existing = await db
    .select()
    .from(providerAccountsTable)
    .where(eq(providerAccountsTable.email, email.toLowerCase()))
    .limit(1);
  if (existing.length > 0) {
    res.status(409).json({ error: "Email already registered" });
    return;
  }

  const { generateId } = await import("../lib/tokens");
  const accountId = generateId();
  const profileId = generateId();

  await db.insert(providerAccountsTable).values({
    id: accountId,
    email: email.toLowerCase(),
    passwordHash: hashPassword(password),
    hasPassword: true,
  });

  await db.insert(providerProfilesTable).values({
    id: profileId,
    accountId,
    displayName,
    status: "application_incomplete",
  });

  const token = signToken({
    sub: accountId,
    role: "provider",
    email: email.toLowerCase(),
    providerId: profileId,
  });
  res.status(201).json({ token, role: "provider", providerId: profileId });
});

// POST /api/auth/change-password
// - Google-only accounts (hasPassword=false): currentPassword may be omitted;
//   sets an initial password so the provider can later disconnect Google.
// - Accounts with an existing password: currentPassword is required and verified.
router.post("/change-password", requireAuth("provider"), async (req, res) => {
  const auth = (req as AuthenticatedRequest).auth;
  const { currentPassword, newPassword } = req.body as {
    currentPassword?: string;
    newPassword?: string;
  };

  if (!newPassword || newPassword.length < 8) {
    res.status(400).json({ error: "New password must be at least 8 characters" });
    return;
  }

  const [account] = await db
    .select()
    .from(providerAccountsTable)
    .where(eq(providerAccountsTable.id, auth.sub))
    .limit(1);

  if (!account) {
    res.status(404).json({ error: "Account not found" });
    return;
  }

  // If they already have a password, verify the current one before changing.
  if (account.hasPassword) {
    if (!currentPassword) {
      res.status(400).json({ error: "Current password is required" });
      return;
    }
    if (!account.passwordHash || !verifyPassword(currentPassword, account.passwordHash)) {
      res.status(401).json({ error: "Current password is incorrect" });
      return;
    }
  }

  await db
    .update(providerAccountsTable)
    .set({ passwordHash: hashPassword(newPassword), hasPassword: true })
    .where(eq(providerAccountsTable.id, auth.sub));

  await logAudit({
    actor: account.email,
    actorRole: "provider",
    action: account.hasPassword ? "password_changed" : "password_set",
    entityType: "provider_account",
    entityId: auth.sub,
    description: account.hasPassword ? "Provider changed their password" : "Provider set a password (Google-only account)",
  });

  res.json({ success: true });
});

// ── Password reset (forgot password) ─────────────────────────────────────────

// POST /api/auth/forgot-password
// Accepts an email address and sends a password reset link.
// Always returns 200 so email enumeration is not possible.
router.post("/forgot-password", async (req, res) => {
  const { email } = req.body as { email?: string };
  if (!email || typeof email !== "string") {
    res.status(400).json({ error: "Email is required" });
    return;
  }

  const normalised = email.toLowerCase().trim();
  const [account] = await db
    .select()
    .from(providerAccountsTable)
    .where(eq(providerAccountsTable.email, normalised))
    .limit(1);

  // Respond 200 regardless — never reveal whether the email exists
  if (!account || !account.hasPassword) {
    res.json({ sent: true });
    return;
  }

  // Generate a cryptographically secure token (32 bytes → 64 hex chars)
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

  await db
    .update(providerAccountsTable)
    .set({ passwordResetToken: token, passwordResetExpiresAt: expiresAt })
    .where(eq(providerAccountsTable.id, account.id));

  // Send email (fire-and-forget — do not expose send errors to caller)
  const { sendEmail, passwordResetEmail } = await import("../lib/email");
  const [profile] = await db
    .select({ preferredLanguage: providerAccountsTable.preferredLanguage })
    .from(providerAccountsTable)
    .where(eq(providerAccountsTable.id, account.id))
    .limit(1);
  const lang = (profile?.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
  const publicUrl = process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com";
  const resetUrl = `${publicUrl}/provider/reset-password?token=${token}`;
  const html = passwordResetEmail(lang, resetUrl);

  sendEmail({
    to: account.email,
    subject: lang === "es" ? "Restablecer contraseña — Hasi Aruba" : "Reset your password — Hasi Aruba",
    html,
    retry: false, // a 1-hour link: never retried hours later from the outbox
  }).catch(() => {}); // non-fatal

  await logAudit({
    actor: account.email,
    actorRole: "provider",
    action: "password_reset_requested",
    entityType: "provider_account",
    entityId: account.id,
    description: "Password reset token issued",
  });

  res.json({ sent: true });
});

// POST /api/auth/reset-password
// Accepts the reset token and a new password.
router.post("/reset-password", async (req, res) => {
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
    .from(providerAccountsTable)
    .where(eq(providerAccountsTable.passwordResetToken, token))
    .limit(1);

  if (!account || !account.passwordResetExpiresAt || account.passwordResetExpiresAt < new Date()) {
    res.status(400).json({ error: "This reset link is invalid or has expired. Please request a new one." });
    return;
  }

  await db
    .update(providerAccountsTable)
    .set({
      passwordHash: hashPassword(password),
      hasPassword: true,
      passwordResetToken: null,
      passwordResetExpiresAt: null,
    })
    .where(eq(providerAccountsTable.id, account.id));

  await logAudit({
    actor: account.email,
    actorRole: "provider",
    action: "password_reset_completed",
    entityType: "provider_account",
    entityId: account.id,
    description: "Password reset successfully via email token",
  });

  res.json({ success: true });
});

// ── Google OAuth ──────────────────────────────────────────────────────────────

// GET /api/auth/google — initiate login OAuth flow
// Sets an HttpOnly SameSite=Lax cookie containing the state nonce + PKCE
// verifier, then redirects to Google.  No authentication required here;
// the linking variant goes through /api/auth/google/link-init first.
router.get("/google", (req, res) => {
  const { clientId } = getGoogleConfig();
  if (!clientId || !COOKIE_SECRET) {
    // Fail closed: Google OAuth requires both GOOGLE_CLIENT_ID and SESSION_SECRET
    res.status(503).json({ error: "Google OAuth not configured" });
    return;
  }

  // Link flows pass a server-side link nonce (never a bearer token in the URL)
  const linkNonceParam = (req.query.ln as string) ?? "";
  let intent: "login" | "link" = "login";
  let accountId: string | undefined;

  if (linkNonceParam) {
    const resolved = consumeLinkNonce(linkNonceParam);
    if (!resolved) {
      // Nonce expired or invalid — send back to profile with error
      res.redirect(`${frontendBase()}/provider/profile?error=link_expired`);
      return;
    }
    intent = "link";
    accountId = resolved;
  }

  const nonce = randomBytes(32).toString("hex");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");

  setOAuthCookie(res, {
    nonce,
    intent,
    accountId,
    codeVerifier,
    exp: Date.now() + 10 * 60_000,
  });

  const { redirectUri } = getGoogleConfig();
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", nonce);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("access_type", "online");
  authUrl.searchParams.set("prompt", "select_account");

  res.redirect(authUrl.toString());
});

// POST /api/auth/google/link-init — authenticated: create a link nonce and
// return the URL to redirect to.  The bearer token never touches a URL.
router.post("/google/link-init", requireAuth("provider"), (req, res) => {
  const { clientId } = getGoogleConfig();
  if (!clientId || !COOKIE_SECRET) {
    res.status(503).json({ error: "Google OAuth not configured" });
    return;
  }
  const auth = (req as AuthenticatedRequest).auth;
  const linkNonce = createLinkNonce(auth.sub);
  res.json({ redirectUrl: `/api/auth/google?ln=${linkNonce}` });
});

// GET /api/auth/google/callback — handle OAuth callback
router.get("/google/callback", async (req, res) => {
  const ip = (req.ip ?? "unknown").replace(/^::ffff:/, "");
  if (!checkGoogleRateLimit(ip)) {
    res.status(429).send("Too many requests. Please try again later.");
    return;
  }

  const base = frontendBase();
  const { code, state, error } = req.query as { code?: string; state?: string; error?: string };

  // Always clear the cookie whether we succeed or fail
  clearOAuthCookie(res);

  if (error || !code || !state) {
    res.redirect(`${base}/provider/login?error=google_cancelled`);
    return;
  }

  // Validate cookie (session-bound state)
  const rawCookie = (req.cookies as Record<string, string>)[OAUTH_COOKIE];
  if (!rawCookie) {
    res.redirect(`${base}/provider/login?error=invalid_state`);
    return;
  }
  const cookieData = parseCookieValue(rawCookie);
  if (!cookieData || cookieData.nonce !== state) {
    res.redirect(`${base}/provider/login?error=invalid_state`);
    return;
  }

  // Exchange auth code with PKCE verifier
  const googleUser = await exchangeGoogleCode(code, cookieData.codeVerifier);
  if (!googleUser) {
    res.redirect(`${base}/provider/login?error=google_failed`);
    return;
  }

  // ── Link intent ────────────────────────────────────────────────────────────
  if (cookieData.intent === "link") {
    const accountId = cookieData.accountId;
    if (!accountId) {
      res.redirect(`${base}/provider/login?error=invalid_state`);
      return;
    }

    const [account] = await db
      .select()
      .from(providerAccountsTable)
      .where(eq(providerAccountsTable.id, accountId))
      .limit(1);
    if (!account) {
      res.redirect(`${base}/provider/login?error=account_not_found`);
      return;
    }

    // Ensure this Google sub isn't already linked to a different account
    const [alreadyLinked] = await db
      .select()
      .from(providerAccountsTable)
      .where(eq(providerAccountsTable.googleId, googleUser.sub))
      .limit(1);
    if (alreadyLinked && alreadyLinked.id !== accountId) {
      res.redirect(`${base}/provider/profile?error=google_already_linked`);
      return;
    }

    await db
      .update(providerAccountsTable)
      .set({ googleId: googleUser.sub })
      .where(eq(providerAccountsTable.id, accountId));

    await logAudit({
      actor: account.email,
      actorRole: "provider",
      action: "google_linked",
      entityType: "provider_account",
      entityId: accountId,
      description: `Google account linked (${googleUser.email})`,
    });

    res.redirect(`${base}/provider/profile?success=google_linked`);
    return;
  }

  // ── Login intent ───────────────────────────────────────────────────────────

  // ── Customer Google flow ──────────────────────────────────────────────────
  if (cookieData.flow === "customer") {
    const { generateId } = await import("../lib/tokens");
    // 1a. Existing customer with this Google sub
    const [custByGoogleId] = await db
      .select()
      .from(customerAccountsTable)
      .where(eq(customerAccountsTable.googleId, googleUser.sub))
      .limit(1);
    if (custByGoogleId) {
      const token = signToken({ sub: custByGoogleId.id, role: "customer", email: custByGoogleId.email ?? "" });
      const xcode = createExchangeCode({ token, isNew: false, name: custByGoogleId.name, email: custByGoogleId.email ?? "" });
      res.redirect(`${base}/account/google-callback?xcode=${xcode}`);
      return;
    }
    // 1b. Email already registered → link Google and log in
    const [custByEmail] = await db
      .select()
      .from(customerAccountsTable)
      .where(eq(customerAccountsTable.email, googleUser.email.toLowerCase()))
      .limit(1);
    if (custByEmail) {
      await db.update(customerAccountsTable).set({ googleId: googleUser.sub }).where(eq(customerAccountsTable.id, custByEmail.id));
      const token = signToken({ sub: custByEmail.id, role: "customer", email: custByEmail.email ?? "" });
      const xcode = createExchangeCode({ token, isNew: false, name: custByEmail.name, email: custByEmail.email ?? "" });
      res.redirect(`${base}/account/google-callback?xcode=${xcode}`);
      return;
    }
    // 1c. Brand-new customer via Google
    const accountId = generateId();
    await db.insert(customerAccountsTable).values({
      id: accountId,
      email: googleUser.email.toLowerCase(),
      hasPassword: false,
      googleId: googleUser.sub,
      name: googleUser.name,
    });
    const token = signToken({ sub: accountId, role: "customer", email: googleUser.email.toLowerCase() });
    const xcode = createExchangeCode({ token, isNew: true, name: googleUser.name, email: googleUser.email });
    res.redirect(`${base}/account/google-callback?xcode=${xcode}`);
    return;
  }

  // 1. Existing provider with this Google ID
  const [byGoogleId] = await db
    .select()
    .from(providerAccountsTable)
    .where(eq(providerAccountsTable.googleId, googleUser.sub))
    .limit(1);

  if (byGoogleId) {
    const [profile] = await db
      .select()
      .from(providerProfilesTable)
      .where(eq(providerProfilesTable.accountId, byGoogleId.id))
      .limit(1);

    const token = signToken({
      sub: byGoogleId.id,
      role: "provider",
      email: byGoogleId.email,
      providerId: profile?.id,
    });

    await logAudit({
      actor: byGoogleId.email,
      actorRole: "provider",
      action: "google_login",
      entityType: "provider_account",
      entityId: byGoogleId.id,
      description: "Provider logged in via Google",
    });

    const isNew = profile?.status === "application_incomplete";
    const xcode = createExchangeCode({
      token,
      isNew,
      name: profile?.displayName ?? googleUser.name,
      email: byGoogleId.email,
    });
    res.redirect(`${base}/provider/google-callback?xcode=${xcode}`);
    return;
  }

  // 2. Email conflict — already registered via password
  const [byEmail] = await db
    .select()
    .from(providerAccountsTable)
    .where(eq(providerAccountsTable.email, googleUser.email.toLowerCase()))
    .limit(1);

  if (byEmail) {
    res.redirect(`${base}/provider/login?error=email_exists`);
    return;
  }

  // 3. Brand-new provider via Google
  const { generateId } = await import("../lib/tokens");
  const accountId = generateId();
  const profileId = generateId();

  await db.insert(providerAccountsTable).values({
    id: accountId,
    email: googleUser.email.toLowerCase(),
    passwordHash: null,
    hasPassword: false,
    googleId: googleUser.sub,
    preferredLanguage: "en",
  });

  await db.insert(providerProfilesTable).values({
    id: profileId,
    accountId,
    displayName: googleUser.name,
    status: "application_incomplete",
  });

  const token = signToken({
    sub: accountId,
    role: "provider",
    email: googleUser.email.toLowerCase(),
    providerId: profileId,
  });

  await logAudit({
    actor: googleUser.email,
    actorRole: "provider",
    action: "google_register",
    entityType: "provider_account",
    entityId: accountId,
    description: `New provider registered via Google: ${googleUser.name}`,
  });

  const xcode = createExchangeCode({
    token,
    isNew: true,
    name: googleUser.name,
    email: googleUser.email,
  });
  res.redirect(`${base}/provider/google-callback?xcode=${xcode}`);
});

// POST /api/auth/google/exchange — consume one-time exchange code, return JWT
// The exchange code is short-lived (90 s) and single-use.  The JWT is only
// ever delivered in a JSON response body, never in a URL.
router.post("/google/exchange", (req, res) => {
  const { code } = req.body as { code?: string };
  if (!code) {
    res.status(400).json({ error: "Exchange code required" });
    return;
  }
  const entry = consumeExchangeCode(code);
  if (!entry) {
    res.status(401).json({ error: "Invalid or expired exchange code" });
    return;
  }
  res.json({ token: entry.token, isNew: entry.isNew, name: entry.name, email: entry.email });
});

// GET /api/auth/google/status — Google connection info for authenticated provider
router.get("/google/status", requireAuth("provider"), async (req, res) => {
  const auth = (req as AuthenticatedRequest).auth;
  const [account] = await db
    .select()
    .from(providerAccountsTable)
    .where(eq(providerAccountsTable.id, auth.sub))
    .limit(1);
  if (!account) {
    res.status(404).json({ error: "Account not found" });
    return;
  }
  res.json({
    googleConnected: !!account.googleId,
    hasPassword: account.hasPassword,
    canDisconnect: account.hasPassword,
  });
});

// DELETE /api/auth/google/unlink — unlink Google from existing account
router.delete("/google/unlink", requireAuth("provider"), async (req, res) => {
  const auth = (req as AuthenticatedRequest).auth;
  const [account] = await db
    .select()
    .from(providerAccountsTable)
    .where(eq(providerAccountsTable.id, auth.sub))
    .limit(1);
  if (!account) {
    res.status(404).json({ error: "Account not found" });
    return;
  }
  if (!account.googleId) {
    res.status(400).json({ error: "Google is not connected to this account" });
    return;
  }
  if (!account.hasPassword) {
    res.status(400).json({
      error: "Cannot disconnect Google — no password is set. Please set a password first.",
    });
    return;
  }
  await db
    .update(providerAccountsTable)
    .set({ googleId: null })
    .where(eq(providerAccountsTable.id, auth.sub));

  await logAudit({
    actor: account.email,
    actorRole: "provider",
    action: "google_unlinked",
    entityType: "provider_account",
    entityId: auth.sub,
    description: "Google account disconnected",
  });

  res.json({ success: true });
});

// ── Customer register / login ─────────────────────────────────────────────────

// POST /api/auth/customer/register
router.post("/customer/register", async (req, res) => {
  const { name, email, password } = req.body as { name?: string; email?: string; password?: string };
  if (!name?.trim() || !email || !password) {
    res.status(400).json({ error: "Name, email, and password are required" }); return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters" }); return;
  }

  const normalised = email.toLowerCase().trim();
  const existing = await db
    .select({ id: customerAccountsTable.id })
    .from(customerAccountsTable)
    .where(eq(customerAccountsTable.email, normalised))
    .limit(1);
  if (existing.length > 0) {
    res.status(409).json({ error: "An account with this email already exists" }); return;
  }

  const { generateId } = await import("../lib/tokens");
  const accountId = generateId();
  await db.insert(customerAccountsTable).values({
    id: accountId,
    email: normalised,
    passwordHash: hashPassword(password),
    hasPassword: true,
    name: name.trim().slice(0, 100),
  });

  const token = signToken({ sub: accountId, role: "customer", email: normalised });
  res.status(201).json({ token, name: name.trim(), email: normalised });
});

// POST /api/auth/customer/login
router.post("/customer/login", async (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email || !password) {
    res.status(400).json({ error: "Email and password are required" }); return;
  }

  const [account] = await db
    .select()
    .from(customerAccountsTable)
    .where(eq(customerAccountsTable.email, email.toLowerCase().trim()))
    .limit(1);

  if (!account) {
    res.status(401).json({ error: "Invalid email or password" }); return;
  }
  if (!account.hasPassword || !account.passwordHash) {
    res.status(401).json({ error: "This account uses Google sign-in. Please use 'Continue with Google'." }); return;
  }
  if (!verifyPassword(password, account.passwordHash)) {
    res.status(401).json({ error: "Invalid email or password" }); return;
  }

  const token = signToken({ sub: account.id, role: "customer", email: account.email ?? "" });
  res.json({ token, name: account.name, email: account.email });
});

// POST /api/auth/customer/whatsapp-link — open the account with the one-time link the Hasi bot
// sent into the customer's own WhatsApp chat. The token works once, for 15 minutes; it is used
// by this POST (from the page's script), so a link preview or scanner that only GETs the page
// cannot spend it.
router.post("/customer/whatsapp-link", async (req, res) => {
  const { token } = req.body as { token?: string };
  if (!token || typeof token !== "string") { res.status(400).json({ error: "token is required" }); return; }
  const { consumeLoginToken, displayPhone } = await import("../lib/customerPhone");
  const account = await consumeLoginToken(token.trim());
  if (!account) {
    res.status(401).json({ error: "This link has expired or was already used. Send \"account\" to Hasi on WhatsApp for a new one." });
    return;
  }
  await logAudit({
    actor: account.email ?? `whatsapp:${account.whatsappId ?? ""}`, actorRole: "customer", action: "customer_login_whatsapp_link",
    entityType: "customer", entityId: account.id, description: "Customer signed in with a one-time WhatsApp link",
  }).catch(() => {});
  const session = signToken({ sub: account.id, role: "customer", email: account.email ?? "" });
  res.json({ token: session, name: account.name, email: account.email, whatsapp: displayPhone(account.whatsappId) });
});

// GET /api/auth/customer/google — initiate Google OAuth for customer accounts
// Uses the same callback URI as the provider flow; flow="customer" in the
// signed cookie tells the callback to look up/create a customer account.
router.get("/customer/google", (req, res) => {
  const { clientId } = getGoogleConfig();
  if (!clientId || !COOKIE_SECRET) {
    res.status(503).json({ error: "Google OAuth not configured" }); return;
  }

  const nonce = randomBytes(32).toString("hex");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");

  setOAuthCookie(res, {
    nonce,
    intent: "login",
    codeVerifier,
    exp: Date.now() + 10 * 60_000,
    flow: "customer",
  });

  const { redirectUri } = getGoogleConfig();
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", nonce);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("access_type", "online");
  authUrl.searchParams.set("prompt", "select_account");

  res.redirect(authUrl.toString());
});

export default router;
