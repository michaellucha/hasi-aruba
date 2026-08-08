/**
 * Lucha Property Directory — Admin routes
 * Mounted at /api/admin/properties/lucha
 * All routes require admin or staff authentication (enforced by parent router).
 *
 * SECURITY:
 *   1. Credential fields (smartLockCode, keyboxCode, alarmCode, sensitiveNotes)
 *      are stored AES-256-GCM encrypted at rest.
 *   2. They are NEVER returned in list/search responses — only in the single-record
 *      detail endpoint, decrypted only for authenticated admins.
 *   3. Every credential-view event is audit-logged.
 */
import { Router } from "express";
import { db, luchaPropertiesTable, luchaPropertyCredentialsTable, jobPropertyAccessGrantsTable, jobPropertyAccessViewsTable, directAssignmentsTable, providerProfilesTable } from "@workspace/db";
import { eq, ilike, or, and, sql, count, inArray } from "drizzle-orm";
import { generateId } from "../lib/tokens";
import { logAudit } from "../lib/audit";
import { encryptCredential, decryptCredentials } from "../lib/credential-crypto";
import type { Request } from "express";

const router = Router();

function actorEmail(req: Request): string {
  return (req as any).auth?.email ?? (req as any).user?.email ?? "admin@hasiaruba.com";
}

/** Return the authenticated role from the JWT, falling back to "admin" for legacy tokens. */
function actorRole(req: Request): string {
  return (req as any).auth?.role ?? (req as any).user?.role ?? "admin";
}

/**
 * Validate a mapLink value server-side.
 * Only absolute http: and https: URLs are permitted to prevent javascript: XSS.
 * Returns null for absent/empty values, the trimmed URL on success,
 * or throws with a human-readable message on failure.
 */
function validateMapLink(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") throw new Error("mapLink must be a string");
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch {
    throw new Error("mapLink must be a valid absolute URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("mapLink must use the https: or http: scheme");
  }
  return trimmed;
}

/** Encrypt all incoming credential fields from a request body */
function encryptBody(body: Record<string, any>): {
  smartLockCode: string | null;
  keyboxCode: string | null;
  alarmCode: string | null;
  sensitiveNotes: string | null;
} {
  return {
    smartLockCode: encryptCredential(body.smartLockCode ?? null),
    keyboxCode:    encryptCredential(body.keyboxCode    ?? null),
    alarmCode:     encryptCredential(body.alarmCode     ?? null),
    sensitiveNotes:encryptCredential(body.sensitiveNotes?? null),
  };
}

// ─── List properties (no credentials) ────────────────────────────────────────

// GET /api/admin/properties/lucha
router.get("/", async (req, res) => {
  const { search, includeInactive } = req.query as Record<string, string>;
  const showInactive = includeInactive === "true";

  const COLS = {
    id:                  luchaPropertiesTable.id,
    name:                luchaPropertiesTable.name,
    address:             luchaPropertiesTable.address,
    mapLink:             luchaPropertiesTable.mapLink,
    accessInstructions:  luchaPropertiesTable.accessInstructions,
    notes:               luchaPropertiesTable.notes,
    isActive:            luchaPropertiesTable.isActive,
    createdBy:           luchaPropertiesTable.createdBy,
    createdAt:           luchaPropertiesTable.createdAt,
    updatedAt:           luchaPropertiesTable.updatedAt,
    // NOTE: credential columns are deliberately excluded from this query
  };

  let rows;
  if (search && search.trim()) {
    const term = `%${search.trim()}%`;
    rows = await db
      .select(COLS)
      .from(luchaPropertiesTable)
      .where(
        and(
          showInactive ? undefined : eq(luchaPropertiesTable.isActive, true),
          or(
            ilike(luchaPropertiesTable.name, term),
            ilike(luchaPropertiesTable.address, term),
          ),
        )
      )
      .orderBy(luchaPropertiesTable.name);
  } else {
    rows = await db
      .select(COLS)
      .from(luchaPropertiesTable)
      .where(showInactive ? undefined : eq(luchaPropertiesTable.isActive, true))
      .orderBy(luchaPropertiesTable.name);
  }

  res.json(rows);
});

// ─── Access Audit Log — must appear before /:id to avoid Express parameter capture ──

// GET /api/admin/properties/lucha/access-audit?jobId=&propertyId=
// Returns property access grants with view counts. No credential values.
router.get("/access-audit", async (req, res) => {
  const { jobId, propertyId } = req.query as Record<string, string>;

  // Build filter conditions
  const conditions: Parameters<typeof and> = [];
  if (jobId) conditions.push(eq(jobPropertyAccessGrantsTable.jobId, jobId));
  if (propertyId) conditions.push(eq(jobPropertyAccessGrantsTable.propertyId, propertyId));

  const grants = await db
    .select()
    .from(jobPropertyAccessGrantsTable)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(jobPropertyAccessGrantsTable.createdAt);

  if (grants.length === 0) { res.json([]); return; }

  // Get view counts per grant
  const grantIds = grants.map(g => g.id);
  const viewCounts = await db
    .select({
      grantId: jobPropertyAccessViewsTable.grantId,
      viewCount: count(jobPropertyAccessViewsTable.id),
      lastViewedAt: sql<string>`MAX(${jobPropertyAccessViewsTable.viewedAt})`,
    })
    .from(jobPropertyAccessViewsTable)
    .where(inArray(jobPropertyAccessViewsTable.grantId, grantIds))
    .groupBy(jobPropertyAccessViewsTable.grantId);

  const viewCountMap = new Map(viewCounts.map(v => [v.grantId, { count: Number(v.viewCount), lastViewedAt: v.lastViewedAt }]));

  // Enrich with property names and provider names
  const propertyIds = [...new Set(grants.map(g => g.propertyId))];
  const providerIds = [...new Set(grants.map(g => g.assignedProviderId))];

  const [properties, providers] = await Promise.all([
    propertyIds.length > 0
      ? db.select({ id: luchaPropertiesTable.id, name: luchaPropertiesTable.name })
          .from(luchaPropertiesTable)
          .where(inArray(luchaPropertiesTable.id, propertyIds))
      : Promise.resolve([]),
    providerIds.length > 0
      ? db.select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName })
          .from(providerProfilesTable)
          .where(inArray(providerProfilesTable.id, providerIds))
      : Promise.resolve([]),
  ]);

  const propMap = new Map(properties.map(p => [p.id, p.name]));
  const provMap = new Map(providers.map(p => [p.id, p.displayName]));

  const result = grants.map(g => ({
    id: g.id,
    conversationId: g.conversationId,
    messageId: g.messageId,
    jobId: g.jobId,
    propertyId: g.propertyId,
    propertyName: propMap.get(g.propertyId) ?? g.propertyId,
    sharedByAdminId: g.sharedByAdminId,
    assignedProviderId: g.assignedProviderId,
    assignedProviderName: provMap.get(g.assignedProviderId) ?? g.assignedProviderId,
    expiresAt: g.expiresAt,
    revokedAt: g.revokedAt,
    revokedByAdminId: g.revokedByAdminId,
    createdAt: g.createdAt,
    viewCount: viewCountMap.get(g.id)?.count ?? 0,
    lastViewedAt: viewCountMap.get(g.id)?.lastViewedAt ?? null,
  }));

  res.json(result);
});

// ─── Get single property (includes decrypted credentials — admin only) ────────

// GET /api/admin/properties/lucha/:id
// Returns the full property record including decrypted credentials.
// ADMIN role only — staff tokens are permitted on all other routes via the parent router
// but must never receive decrypted physical-access credentials.
router.get("/:id", async (req, res) => {
  // Inline admin-only guard (avoids Express overload typing issue with inline middleware)
  const role = actorRole(req);
  if (role !== "admin") {
    res.status(403).json({ error: "Credential access requires admin role" });
    return;
  }

  const id = req.params.id as string;

  const [property] = await db
    .select()
    .from(luchaPropertiesTable)
    .where(eq(luchaPropertiesTable.id, id))
    .limit(1);

  if (!property) { res.status(404).json({ error: "Property not found" }); return; }

  const [credRow] = await db
    .select()
    .from(luchaPropertyCredentialsTable)
    .where(eq(luchaPropertyCredentialsTable.propertyId, property.id))
    .limit(1);

  // Decrypt credential fields before returning to client
  const credentials = decryptCredentials(credRow ?? null);

  // Audit every credential-view event (physical-access secrets)
  await logAudit({
    actor:       actorEmail(req),
    actorRole:   role,
    action:      "view_lucha_property_credentials",
    entityType:  "lucha_property",
    entityId:    property.id,
    description: `Viewed credentials for Lucha property: ${property.name}`,
  });

  res.json({ ...property, credentials });
});

// ─── Create property ───────────────────────────────────────────────────────────

// POST /api/admin/properties/lucha
router.post("/", async (req, res) => {
  const { name, address, mapLink, accessInstructions, notes } = req.body as Record<string, any>;

  if (!name || !address) {
    res.status(400).json({ error: "name and address are required" }); return;
  }

  let validatedMapLink: string | null;
  try { validatedMapLink = validateMapLink(mapLink); }
  catch (e) { res.status(400).json({ error: (e as Error).message }); return; }

  const id    = generateId();
  const actor = actorEmail(req);

  const [property] = await db.insert(luchaPropertiesTable).values({
    id,
    name:                String(name).trim(),
    address:             String(address).trim(),
    mapLink:             validatedMapLink,
    accessInstructions:  accessInstructions  ? String(accessInstructions).trim()  || null : null,
    notes:               notes               ? String(notes).trim()               || null : null,
    isActive:            true,
    createdBy:           actor,
  }).returning();

  // Encrypt credentials before inserting into the credentials table
  const encrypted = encryptBody(req.body);
  const credId    = generateId();
  await db.insert(luchaPropertyCredentialsTable).values({
    id:           credId,
    propertyId:   id,
    ...encrypted,
    updatedBy:    actor,
  });

  await logAudit({
    actor,
    actorRole:   actorRole(req),
    action:      "create_lucha_property",
    entityType:  "lucha_property",
    entityId:    id,
    description: `Created Lucha property: ${property.name}`,
  });

  // Return property info without credentials (don't echo back the plaintext codes)
  res.status(201).json({ ...property, credentials: null });
});

// ─── Update property ───────────────────────────────────────────────────────────

// PATCH /api/admin/properties/lucha/:id
router.patch("/:id", async (req, res) => {
  const [existing] = await db
    .select({ id: luchaPropertiesTable.id, name: luchaPropertiesTable.name })
    .from(luchaPropertiesTable)
    .where(eq(luchaPropertiesTable.id, req.params.id))
    .limit(1);

  if (!existing) { res.status(404).json({ error: "Property not found" }); return; }

  const actor = actorEmail(req);

  // Property info fields (non-sensitive)
  const PROPERTY_FIELDS = ["name", "address", "accessInstructions", "notes", "isActive"];
  const propertyUpdates: Record<string, unknown> = {};
  for (const k of PROPERTY_FIELDS) {
    if (req.body[k] !== undefined) {
      propertyUpdates[k] = typeof req.body[k] === "string" ? req.body[k].trim() || null : req.body[k];
    }
  }
  // Validate mapLink separately — scheme must be https: or http:
  if (req.body.mapLink !== undefined) {
    try { propertyUpdates.mapLink = validateMapLink(req.body.mapLink); }
    catch (e) { res.status(400).json({ error: (e as Error).message }); return; }
  }
  if (propertyUpdates.name    === null) { res.status(400).json({ error: "name cannot be empty" });    return; }
  if (propertyUpdates.address === null) { res.status(400).json({ error: "address cannot be empty" }); return; }

  // Credential fields — only update if at least one was supplied
  const CREDENTIAL_FIELDS = ["smartLockCode", "keyboxCode", "alarmCode", "sensitiveNotes"];
  const hasCredentialUpdate = CREDENTIAL_FIELDS.some(k => req.body[k] !== undefined);

  let property;
  if (Object.keys(propertyUpdates).length > 0) {
    [property] = await db
      .update(luchaPropertiesTable)
      .set(propertyUpdates)
      .where(eq(luchaPropertiesTable.id, req.params.id))
      .returning();
  } else {
    [property] = await db
      .select()
      .from(luchaPropertiesTable)
      .where(eq(luchaPropertiesTable.id, req.params.id))
      .limit(1);
  }

  if (hasCredentialUpdate) {
    // Build partial update: only include fields that were explicitly supplied
    const credUpdates: Record<string, unknown> = { updatedBy: actor };
    for (const k of CREDENTIAL_FIELDS) {
      if (req.body[k] !== undefined) {
        const raw = req.body[k];
        // Encrypt each supplied field; null/empty → stored as null
        credUpdates[k] = encryptCredential(typeof raw === "string" ? raw : null);
      }
    }
    await db
      .update(luchaPropertyCredentialsTable)
      .set(credUpdates)
      .where(eq(luchaPropertyCredentialsTable.propertyId, req.params.id));
  }

  await logAudit({
    actor,
    actorRole:   actorRole(req),
    action:      "update_lucha_property",
    entityType:  "lucha_property",
    entityId:    req.params.id,
    description: `Updated Lucha property: ${property?.name ?? existing.name}${hasCredentialUpdate ? " (credentials updated)" : ""}`,
  });

  // Never return credential data in PATCH response
  res.json({ ...(property ?? existing), credentials: null });
});

// ─── Soft-delete property ─────────────────────────────────────────────────────

// DELETE /api/admin/properties/lucha/:id
router.delete("/:id", async (req, res) => {
  const [existing] = await db
    .select({ id: luchaPropertiesTable.id, name: luchaPropertiesTable.name })
    .from(luchaPropertiesTable)
    .where(eq(luchaPropertiesTable.id, req.params.id))
    .limit(1);

  if (!existing) { res.status(404).json({ error: "Property not found" }); return; }

  await db
    .update(luchaPropertiesTable)
    .set({ isActive: false })
    .where(eq(luchaPropertiesTable.id, req.params.id));

  await logAudit({
    actor:       actorEmail(req),
    actorRole:   actorRole(req),
    action:      "deactivate_lucha_property",
    entityType:  "lucha_property",
    entityId:    req.params.id,
    description: `Soft-deleted Lucha property: ${existing.name}`,
  });

  res.json({ ok: true, isActive: false });
});

// ─── Bulk import ───────────────────────────────────────────────────────────────

// POST /api/admin/properties/lucha/import
// Accepts an array of property objects; upserts by name (case-insensitive).
// Credential fields in each item are encrypted before storage.
router.post("/import", async (req, res) => {
  const items = req.body as Array<Record<string, any>>;
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: "Body must be a non-empty array of property objects" }); return;
  }

  const actor = actorEmail(req);
  let created = 0;
  let updated = 0;
  const errors: string[] = [];

  for (const item of items) {
    const name    = typeof item.name    === "string" ? item.name.trim()    : null;
    const address = typeof item.address === "string" ? item.address.trim() : null;
    if (!name || !address) {
      // Never serialize the item — it may contain credential fields in plaintext
      errors.push(`Skipped row (missing name or address): name="${name ?? ""}", address="${address ?? ""}"`);
      continue;
    }

    try {
      const [existing] = await db
        .select({ id: luchaPropertiesTable.id })
        .from(luchaPropertiesTable)
        .where(sql`lower(${luchaPropertiesTable.name}) = lower(${name})`)
        .limit(1);

      // Validate mapLink scheme (only https/http allowed; skip rows with bad URLs rather than abort the whole batch)
      let importMapLink: string | null;
      try { importMapLink = validateMapLink(item.mapLink); }
      catch { importMapLink = null; errors.push(`"${name}": mapLink skipped (must be https: or http: URL)`); }

      const propertyData = {
        name,
        address,
        mapLink:            importMapLink,
        accessInstructions: item.accessInstructions ? String(item.accessInstructions).trim() || null : null,
        notes:              item.notes              ? String(item.notes).trim()              || null : null,
        isActive:           true,
        createdBy:          actor,
      };

      let propertyId: string;

      if (existing) {
        await db.update(luchaPropertiesTable).set(propertyData).where(eq(luchaPropertiesTable.id, existing.id));
        propertyId = existing.id;
        updated++;
      } else {
        propertyId = generateId();
        await db.insert(luchaPropertiesTable).values({ id: propertyId, ...propertyData });
        created++;
      }

      // Encrypt credentials and upsert the credentials row
      const encrypted = encryptBody(item);
      const [existingCred] = await db
        .select({ id: luchaPropertyCredentialsTable.id })
        .from(luchaPropertyCredentialsTable)
        .where(eq(luchaPropertyCredentialsTable.propertyId, propertyId))
        .limit(1);

      if (existingCred) {
        await db
          .update(luchaPropertyCredentialsTable)
          .set({ ...encrypted, updatedBy: actor })
          .where(eq(luchaPropertyCredentialsTable.propertyId, propertyId));
      } else {
        await db
          .insert(luchaPropertyCredentialsTable)
          .values({ id: generateId(), propertyId, ...encrypted, updatedBy: actor });
      }
    } catch (err) {
      errors.push(`Error processing "${name}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  await logAudit({
    actor,
    actorRole:   actorRole(req),
    action:      "import_lucha_properties",
    entityType:  "lucha_property",
    entityId:    "bulk",
    description: `Imported Lucha properties: ${created} created, ${updated} updated`,
  });

  res.json({ created, updated, errors });
});

export default router;
