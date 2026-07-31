import { Router } from "express";
import { db, adminAccountsTable, providerAccountsTable, providerProfilesTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { createHash, randomBytes } from "crypto";
import { signToken } from "../lib/auth";
import { logger } from "../lib/logger";

const router = Router();

function hashPassword(plain: string): string {
  // SHA-256 with a fixed site salt — good enough for dev, use bcrypt in prod
  const salt = process.env.PASSWORD_SALT ?? "hasi-aruba-salt";
  return createHash("sha256").update(`${salt}:${plain}`).digest("hex");
}

function verifyPassword(plain: string, hash: string): boolean {
  return hashPassword(plain) === hash;
}

// POST /api/auth/login
router.post("/login", async (req, res) => {
  const { email, password, role } = req.body as { email: string; password: string; role?: "admin" | "provider" };

  if (!email || !password) {
    res.status(400).json({ error: "Email and password required" });
    return;
  }

  const targetRole = role === "admin" ? "admin" : "provider";

  if (targetRole === "admin") {
    const [admin] = await db.select().from(adminAccountsTable).where(eq(adminAccountsTable.email, email.toLowerCase())).limit(1);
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
  const [account] = await db.select().from(providerAccountsTable).where(eq(providerAccountsTable.email, email.toLowerCase())).limit(1);
  if (!account || !verifyPassword(password, account.passwordHash)) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }
  const [profile] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.accountId, account.id)).limit(1);
  const token = signToken({ sub: account.id, role: "provider", email: account.email, providerId: profile?.id });
  res.json({ token, role: "provider", displayName: profile?.displayName, providerId: profile?.id });
});

// POST /api/auth/register (provider registration)
router.post("/register", async (req, res) => {
  const { email, password, displayName } = req.body as { email: string; password: string; displayName: string };

  if (!email || !password || !displayName) {
    res.status(400).json({ error: "Email, password, and display name required" });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters" });
    return;
  }

  const existing = await db.select().from(providerAccountsTable).where(eq(providerAccountsTable.email, email.toLowerCase())).limit(1);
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
  });

  await db.insert(providerProfilesTable).values({
    id: profileId,
    accountId,
    displayName,
    status: "application_incomplete",
  });

  const token = signToken({ sub: accountId, role: "provider", email: email.toLowerCase(), providerId: profileId });
  res.status(201).json({ token, role: "provider", providerId: profileId });
});

// POST /api/auth/change-password
router.post("/change-password", async (req, res) => {
  const { email, currentPassword, newPassword, role } = req.body as {
    email: string; currentPassword: string; newPassword: string; role?: "admin" | "provider";
  };
  // Implementation omitted for MVP — return 501
  res.status(501).json({ error: "Not implemented" });
});

export default router;
