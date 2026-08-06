import { Router } from "express";
import {
  db,
  customerAccountsTable,
  customerPropertiesTable,
  customerRequestsTable,
  serviceCategoriesTable,
  arubaAreasTable,
} from "@workspace/db";
import { eq, and, desc, inArray } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { generateId } from "../lib/tokens";

const router = Router();
router.use(requireAuth("customer"));

function cid(req: Express.Request): string {
  return (req as AuthenticatedRequest).auth.sub;
}

// ── Profile ───────────────────────────────────────────────────────────────────

// GET /api/customer/me
router.get("/me", async (req, res) => {
  const id = cid(req);
  const [account] = await db
    .select({
      id: customerAccountsTable.id,
      email: customerAccountsTable.email,
      name: customerAccountsTable.name,
      phone: customerAccountsTable.phone,
      preferredLanguage: customerAccountsTable.preferredLanguage,
      hasPassword: customerAccountsTable.hasPassword,
      googleLinked: customerAccountsTable.googleId,
    })
    .from(customerAccountsTable)
    .where(eq(customerAccountsTable.id, id))
    .limit(1);
  if (!account) { res.status(404).json({ error: "Account not found" }); return; }
  res.json({ ...account, googleLinked: !!account.googleLinked });
});

// PATCH /api/customer/me
router.patch("/me", async (req, res) => {
  const id = cid(req);
  const { name, phone, preferredLanguage } = req.body as Record<string, unknown>;
  const updates: Record<string, unknown> = {};
  if (name !== undefined) updates.name = String(name).trim().slice(0, 100);
  if (phone !== undefined) updates.phone = String(phone).trim().slice(0, 30) || null;
  if (preferredLanguage === "en" || preferredLanguage === "es") updates.preferredLanguage = preferredLanguage;
  if (Object.keys(updates).length > 0) {
    await db.update(customerAccountsTable).set(updates).where(eq(customerAccountsTable.id, id));
  }
  const [updated] = await db
    .select({ id: customerAccountsTable.id, email: customerAccountsTable.email, name: customerAccountsTable.name, phone: customerAccountsTable.phone, preferredLanguage: customerAccountsTable.preferredLanguage })
    .from(customerAccountsTable)
    .where(eq(customerAccountsTable.id, id))
    .limit(1);
  res.json(updated);
});

// ── Properties ────────────────────────────────────────────────────────────────

// GET /api/customer/properties
router.get("/properties", async (req, res) => {
  const id = cid(req);
  const props = await db
    .select()
    .from(customerPropertiesTable)
    .where(eq(customerPropertiesTable.customerId, id))
    .orderBy(customerPropertiesTable.createdAt);
  res.json(props);
});

// POST /api/customer/properties
router.post("/properties", async (req, res) => {
  const id = cid(req);
  const { label, addressLine, areaId, type, notes } = req.body as Record<string, unknown>;
  if (!label || !String(label).trim()) {
    res.status(400).json({ error: "label is required" }); return;
  }
  const VALID_TYPES = ["home", "apartment", "vacation_rental", "commercial"];
  const propType = VALID_TYPES.includes(String(type ?? "")) ? String(type) : "home";
  const [created] = await db
    .insert(customerPropertiesTable)
    .values({
      id: generateId(),
      customerId: id,
      label: String(label).trim().slice(0, 100),
      addressLine: addressLine ? String(addressLine).trim().slice(0, 200) || null : null,
      areaId: areaId ? String(areaId) : null,
      type: propType,
      notes: notes ? String(notes).trim().slice(0, 500) || null : null,
    })
    .returning();
  res.status(201).json(created);
});

// PATCH /api/customer/properties/:id
router.patch("/properties/:id", async (req, res) => {
  const id = cid(req);
  const [prop] = await db
    .select()
    .from(customerPropertiesTable)
    .where(and(eq(customerPropertiesTable.id, req.params.id), eq(customerPropertiesTable.customerId, id)))
    .limit(1);
  if (!prop) { res.status(404).json({ error: "Property not found" }); return; }
  const { label, addressLine, areaId, type, notes } = req.body as Record<string, unknown>;
  const VALID_TYPES = ["home", "apartment", "vacation_rental", "commercial"];
  const updates: Record<string, unknown> = {};
  if (label !== undefined) updates.label = String(label).trim().slice(0, 100);
  if (addressLine !== undefined) updates.addressLine = String(addressLine).trim().slice(0, 200) || null;
  if (areaId !== undefined) updates.areaId = areaId || null;
  if (type !== undefined && VALID_TYPES.includes(String(type))) updates.type = String(type);
  if (notes !== undefined) updates.notes = String(notes).trim().slice(0, 500) || null;
  if (Object.keys(updates).length > 0) {
    await db.update(customerPropertiesTable).set(updates).where(eq(customerPropertiesTable.id, prop.id));
  }
  const [updated] = await db.select().from(customerPropertiesTable).where(eq(customerPropertiesTable.id, prop.id)).limit(1);
  res.json(updated);
});

// DELETE /api/customer/properties/:id
router.delete("/properties/:id", async (req, res) => {
  const id = cid(req);
  const [prop] = await db
    .select({ id: customerPropertiesTable.id })
    .from(customerPropertiesTable)
    .where(and(eq(customerPropertiesTable.id, req.params.id), eq(customerPropertiesTable.customerId, id)))
    .limit(1);
  if (!prop) { res.status(404).json({ error: "Property not found" }); return; }
  await db.delete(customerPropertiesTable).where(eq(customerPropertiesTable.id, prop.id));
  res.json({ ok: true });
});

// GET /api/customer/properties/:id — detail + request history
router.get("/properties/:id", async (req, res) => {
  const id = cid(req);
  const [prop] = await db
    .select()
    .from(customerPropertiesTable)
    .where(and(eq(customerPropertiesTable.id, req.params.id), eq(customerPropertiesTable.customerId, id)))
    .limit(1);
  if (!prop) { res.status(404).json({ error: "Property not found" }); return; }

  const requests = await db
    .select({
      id: customerRequestsTable.id,
      requestNumber: customerRequestsTable.requestNumber,
      title: customerRequestsTable.title,
      status: customerRequestsTable.status,
      categoryId: customerRequestsTable.categoryId,
      statusToken: customerRequestsTable.statusToken,
      createdAt: customerRequestsTable.createdAt,
    })
    .from(customerRequestsTable)
    .where(and(
      eq(customerRequestsTable.customerId, id),
      eq(customerRequestsTable.propertyId, prop.id),
    ))
    .orderBy(desc(customerRequestsTable.createdAt));

  // Enrich with category names
  const catIds = [...new Set(requests.map(r => r.categoryId).filter(Boolean))];
  const cats = catIds.length > 0
    ? await db.select({ id: serviceCategoriesTable.id, name: serviceCategoriesTable.name })
        .from(serviceCategoriesTable)
        .where(inArray(serviceCategoriesTable.id, catIds))
    : [];
  const catMap = Object.fromEntries(cats.map(c => [c.id, c.name]));

  // Enrich property with area name
  let areaName: string | null = null;
  if (prop.areaId) {
    const [area] = await db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, prop.areaId)).limit(1);
    areaName = area?.name ?? null;
  }

  res.json({
    property: { ...prop, areaName },
    requests: requests.map(r => ({ ...r, categoryName: catMap[r.categoryId] ?? null })),
  });
});

// ── Requests ──────────────────────────────────────────────────────────────────

// GET /api/customer/requests — all requests for this account
router.get("/requests", async (req, res) => {
  const id = cid(req);
  const requests = await db
    .select({
      id: customerRequestsTable.id,
      requestNumber: customerRequestsTable.requestNumber,
      title: customerRequestsTable.title,
      status: customerRequestsTable.status,
      categoryId: customerRequestsTable.categoryId,
      areaId: customerRequestsTable.areaId,
      propertyId: customerRequestsTable.propertyId,
      statusToken: customerRequestsTable.statusToken,
      createdAt: customerRequestsTable.createdAt,
    })
    .from(customerRequestsTable)
    .where(eq(customerRequestsTable.customerId, id))
    .orderBy(desc(customerRequestsTable.createdAt))
    .limit(200);
  res.json(requests);
});

// POST /api/customer/requests/claim — link a token-based request to this account
router.post("/requests/claim", async (req, res) => {
  const id = cid(req);
  const { statusToken } = req.body as { statusToken?: string };
  if (!statusToken?.trim()) { res.status(400).json({ error: "statusToken is required" }); return; }
  const [request] = await db
    .select({ id: customerRequestsTable.id, customerId: customerRequestsTable.customerId })
    .from(customerRequestsTable)
    .where(eq(customerRequestsTable.statusToken, statusToken.trim()))
    .limit(1);
  if (!request) { res.status(404).json({ error: "Request not found — check the tracking number or link" }); return; }
  if (request.customerId && request.customerId !== id) {
    res.status(409).json({ error: "This request is already linked to a different account" }); return;
  }
  const { propertyId } = req.body as { statusToken?: string; propertyId?: string };
  if (!request.customerId) {
    await db.update(customerRequestsTable)
      .set({ customerId: id, ...(propertyId ? { propertyId } : {}) })
      .where(eq(customerRequestsTable.id, request.id));
  } else if (propertyId && !req.body.propertyId) {
    // already claimed; just update property if provided
    await db.update(customerRequestsTable)
      .set({ propertyId })
      .where(and(eq(customerRequestsTable.id, request.id), eq(customerRequestsTable.customerId, id)));
  }
  res.json({ ok: true, requestId: request.id });
});

export default router;
