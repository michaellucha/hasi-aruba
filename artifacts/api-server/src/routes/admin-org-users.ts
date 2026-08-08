/**
 * Admin routes for managing org user accounts (Property Operations portal).
 * Mounted at /api/admin/org/users (guarded by requireAuth("admin", "staff") in routes/index.ts)
 */
import { Router } from "express";
import bcrypt from "bcryptjs";
import { db, orgAccountsTable, directClientOrganizationsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { randomBytes } from "crypto";
import { generateId } from "../lib/tokens";
import { logAudit } from "../lib/audit";
import { logger } from "../lib/logger";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { addOrgUserToExistingConversations } from "../lib/chatService";
import { hashOrgPassword } from "./auth-org";

const router = Router();

// All routes require admin or staff
router.use(requireAuth("admin", "staff"));

// ── GET /api/admin/org/users?orgId=xxx ────────────────────────────────────────
// List all org users, optionally filtered by orgId.

router.get("/", async (req, res) => {
  const { orgId } = req.query as { orgId?: string };

  const rows = await db
    .select({
      id: orgAccountsTable.id,
      orgId: orgAccountsTable.orgId,
      email: orgAccountsTable.email,
      name: orgAccountsTable.name,
      phone: orgAccountsTable.phone,
      role: orgAccountsTable.role,
      isActive: orgAccountsTable.isActive,
      hasPassword: orgAccountsTable.hasPassword,
      invitedBy: orgAccountsTable.invitedBy,
      createdAt: orgAccountsTable.createdAt,
      orgName: directClientOrganizationsTable.name,
    })
    .from(orgAccountsTable)
    .leftJoin(directClientOrganizationsTable, eq(orgAccountsTable.orgId, directClientOrganizationsTable.id))
    .where(orgId ? eq(orgAccountsTable.orgId, orgId) : undefined as any)
    .orderBy(orgAccountsTable.createdAt);

  res.json(rows);
});

// ── POST /api/admin/org/users ─────────────────────────────────────────────────
// Create an org user and optionally send an invite email.

router.post("/", async (req, res) => {
  const auth = (req as AuthenticatedRequest).auth;
  const { orgId, email, name, phone, role, sendInvite } = req.body as {
    orgId?: string;
    email?: string;
    name?: string;
    phone?: string;
    role?: string;
    sendInvite?: boolean;
  };

  if (!orgId || !email || !name) {
    res.status(400).json({ error: "orgId, email, and name are required" });
    return;
  }

  const validRoles = ["manager", "agent"];
  const orgRole = validRoles.includes(role ?? "") ? role! : "agent";

  // Verify org exists
  const [org] = await db
    .select({ id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name })
    .from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, orgId))
    .limit(1);

  if (!org) {
    res.status(404).json({ error: "Organization not found" });
    return;
  }

  // Check for duplicate email
  const [existing] = await db
    .select({ id: orgAccountsTable.id })
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.email, email.toLowerCase().trim()))
    .limit(1);

  if (existing) {
    res.status(409).json({ error: "An account with this email already exists" });
    return;
  }

  const id = generateId();
  const normalisedEmail = email.toLowerCase().trim();

  // Generate a reset token so the user can set their password via the invite link
  const inviteToken = randomBytes(32).toString("hex");
  const inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

  await db.insert(orgAccountsTable).values({
    id,
    orgId,
    email: normalisedEmail,
    name,
    phone: phone ?? null,
    role: orgRole,
    isActive: true,
    hasPassword: false,
    resetToken: inviteToken,
    resetTokenExpiresAt: inviteExpiresAt,
    invitedBy: auth.sub,
  });

  await logAudit({
    actor: auth.email,
    actorRole: auth.role,
    action: "org_user_created",
    entityType: "org_account",
    entityId: id,
    description: `Created org user ${normalisedEmail} (${orgRole}) for org ${org.name}`,
  });

  // Wire the new org user into any existing active direct-assignment conversations for their org
  // so they can immediately access conversation history without waiting for a new assignment.
  addOrgUserToExistingConversations(id, orgId).catch((err: unknown) => {
    logger.warn({ err }, "Failed to add new org user to existing conversations");
  });

  // Optionally send invite email
  if (sendInvite) {
    const { sendEmail } = await import("../lib/email");
    const publicUrl = process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com";
    const inviteUrl = `${publicUrl}/org/reset-password?token=${inviteToken}`;
    const html = `
      <p>Hello ${name},</p>
      <p>You have been invited to join the <strong>${org.name}</strong> Property Operations portal on Hasi Aruba.</p>
      <p>Click the link below to set your password and activate your account:</p>
      <p><a href="${inviteUrl}">${inviteUrl}</a></p>
      <p>This invitation link expires in 7 days.</p>
      <p>— Hasi Aruba</p>
    `;
    sendEmail({
      to: normalisedEmail,
      subject: `You're invited to ${org.name} on Hasi Aruba`,
      html,
    }).catch((err: unknown) => {
      logger.warn({ err }, "Failed to send org user invite email");
    });
  }

  const [created] = await db
    .select()
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.id, id))
    .limit(1);

  res.status(201).json({
    ...created,
    inviteToken: sendInvite ? undefined : inviteToken, // Return token only if not emailed
  });
});

// ── PATCH /api/admin/org/users/:id ───────────────────────────────────────────
// Update name, phone, role, or isActive.

router.patch("/:id", async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const { id } = req.params;
  const { name, phone, role, isActive } = req.body as {
    name?: string;
    phone?: string;
    role?: string;
    isActive?: boolean;
  };

  const [account] = await db
    .select()
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.id, id))
    .limit(1);

  if (!account) {
    res.status(404).json({ error: "Org account not found" });
    return;
  }

  const validRoles = ["manager", "agent"];
  const updates: Partial<typeof account> = {};
  if (name !== undefined) updates.name = name;
  if (phone !== undefined) updates.phone = phone;
  if (role !== undefined && validRoles.includes(role)) updates.role = role;
  if (isActive !== undefined) updates.isActive = isActive;

  await db.update(orgAccountsTable).set(updates).where(eq(orgAccountsTable.id, id));

  await logAudit({
    actor: auth.email,
    actorRole: auth.role,
    action: "org_user_updated",
    entityType: "org_account",
    entityId: id,
    description: `Updated org user ${account.email}`,
  });

  const [updated] = await db.select().from(orgAccountsTable).where(eq(orgAccountsTable.id, id)).limit(1);
  res.json(updated);
});

// ── POST /api/admin/org/users/:id/resend-invite ───────────────────────────────

router.post("/:id/resend-invite", async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const { id } = req.params;

  const [account] = await db
    .select()
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.id, id))
    .limit(1);

  if (!account) {
    res.status(404).json({ error: "Org account not found" });
    return;
  }

  const [org] = await db
    .select({ name: directClientOrganizationsTable.name })
    .from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, account.orgId))
    .limit(1);

  const inviteToken = randomBytes(32).toString("hex");
  const inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await db
    .update(orgAccountsTable)
    .set({ resetToken: inviteToken, resetTokenExpiresAt: inviteExpiresAt })
    .where(eq(orgAccountsTable.id, id));

  const { sendEmail } = await import("../lib/email");
  const publicUrl = process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com";
  const inviteUrl = `${publicUrl}/org/reset-password?token=${inviteToken}`;
  const html = `
    <p>Hello ${account.name},</p>
    <p>Your invitation to the <strong>${org?.name ?? "Property Operations"}</strong> portal on Hasi Aruba has been resent.</p>
    <p>Click the link below to set your password:</p>
    <p><a href="${inviteUrl}">${inviteUrl}</a></p>
    <p>This link expires in 7 days.</p>
    <p>— Hasi Aruba</p>
  `;

  await sendEmail({
    to: account.email,
    subject: `Invitation reminder — Hasi Aruba Property Operations`,
    html,
  });

  await logAudit({
    actor: auth.email,
    actorRole: auth.role,
    action: "org_user_invite_resent",
    entityType: "org_account",
    entityId: id,
    description: `Resent invite to org user ${account.email}`,
  });

  res.json({ sent: true });
});

export default router;
