/**
 * Hasi Direct quick-log link → scoped session (PUBLIC).
 *
 * Mounted at /api/provider/direct/quick BEFORE the /api/provider router, whose
 * blanket requireAuth("provider") would otherwise reject this unauthenticated
 * exchange before it could be reached. Every other quick-log endpoint stays in
 * provider-direct.ts behind the normal provider auth, reached with the scoped
 * token this route issues.
 */
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import {
  db,
  providerProfilesTable,
  providerAccountsTable,
  directClientOrganizationsTable,
  directClientOrgProvidersTable,
} from "@workspace/db";
import { signToken } from "../lib/auth";
import { resolveQuickLinkToken, QUICK_SESSION_TTL_SECONDS } from "../lib/direct-quick-link";

const router = Router();

router.post("/session", async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  const link = token ? await resolveQuickLinkToken(token) : null;
  if (!link) { res.status(404).json({ error: "This quick link is invalid or has expired. Ask Hasi for a new one." }); return; }

  const [[profile], [org], [access]] = await Promise.all([
    db.select({
      id: providerProfilesTable.id,
      displayName: providerProfilesTable.displayName,
      status: providerProfilesTable.status,
      isPaused: providerProfilesTable.isPaused,
      hasDirectApproved: providerProfilesTable.hasDirectApproved,
      accountId: providerAccountsTable.id,
      email: providerAccountsTable.email,
    })
      .from(providerProfilesTable)
      .innerJoin(providerAccountsTable, eq(providerAccountsTable.id, providerProfilesTable.accountId))
      .where(eq(providerProfilesTable.id, link.providerId))
      .limit(1),
    db.select({ id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name, isActive: directClientOrganizationsTable.isActive })
      .from(directClientOrganizationsTable)
      .where(eq(directClientOrganizationsTable.id, link.organizationId))
      .limit(1),
    db.select({ enabled: directClientOrgProvidersTable.enabled })
      .from(directClientOrgProvidersTable)
      .where(and(
        eq(directClientOrgProvidersTable.providerId, link.providerId),
        eq(directClientOrgProvidersTable.clientOrgId, link.organizationId),
      ))
      .limit(1),
  ]);
  if (!profile || profile.status !== "active" || profile.isPaused || !profile.hasDirectApproved
    || !org || !org.isActive || !access?.enabled) {
    res.status(403).json({ error: "This quick link is no longer active. Ask Hasi for a new one." }); return;
  }

  const session = signToken({
    sub: profile.accountId,
    role: "provider",
    email: profile.email,
    providerId: profile.id,
    orgId: org.id,
    scope: "direct_quick",
  }, QUICK_SESSION_TTL_SECONDS);

  res.json({
    token: session,
    expiresInSeconds: QUICK_SESSION_TTL_SECONDS,
    provider: { id: profile.id, displayName: profile.displayName },
    organization: { id: org.id, name: org.name },
  });
});

export default router;
