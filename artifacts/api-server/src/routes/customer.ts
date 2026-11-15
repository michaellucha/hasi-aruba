import { Router } from "express";
import {
  db,
  customerAccountsTable,
  customerPropertiesTable,
  customerRequestsTable,
  serviceCategoriesTable,
  arubaAreasTable,
  jobConversationsTable,
  jobConversationParticipantsTable,
  platformSettingsTable,
} from "@workspace/db";
import { eq, and, desc, inArray, sql } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { generateId } from "../lib/tokens";
import { createConnectCode, displayPhone } from "../lib/customerPhone";
import { whatsappEnabled } from "../lib/whatsapp/config";

const router = Router();
router.use(requireAuth("customer"));

function cid(req: Express.Request): string {
  return (req as AuthenticatedRequest).auth.sub;
}

// A session whose account no longer exists (a phone-only account that was merged into an email
// account) is signed out: the site's 401 handling sends the customer to sign in again.
router.use(async (req, res, next) => {
  const [account] = await db.select({ id: customerAccountsTable.id }).from(customerAccountsTable)
    .where(eq(customerAccountsTable.id, cid(req))).limit(1);
  if (!account) { res.status(401).json({ error: "This account no longer exists. Please sign in again." }); return; }
  next();
});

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
      whatsappId: customerAccountsTable.whatsappId,
    })
    .from(customerAccountsTable)
    .where(eq(customerAccountsTable.id, id))
    .limit(1);
  if (!account) { res.status(404).json({ error: "Account not found" }); return; }
  const { whatsappId, ...rest } = account;
  // The connected WhatsApp number (proven by a message from it), shown as "+297 555 1234".
  res.json({ ...rest, googleLinked: !!account.googleLinked, whatsapp: displayPhone(whatsappId) });
});

// POST /api/customer/whatsapp/connect-code — a one-time code this customer sends from their
// WhatsApp to connect that number to this account (15 minutes). The number is taken from the
// message Meta delivers, never from anything typed here.
router.post("/whatsapp/connect-code", async (req, res) => {
  const id = cid(req);
  const code = await createConnectCode(id);
  let waLink: string | null = null;
  if (whatsappEnabled()) {
    const [s] = await db.select({ n: platformSettingsTable.hasiWhatsappNumber }).from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1);
    const digits = String(s?.n ?? "").replace(/\D/g, "");
    if (digits && digits !== "2975000000") waLink = `https://wa.me/${digits}?text=${encodeURIComponent(`Hasi: connect ${code}`)}`;
  }
  res.json({ code, waLink, expiresInMinutes: 15 });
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

// ── Conversation endpoints ────────────────────────────────────────────────────

/**
 * GET /api/customer/conversations/unread-count
 * Total unread messages across all customer-side conversations.
 * NOTE: Must be registered BEFORE /conversations/:conversationId so Express
 * does not match the literal "unread-count" string as a conversationId param.
 */
router.get("/conversations/unread-count", async (req, res) => {
  const id = cid(req);

  // Join through customer_requests to scope to this customer account.
  // Participant userId stores requestId; filter on customer_requests.customerId.
  const rawResult = await db.execute(sql`
    SELECT COALESCE(SUM(jcp.unread_count), 0)::int AS total
    FROM job_conversation_participants jcp
    JOIN job_conversations jc ON jc.id = jcp.conversation_id
      AND jc.conversation_side = 'customer'
    JOIN customer_requests cr ON cr.id = jc.request_id
      AND cr.customer_id = ${id}
    WHERE jcp.participant_type = 'customer'
      AND jcp.user_id = cr.id
      AND jcp.removed_at IS NULL
  `);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const unreadRows: any[] = Array.isArray(rawResult) ? rawResult : (rawResult as any).rows ?? [];
  const total = unreadRows[0]?.total ?? 0;
  res.json({ unreadCount: Number(total) });
});

/**
 * GET /api/customer/conversations
 * Cursor-paginated list of all customer-side conversations for this account.
 */
router.get("/conversations", async (req, res) => {
  const id = cid(req);
  const { search, limit = "60", cursor } = req.query as {
    search?: string;
    limit?: string;
    cursor?: string;
  };

  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));

  type SQLFragment = ReturnType<typeof sql>;
  const fragments: SQLFragment[] = [
    sql`jc.conversation_side = 'customer'`,
    sql`cr.customer_id = ${id}`,
    sql`jcp.participant_type = 'customer'`,
    sql`jcp.user_id = cr.id`,
    sql`jcp.removed_at IS NULL`,
  ];

  if (cursor) {
    const cursorDate = new Date(cursor);
    if (!isNaN(cursorDate.getTime())) {
      fragments.push(sql`COALESCE(lm.msg_at, jc.created_at) < ${cursorDate}`);
    }
  }
  if (search?.trim()) {
    const term = `%${search.trim().toLowerCase()}%`;
    fragments.push(sql`(
      LOWER(cr.request_number) LIKE ${term}
      OR LOWER(cr.title)       LIKE ${term}
      OR LOWER(sc.name)        LIKE ${term}
    )`);
  }

  const whereClause = sql`WHERE ${sql.join(fragments, sql` AND `)}`;

  const rawResult = await db.execute(sql`
    WITH latest_msg AS (
      SELECT DISTINCT ON (conversation_id)
        conversation_id,
        body,
        sender_type,
        created_at AS msg_at
      FROM job_messages
      WHERE message_type <> 'internal_note'
      ORDER BY conversation_id, created_at DESC
    )
    SELECT
      jc.id,
      jc.conversation_status,
      jc.request_id,
      jc.created_at,
      lm.body         AS latest_body,
      lm.sender_type  AS latest_sender_type,
      lm.msg_at       AS latest_at,
      jcp.unread_count AS customer_unread_count,
      cr.request_number,
      cr.title         AS cr_title,
      cr.status        AS cr_status,
      sc.name          AS category_name
    FROM job_conversations jc
    JOIN customer_requests cr ON cr.id = jc.request_id
    JOIN job_conversation_participants jcp ON (
      jcp.conversation_id = jc.id
      AND jcp.participant_type = 'customer'
      AND jcp.user_id = cr.id
      AND jcp.removed_at IS NULL
    )
    LEFT JOIN latest_msg lm      ON lm.conversation_id = jc.id
    LEFT JOIN service_categories sc ON sc.id = cr.category_id
    ${whereClause}
    ORDER BY COALESCE(lm.msg_at, jc.created_at) DESC
    LIMIT ${limitNum}
  `);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = Array.isArray(rawResult) ? rawResult : (rawResult as any).rows ?? [];

  const conversations = rows.map((r) => ({
    id: r.id as string,
    conversationStatus: r.conversation_status as string,
    requestId: r.request_id as string | null,
    createdAt: r.created_at as string,
    latestMessage: r.latest_at
      ? {
          body: r.latest_body as string | null,
          senderType: r.latest_sender_type as string | null,
          createdAt: r.latest_at as string,
        }
      : null,
    customerUnreadCount: r.customer_unread_count != null ? Number(r.customer_unread_count) : 0,
    requestNumber: r.request_number as string | null,
    jobTitle: r.cr_title as string | null,
    jobStatus: r.cr_status as string | null,
    categoryName: r.category_name as string | null,
  }));

  const hasMore = conversations.length === limitNum;
  const nextCursor =
    hasMore && conversations.length > 0
      ? (conversations[conversations.length - 1].latestMessage?.createdAt ??
         conversations[conversations.length - 1].createdAt)
      : null;

  res.json({ conversations, hasMore, nextCursor });
});

/**
 * GET /api/customer/conversations/:conversationId
 * Fetch a single conversation's metadata if this customer is a participant.
 * Used for deep-link fallback when the conversation isn't in the current page.
 */
router.get("/conversations/:conversationId", async (req, res) => {
  const id = cid(req);
  const { conversationId } = req.params;

  const rawResult = await db.execute(sql`
    WITH latest_msg AS (
      SELECT DISTINCT ON (conversation_id)
        conversation_id,
        body,
        sender_type,
        created_at AS msg_at
      FROM job_messages
      WHERE conversation_id = ${conversationId}
        AND message_type <> 'internal_note'
      ORDER BY conversation_id, created_at DESC
    )
    SELECT
      jc.id,
      jc.conversation_status,
      jc.request_id,
      jc.created_at,
      lm.body         AS latest_body,
      lm.sender_type  AS latest_sender_type,
      lm.msg_at       AS latest_at,
      jcp.unread_count AS customer_unread_count,
      cr.request_number,
      cr.title         AS cr_title,
      cr.status        AS cr_status,
      sc.name          AS category_name
    FROM job_conversations jc
    JOIN customer_requests cr ON cr.id = jc.request_id
      AND cr.customer_id = ${id}
    JOIN job_conversation_participants jcp ON (
      jcp.conversation_id = jc.id
      AND jcp.participant_type = 'customer'
      AND jcp.user_id = cr.id
      AND jcp.removed_at IS NULL
    )
    LEFT JOIN latest_msg lm      ON lm.conversation_id = jc.id
    LEFT JOIN service_categories sc ON sc.id = cr.category_id
    WHERE jc.id = ${conversationId}
      AND jc.conversation_side = 'customer'
    LIMIT 1
  `);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = Array.isArray(rawResult) ? rawResult : (rawResult as any).rows ?? [];
  if (rows.length === 0) {
    return res.status(404).json({ error: "Conversation not found or access denied" });
  }

  const r = rows[0];
  return res.json({
    id: r.id as string,
    conversationStatus: r.conversation_status as string,
    requestId: r.request_id as string | null,
    createdAt: r.created_at as string,
    latestMessage: r.latest_at
      ? { body: r.latest_body as string | null, senderType: r.latest_sender_type as string | null, createdAt: r.latest_at as string }
      : null,
    customerUnreadCount: r.customer_unread_count != null ? Number(r.customer_unread_count) : 0,
    requestNumber: r.request_number as string | null,
    jobTitle: r.cr_title as string | null,
    jobStatus: r.cr_status as string | null,
    categoryName: r.category_name as string | null,
  });
});

// POST /api/customer/requests/claim — link a token-based request to this account
router.post("/requests/claim", async (req, res) => {
  const id = cid(req);
  const { statusToken, propertyId: rawPropertyId } = req.body as { statusToken?: string; propertyId?: string };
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
  const propertyId = typeof rawPropertyId === "string" && rawPropertyId.trim() ? rawPropertyId.trim() : undefined;
  if (propertyId) {
    const [ownedProperty] = await db
      .select({ id: customerPropertiesTable.id })
      .from(customerPropertiesTable)
      .where(and(eq(customerPropertiesTable.id, propertyId), eq(customerPropertiesTable.customerId, id)))
      .limit(1);
    if (!ownedProperty) {
      res.status(403).json({ error: "Selected property does not belong to this customer" });
      return;
    }
  }
  await db.update(customerRequestsTable)
    .set({ customerId: id, ...(propertyId ? { propertyId } : {}) })
    .where(eq(customerRequestsTable.id, request.id));
  res.json({ ok: true, requestId: request.id });
});

export default router;
