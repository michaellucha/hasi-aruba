/**
 * Notification routes — in-app bell + push subscription management
 *
 * GET    /api/notifications                    — list (auth: provider | admin | org_user)
 * PATCH  /api/notifications/read-all           — mark all read (auth)
 * PATCH  /api/notifications/:id/read           — mark one read (auth)
 * POST   /api/notifications/subscribe          — save push subscription (auth)
 * DELETE /api/notifications/unsubscribe        — remove push subscription (auth)
 * GET    /api/notifications/vapid-public-key   — public VAPID key (no auth)
 */
import { Router } from "express";
import { db, notificationsTable, pushSubscriptionsTable } from "@workspace/db";
import { eq, and, desc, or, isNull } from "drizzle-orm";
import { requireAuth, requireOrgAuth, extractBearerToken, verifyToken, type AuthenticatedRequest } from "../lib/auth";
import { generateId } from "../lib/tokens";
import { logger } from "../lib/logger";

const router = Router();

// ─── VAPID public key (unauthenticated — safe to expose) ─────────────────────
router.get("/vapid-public-key", (_req, res) => {
  const key = process.env.VAPID_PUBLIC_KEY;
  if (!key) {
    res.json({ vapidPublicKey: null });
    return;
  }
  res.json({ vapidPublicKey: key });
});

// All remaining routes require authentication.
// org_user is included so org portal users can read their chat notifications and register push.
router.use((req, res, next) => {
  const token = extractBearerToken(req);
  const payload = token ? verifyToken(token) : null;
  // Org JWTs require the same active-account/org-binding recheck as the portal.
  // Other callers retain the existing shared notification authentication flow.
  if (payload?.role === "org_user") {
    requireOrgAuth()(req, res, next);
    return;
  }
  requireAuth("provider", "admin", "staff")(req, res, next);
});

// ── Ownership predicate helpers ───────────────────────────────────────────────

/**
 * Build a WHERE clause that scopes notification queries to the authenticated caller.
 * Each role has strict ownership — no cross-role fallthrough.
 */
function ownershipWhere(auth: AuthenticatedRequest["auth"], notifId?: string) {
  const idClause = notifId ? eq(notificationsTable.id, notifId) : undefined;

  let roleClause;
  if (auth.role === "provider") {
    roleClause = and(
      eq(notificationsTable.recipientType, "provider"),
      eq(notificationsTable.recipientId, auth.providerId ?? ""),
    );
  } else if (auth.role === "org_user") {
    // Org users only see their own individual notifications (recipientId = org account id)
    roleClause = and(
      eq(notificationsTable.recipientType, "org_user"),
      eq(notificationsTable.recipientId, auth.sub),
    );
  } else {
    // admin / staff: may receive broadcast (recipientId IS NULL) or targeted (= sub)
    roleClause = and(
      eq(notificationsTable.recipientType, "admin"),
      or(
        isNull(notificationsTable.recipientId),
        eq(notificationsTable.recipientId, auth.sub),
      ),
    );
  }

  return idClause ? and(idClause, roleClause) : roleClause;
}

// ─── List notifications ───────────────────────────────────────────────────────
router.get("/", async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;

  const rows = await db
    .select()
    .from(notificationsTable)
    .where(ownershipWhere(auth))
    .orderBy(desc(notificationsTable.createdAt))
    .limit(50);

  res.json({ notifications: rows });
});

// ─── Mark all read ────────────────────────────────────────────────────────────
// Note: this route MUST be registered before /:id/read so Express doesn't
// interpret "read-all" as an :id param.
router.patch("/read-all", async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;

  await db
    .update(notificationsTable)
    .set({ isRead: true })
    .where(ownershipWhere(auth));

  res.json({ ok: true });
});

// ─── Mark one notification read ───────────────────────────────────────────────
router.patch("/:id/read", async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;

  const [row] = await db
    .select({ id: notificationsTable.id })
    .from(notificationsTable)
    .where(ownershipWhere(auth, req.params.id))
    .limit(1);

  if (!row) { res.status(404).json({ error: "Not found" }); return; }

  await db
    .update(notificationsTable)
    .set({ isRead: true })
    .where(eq(notificationsTable.id, req.params.id));

  res.json({ ok: true });
});

// ─── Save push subscription ───────────────────────────────────────────────────
router.post("/subscribe", async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const { endpoint, p256dh, auth: authKey } = req.body ?? {};

  if (!endpoint || !p256dh || !authKey) {
    res.status(400).json({ error: "endpoint, p256dh, and auth are required" });
    return;
  }

  const recipientId = auth.role === "provider" ? (auth.providerId ?? null) : auth.sub;
  const recipientType =
    auth.role === "provider" ? "provider" : auth.role === "org_user" ? "org_user" : "admin";

  // Upsert: replace on conflict (endpoint might be reused by a new subscription)
  await db
    .insert(pushSubscriptionsTable)
    .values({
      id: generateId(),
      recipientType,
      recipientId,
      endpoint,
      p256dh,
      auth: authKey,
    })
    .onConflictDoUpdate({
      target: pushSubscriptionsTable.endpoint,
      set: { p256dh, auth: authKey, recipientType, recipientId },
    });

  logger.info({ recipientType, recipientId }, "Push subscription saved");
  res.json({ ok: true });
});

// ─── Remove push subscription ─────────────────────────────────────────────────
// Scoped to the authenticated caller — only deletes a subscription the caller owns.
router.delete("/unsubscribe", async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const { endpoint } = req.body ?? {};
  if (!endpoint) { res.status(400).json({ error: "endpoint required" }); return; }

  const recipientType =
    auth.role === "provider" ? "provider" : auth.role === "org_user" ? "org_user" : "admin";
  const recipientId = auth.role === "provider" ? (auth.providerId ?? null) : auth.sub;

  const result = await db
    .delete(pushSubscriptionsTable)
    .where(
      and(
        eq(pushSubscriptionsTable.endpoint, endpoint),
        eq(pushSubscriptionsTable.recipientType, recipientType),
        // recipientId may be null for admin broadcast rows; match exactly
        recipientId
          ? eq(pushSubscriptionsTable.recipientId, recipientId)
          : isNull(pushSubscriptionsTable.recipientId),
      ),
    )
    .returning({ id: pushSubscriptionsTable.id });

  if (result.length === 0) {
    // No owned row matched — return 404 rather than silently succeeding
    res.status(404).json({ error: "Subscription not found or not owned by caller" });
    return;
  }

  res.json({ ok: true });
});

export default router;
