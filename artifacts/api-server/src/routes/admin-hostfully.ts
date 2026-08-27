import { Router } from "express";
import {
  db,
  hostfullyPropertiesTable,
  hostfullyPropertyLinksTable,
  hostfullyReviewsTable,
  luchaPropertiesTable,
  directAssignmentsTable,
  directAssignmentAuditTable,
} from "@workspace/db";
import { and, count, eq } from "drizzle-orm";
import { randomUUID } from "crypto";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import {
  getHostfullyHealth,
  getOperationalContexts,
  guestInHouseAuthorizationAction,
  syncHostfully,
} from "../lib/hostfully";
import {
  listSafeHostfullyReviews,
  markHostfullyReviewHandled,
  summarizeSafeHostfullyReviews,
  parseReviewDateBoundary,
  type HostfullyReviewFilter,
  type HostfullyReviewHandledFilter,
} from "../lib/hostfully-reviews";
import { logAudit } from "../lib/audit";

const router = Router();
router.use(requireAuth("admin", "staff"));

router.get("/status", async (_req, res) => {
  res.json(await getHostfullyHealth());
});

router.post("/sync", async (req, res) => {
  try {
    const result = await syncHostfully();
    const auth = (req as unknown as AuthenticatedRequest).auth;
    await logAudit({
      actor: auth.email,
      actorRole: auth.role,
      action: "hostfully_sync_completed",
      entityType: "hostfully_integration",
      entityId: "singleton",
      description: `Hostfully sync completed: ${result.properties} properties and ${result.reservations} reservations`,
      metadata: result,
    });
    res.json({ ok: true, ...result, health: await getHostfullyHealth() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Hostfully sync failed";
    const status = /not configured/i.test(message) ? 409 : 502;
    res.status(status).json({ error: message, health: await getHostfullyHealth() });
  }
});

router.get("/reviews", async (req, res) => {
  const filter = String(req.query.filter ?? "all") as HostfullyReviewFilter;
  const propertyId = typeof req.query.propertyId === "string" ? req.query.propertyId : undefined;
  const source = typeof req.query.source === "string" ? req.query.source : undefined;
  const handled = String(req.query.handled ?? "all") as HostfullyReviewHandledFilter;
  const dateFrom = parseReviewDateBoundary(req.query.dateFrom);
  const dateTo = parseReviewDateBoundary(req.query.dateTo, true);
  const baseOptions = { propertyId, source, handled, dateFrom, dateToExclusive: dateTo, limit: 5000 };
  const allReviews = await listSafeHostfullyReviews(baseOptions);
  const reviews = filter === "all"
    ? allReviews
    : await listSafeHostfullyReviews({ ...baseOptions, filter });
  const optionReviews = await listSafeHostfullyReviews({
    limit: 5000,
  });
  res.json({
    reviews,
    summary: summarizeSafeHostfullyReviews(allReviews),
    filters: {
      properties: Array.from(new Map(optionReviews.map((review) => [review.propertyId, review.propertyName])).entries())
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      sources: Array.from(new Set(optionReviews.map((review) => review.source ?? "__missing__")))
        .sort((a, b) => a.localeCompare(b)),
    },
  });
});

router.patch("/reviews/:id/handled", async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const updated = await markHostfullyReviewHandled({
    reviewId: String(req.params.id),
    handledBy: auth.email,
    handledByRole: "admin",
  });
  if (!updated) {
    res.status(404).json({ error: "Review not found" });
    return;
  }
  res.json(updated);
});

router.get("/properties", async (_req, res) => {
  const [properties, links, localProperties, reviewCounts] = await Promise.all([
    db.select().from(hostfullyPropertiesTable).orderBy(hostfullyPropertiesTable.name),
    db.select().from(hostfullyPropertyLinksTable),
    db.select({
      id: luchaPropertiesTable.id,
      name: luchaPropertiesTable.name,
      address: luchaPropertiesTable.address,
      isActive: luchaPropertiesTable.isActive,
    }).from(luchaPropertiesTable).orderBy(luchaPropertiesTable.name),
    db.select({
      propertyUid: hostfullyReviewsTable.propertyUid,
      reviewCount: count(),
    }).from(hostfullyReviewsTable).groupBy(hostfullyReviewsTable.propertyUid),
  ]);
  const contexts = await getOperationalContexts(links.map((link) => link.luchaPropertyId));
  const linkByHostfully = new Map(links.map((link) => [link.hostfullyPropertyUid, link]));
  const localById = new Map(localProperties.map((property) => [property.id, property]));
  const reviewCountByProperty = new Map(reviewCounts.map((row) => [row.propertyUid, Number(row.reviewCount)]));

  res.json({
    properties: properties.map((property) => {
      const link = linkByHostfully.get(property.propertyUid);
      return {
        propertyUid: property.propertyUid,
        name: property.name,
        address: property.address,
        city: property.city,
        country: property.country,
        timezone: property.timezone,
        isActive: property.isActive,
        reviewCount: reviewCountByProperty.get(property.propertyUid) ?? 0,
        lastSeenAt: property.lastSeenAt,
        link: link ? {
          luchaPropertyId: link.luchaPropertyId,
          luchaPropertyName: localById.get(link.luchaPropertyId)?.name ?? null,
          matchSource: link.matchSource,
          confidence: link.confidence,
          matchedAt: link.matchedAt,
        } : null,
        operations: link ? contexts.get(link.luchaPropertyId) ?? null : null,
      };
    }),
    localProperties,
  });
});

router.patch("/properties/:propertyUid/link", async (req, res) => {
  const propertyUid = String(req.params.propertyUid);
  const luchaPropertyId = typeof req.body?.luchaPropertyId === "string"
    ? req.body.luchaPropertyId.trim()
    : "";
  const auth = (req as unknown as AuthenticatedRequest).auth;

  const [hostfullyProperty] = await db.select({
    propertyUid: hostfullyPropertiesTable.propertyUid,
    name: hostfullyPropertiesTable.name,
  }).from(hostfullyPropertiesTable)
    .where(eq(hostfullyPropertiesTable.propertyUid, propertyUid))
    .limit(1);
  if (!hostfullyProperty) {
    res.status(404).json({ error: "Hostfully property not found" });
    return;
  }

  if (!luchaPropertyId) {
    const [removed] = await db.delete(hostfullyPropertyLinksTable)
      .where(eq(hostfullyPropertyLinksTable.hostfullyPropertyUid, propertyUid))
      .returning();
    if (removed) {
      await logAudit({
        actor: auth.email,
        actorRole: auth.role,
        action: "hostfully_property_unlinked",
        entityType: "hostfully_property",
        entityId: propertyUid,
        description: `Removed the Hostfully match for ${hostfullyProperty.name}`,
      });
    }
    res.json({ ok: true, link: null });
    return;
  }

  const [localProperty] = await db.select({
    id: luchaPropertiesTable.id,
    name: luchaPropertiesTable.name,
  }).from(luchaPropertiesTable)
    .where(eq(luchaPropertiesTable.id, luchaPropertyId))
    .limit(1);
  if (!localProperty) {
    res.status(404).json({ error: "Lucha property not found" });
    return;
  }

  try {
    const link = await db.transaction(async (tx) => {
      await tx.delete(hostfullyPropertyLinksTable)
        .where(eq(hostfullyPropertyLinksTable.hostfullyPropertyUid, propertyUid));
      await tx.delete(hostfullyPropertyLinksTable)
        .where(eq(hostfullyPropertyLinksTable.luchaPropertyId, luchaPropertyId));
      const [created] = await tx.insert(hostfullyPropertyLinksTable).values({
        id: randomUUID(),
        luchaPropertyId,
        hostfullyPropertyUid: propertyUid,
        matchSource: "manual",
        confidence: 1,
        matchedBy: auth.email,
      }).returning();
      return created;
    });
    await logAudit({
      actor: auth.email,
      actorRole: auth.role,
      action: "hostfully_property_linked",
      entityType: "hostfully_property",
      entityId: propertyUid,
      description: `Matched Hostfully property ${hostfullyProperty.name} to Lucha property ${localProperty.name}`,
      metadata: { luchaPropertyId },
    });
    res.json({
      ok: true,
      link: {
        luchaPropertyId,
        luchaPropertyName: localProperty.name,
        matchSource: link.matchSource,
        confidence: link.confidence,
        matchedAt: link.matchedAt,
      },
    });
  } catch {
    res.status(409).json({ error: "That Lucha or Hostfully property is already matched elsewhere" });
  }
});

router.post("/assignments/:assignmentId/authorize-guest-work", async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  if (auth.role !== "admin") {
    res.status(403).json({ error: "Only an admin may authorize guest-present work" });
    return;
  }
  const [assignment] = await db.select({
    id: directAssignmentsTable.id,
    assignmentNumber: directAssignmentsTable.assignmentNumber,
    luchaPropertyId: directAssignmentsTable.luchaPropertyId,
  }).from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, req.params.assignmentId))
    .limit(1);
  if (!assignment) { res.status(404).json({ error: "Assignment not found" }); return; }
  if (!assignment.luchaPropertyId) {
    res.status(409).json({ error: "Assignment is not linked to a Lucha property" });
    return;
  }
  const context = (await getOperationalContexts([assignment.luchaPropertyId])).get(assignment.luchaPropertyId);
  if (context?.occupancy !== "occupied") {
    res.status(409).json({ error: "Guest-in-house authorization is not currently required" });
    return;
  }
  if (!context.contextVersion) {
    res.status(409).json({ error: "The current guest stay could not be identified" });
    return;
  }
  const authorizationAction = guestInHouseAuthorizationAction(context.contextVersion);
  const [existing] = await db.select({ id: directAssignmentAuditTable.id })
    .from(directAssignmentAuditTable)
    .where(and(
      eq(directAssignmentAuditTable.assignmentId, assignment.id),
      eq(directAssignmentAuditTable.action, authorizationAction),
    ))
    .limit(1);
  if (!existing) {
    await db.insert(directAssignmentAuditTable).values({
      id: randomUUID(),
      assignmentId: assignment.id,
      actor: auth.email,
      actorRole: auth.role,
      action: authorizationAction,
      description: "Admin authorized work while a guest is in the property",
    });
  }
  res.json({ ok: true, authorized: true });
});

export default router;