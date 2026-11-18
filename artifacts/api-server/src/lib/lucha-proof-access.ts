import { createHash, createHmac, randomInt, randomBytes, timingSafeEqual } from "crypto";
import { Router, type Request, type Response } from "express";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import {
  db,
  luchaProofChallengesTable,
  luchaProofSessionsTable,
} from "@workspace/db";
import { extractBearerToken, verifyToken } from "./auth";
import { generateId } from "./tokens";
import { logAudit } from "./audit";
import { buildEmail, sendEmail } from "./email";

const COOKIE_NAME = "hasi_lucha_proof_session";
const CODE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const MAX_EMAIL_REQUESTS_PER_HOUR = 3;
const MAX_IP_REQUESTS_PER_HOUR = 12;
const PROOF_ACCESS_SECRET: string = (() => {
  const secret = process.env.SESSION_SECRET ?? process.env.JWT_SECRET;
  if (!secret) throw new Error("SESSION_SECRET or JWT_SECRET is required for Lucha proof access");
  return secret;
})();

function hashValue(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function codeVerifier(code: string): string {
  return createHmac("sha256", PROOF_ACCESS_SECRET).update(`lucha-proof-code:${code}`).digest("hex");
}

function requestIpHash(req: Request): string {
  return createHmac("sha256", PROOF_ACCESS_SECRET).update(req.ip ?? "unknown").digest("hex");
}

function normalizeLuchaEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return /^[^\s@]+@luchaaruba\.com$/.test(email) ? email : null;
}

function isValidCode(value: unknown): value is string {
  return typeof value === "string" && /^\d{6}$/.test(value);
}

function isSameOriginRequest(req: Request): boolean {
  const origin = req.get("origin");
  // Non-browser clients (such as an API integration) do not send Origin. Browser
  // requests with an Origin must match this host or the configured public app.
  if (!origin) return true;
  const host = req.get("host");
  const publicUrl = process.env.PUBLIC_APP_URL?.replace(/\/$/, "");
  return origin === `https://${host}`
    || origin === `http://${host}`
    || origin === publicUrl;
}

function codeEmailHtml(code: string): string {
  return buildEmail(
    "en",
    "Proof access code",
    `<h2>Your Hasi Aruba proof access code</h2>
     <p>Use this one-time code to view Lucha service proof:</p>
     <p style="font-size:28px;font-weight:700;letter-spacing:8px;margin:20px 0">${code}</p>
     <p>This code expires in 10 minutes and can only be used once. If you did not request it, you can ignore this email.</p>`,
  );
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/proof",
    maxAge: SESSION_TTL_MS,
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/proof",
  });
}

async function getVerifiedSession(req: Request): Promise<{ id: string; email: string } | null> {
  const rawToken = typeof req.cookies?.[COOKIE_NAME] === "string" ? req.cookies[COOKIE_NAME] : null;
  if (!rawToken || !/^[0-9a-f]{64}$/.test(rawToken)) return null;
  const [session] = await db
    .select({ id: luchaProofSessionsTable.id, email: luchaProofSessionsTable.email })
    .from(luchaProofSessionsTable)
    .where(and(
      eq(luchaProofSessionsTable.tokenHash, hashValue(rawToken)),
      isNull(luchaProofSessionsTable.revokedAt),
      gte(luchaProofSessionsTable.expiresAt, new Date()),
    ))
    .limit(1);
  return session ?? null;
}

export interface LuchaProofAssignment {
  luchaPropertyId: string | null;
  assignedProviderId: string | null;
}

/**
 * Enforces Lucha proof privacy before metadata, notes, media, provider details,
 * or PDFs are read. A provider must be assigned to every requested assignment.
 */
export async function authorizeProofAssignments(
  req: Request,
  res: Response,
  assignments: LuchaProofAssignment[],
): Promise<"public" | "lucha-session" | "provider" | null> {
  const luchaAssignments = assignments.filter(a => a.luchaPropertyId);
  if (luchaAssignments.length === 0) return "public";

  const bearer = extractBearerToken(req);
  const provider = bearer ? verifyToken(bearer) : null;
  if (provider?.role === "provider" && provider.providerId) {
    if (luchaAssignments.every(a => a.assignedProviderId === provider.providerId)) {
      return "provider";
    }
    res.status(403).json({ error: "This provider is not assigned to this proof" });
    return null;
  }

  const session = await getVerifiedSession(req);
  if (session) return "lucha-session";

  res.status(401).json({
    error: "Lucha verification required",
    code: "lucha_verification_required",
  });
  return null;
}

export const luchaProofAccessRouter = Router();

// Send only to Lucha addresses and always return the same response to avoid
// disclosing who is eligible to view proof links.
luchaProofAccessRouter.post("/request-code", async (req, res): Promise<void> => {
  if (!isSameOriginRequest(req)) {
    res.status(403).json({ error: "Invalid request origin" });
    return;
  }
  const email = normalizeLuchaEmail(req.body?.email);
  if (!email) {
    res.json({ sent: true });
    return;
  }

  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const ipHash = requestIpHash(req);
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const challengeId = generateId();
  const rateLimited = await db.transaction(async (tx) => {
    // Serialize on both keys so concurrent requests cannot overrun either rate
    // limit between a count and its corresponding insert.
    for (const lockKey of [`email:${email}`, `ip:${ipHash}`].sort()) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`lucha-proof:${lockKey}`}))`);
    }
    const [[emailCount], [ipCount]] = await Promise.all([
      tx.select({ value: sql<number>`count(*)` }).from(luchaProofChallengesTable)
        .where(and(eq(luchaProofChallengesTable.email, email), gte(luchaProofChallengesTable.createdAt, hourAgo))),
      tx.select({ value: sql<number>`count(*)` }).from(luchaProofChallengesTable)
        .where(and(eq(luchaProofChallengesTable.requestIpHash, ipHash), gte(luchaProofChallengesTable.createdAt, hourAgo))),
    ]);
    if (Number(emailCount?.value ?? 0) >= MAX_EMAIL_REQUESTS_PER_HOUR
        || Number(ipCount?.value ?? 0) >= MAX_IP_REQUESTS_PER_HOUR) {
      return true;
    }
    const now = new Date();
    await tx.update(luchaProofChallengesTable)
      .set({ expiresAt: now })
      .where(and(
        eq(luchaProofChallengesTable.email, email),
        isNull(luchaProofChallengesTable.consumedAt),
        gte(luchaProofChallengesTable.expiresAt, now),
      ));
    await tx.insert(luchaProofChallengesTable).values({
      id: challengeId,
      email,
      codeHash: codeVerifier(code),
      requestIpHash: ipHash,
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
    });
    return false;
  });
  if (rateLimited) {
    await logAudit({
      actor: email,
      actorRole: "lucha_proof",
      action: "proof_code_rate_limited",
      entityType: "lucha_proof_access",
      description: "A Lucha proof verification code request was rate limited",
    });
    res.status(429).json({ sent: true, retryAfterSeconds: 3600 });
    return;
  }

  sendEmail({
    to: email,
    subject: "Your Hasi Aruba proof access code",
    html: codeEmailHtml(code),
    idempotencyKey: `lucha-proof-code:${challengeId}`,
    retry: false, // a short-lived code: never retried later from the outbox
  }).catch(() => {});
  await logAudit({
    actor: email,
    actorRole: "lucha_proof",
    action: "proof_code_requested",
    entityType: "lucha_proof_access",
    description: "A Lucha proof verification code was requested",
  });
  res.json({ sent: true });
});

luchaProofAccessRouter.post("/verify-code", async (req, res): Promise<void> => {
  if (!isSameOriginRequest(req)) {
    res.status(403).json({ error: "Invalid request origin" });
    return;
  }
  const email = normalizeLuchaEmail(req.body?.email);
  const code = req.body?.code;
  if (!email || !isValidCode(code)) {
    res.status(400).json({ error: "Enter a valid Lucha email address and six-digit code" });
    return;
  }

  const sessionToken = randomBytes(32).toString("hex");
  const verified = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`lucha-proof:email:${email}`}))`);
    const [challenge] = await tx
      .select()
      .from(luchaProofChallengesTable)
      .where(and(
        eq(luchaProofChallengesTable.email, email),
        isNull(luchaProofChallengesTable.consumedAt),
        gte(luchaProofChallengesTable.expiresAt, new Date()),
      ))
      .orderBy(desc(luchaProofChallengesTable.createdAt))
      .limit(1);
    const expected = challenge?.codeHash ?? codeVerifier("000000");
    const supplied = codeVerifier(code);
    const matches = timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(supplied, "hex"));
    if (!challenge || challenge.attemptCount >= MAX_CODE_ATTEMPTS || !matches) {
      if (challenge) {
        const nextAttempts = challenge.attemptCount + 1;
        await tx.update(luchaProofChallengesTable)
          .set({
            attemptCount: nextAttempts,
            consumedAt: nextAttempts >= MAX_CODE_ATTEMPTS ? new Date() : undefined,
          })
          .where(and(eq(luchaProofChallengesTable.id, challenge.id), isNull(luchaProofChallengesTable.consumedAt)));
      }
      return false;
    }
    const [consumed] = await tx.update(luchaProofChallengesTable)
      .set({ consumedAt: new Date() })
      .where(and(eq(luchaProofChallengesTable.id, challenge.id), isNull(luchaProofChallengesTable.consumedAt)))
      .returning({ id: luchaProofChallengesTable.id });
    if (!consumed) return false;
    await tx.insert(luchaProofSessionsTable).values({
      id: generateId(),
      tokenHash: hashValue(sessionToken),
      email,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    });
    return true;
  });
  if (!verified) {
    await logAudit({
      actor: email,
      actorRole: "lucha_proof",
      action: "proof_code_verification_failed",
      entityType: "lucha_proof_access",
      description: "A Lucha proof code verification failed",
    });
    res.status(400).json({ error: "That code is invalid or has expired" });
    return;
  }

  setSessionCookie(res, sessionToken);
  await logAudit({
    actor: email,
    actorRole: "lucha_proof",
    action: "proof_session_created",
    entityType: "lucha_proof_access",
    description: "A Lucha proof access session was created",
  });
  res.json({ verified: true });
});

luchaProofAccessRouter.get("/session", async (req, res): Promise<void> => {
  const session = await getVerifiedSession(req);
  res.json({ authenticated: !!session });
});

luchaProofAccessRouter.post("/sign-out", async (req, res): Promise<void> => {
  if (!isSameOriginRequest(req)) {
    res.status(403).json({ error: "Invalid request origin" });
    return;
  }
  const rawToken = typeof req.cookies?.[COOKIE_NAME] === "string" ? req.cookies[COOKIE_NAME] : null;
  if (rawToken && /^[0-9a-f]{64}$/.test(rawToken)) {
    await db.update(luchaProofSessionsTable)
      .set({ revokedAt: new Date(), revokedBy: "self" })
      .where(and(eq(luchaProofSessionsTable.tokenHash, hashValue(rawToken)), isNull(luchaProofSessionsTable.revokedAt)));
  }
  clearSessionCookie(res);
  res.json({ signedOut: true });
});

export async function revokeLuchaProofSessions(email: string, revokedBy: string): Promise<number> {
  const rows = await db.update(luchaProofSessionsTable)
    .set({ revokedAt: new Date(), revokedBy })
    .where(and(eq(luchaProofSessionsTable.email, email), isNull(luchaProofSessionsTable.revokedAt)))
    .returning({ id: luchaProofSessionsTable.id });
  return rows.length;
}