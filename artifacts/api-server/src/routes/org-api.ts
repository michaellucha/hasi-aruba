/**
 * Lucha ↔ Hasi server API, Lucha → Hasi direction (`/api/v1/org`).
 * Contract: Shared\hasi-team\contract\hasi-lucha-v1.yaml. Every request needs the organization's API
 * key and an HMAC signature; every write an Idempotency-Key (lib/orgApi). Endpoints are added
 * package by package; other paths answer 404 `not_found` after auth.
 */
import { Router, type Request, type Response } from "express";
import { and, asc, eq, gt, or, sql } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directAssignmentsTable, directCasesTable, directClientOrganizationsTable,
  orgStaffMembersTable, type DirectCase,
} from "@workspace/db";
import { isUniqueViolation, orgApiError, orgIdempotency, requireOrgApi, type OrgApiRequest } from "../lib/orgApi";
import {
  AREAS, TRADES, URGENCIES, appendCaseEvent, areaToAreaId, caseEventsAfter, caseView, caseVisits,
  checkStaffActor, copyCasePhotos, currentVisit, homeForExternalId, newCaseId, stageFor, tradeToDirectCategory, urgencyToPriority,
} from "../lib/orgCases";
import { masked } from "../lib/customerPrivacy";
import { providerEnabledForOrg } from "../lib/directAccess";
import { generateId } from "../lib/tokens";
import { notifyAdmin } from "../lib/notify";
import { logger } from "../lib/logger";
import { sanitizeOccupancy, type OccupancySnapshot } from "../lib/orgOccupancy";
import orgApiMoneyRouter from "./org-api-money";
import orgApiCaseControlRouter from "./org-api-case-control";
import orgApiStaffRouter from "./org-api-staff";
import orgApiMessagesRouter from "./org-api-messages";
import orgApiCoordinationRouter from "./org-api-coordination";
import orgApiStaffWhatsappRouter from "./org-api-staff-whatsapp";
import orgApiCallsRouter from "./org-api-calls";

const router = Router();
router.use(requireOrgApi(), orgIdempotency());

const orgOf = (req: Request) => (req as OrgApiRequest).orgApi.orgId;
const bad = (res: Response, message: string, details?: unknown) => orgApiError(res, 400, "invalid", message, details);

// ─── Small validators ────────────────────────────────────────────────────────

const str = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const optStr = (v: unknown, max: number) => v === undefined || v === null || (typeof v === "string" && v.length <= max);
const isDate = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;

function windowsValid(v: unknown): v is { from: string; to: string }[] {
  return Array.isArray(v) && v.length <= 20 && v.every((w) => w && isDate(w.from) && isDate(w.to) && Date.parse(w.from) < Date.parse(w.to));
}

function actorOf(v: unknown): { luchaUserId: string; displayName: string } | null | "invalid" {
  if (v === undefined || v === null) return null;
  const a = v as { luchaUserId?: unknown; displayName?: unknown };
  if (!str(a.luchaUserId, 100) || !str(a.displayName, 80)) return "invalid";
  return { luchaUserId: a.luchaUserId.trim(), displayName: a.displayName.trim() };
}

async function orgCase(req: Request): Promise<DirectCase | null> {
  const [c] = await db.select().from(directCasesTable)
    .where(and(eq(directCasesTable.id, String(req.params.caseId)), eq(directCasesTable.orgId, orgOf(req)))).limit(1);
  return c ?? null;
}

// ─── POST /cases ─────────────────────────────────────────────────────────────

router.post("/cases", async (req, res) => {
  const orgId = orgOf(req);
  const b = (req.body ?? {}) as Record<string, any>;
  if (!str(b.luchaCaseId, 100) || !ID_RE.test(b.luchaCaseId)) return bad(res, "luchaCaseId is required.");
  if (!str(b.luchaPropertyId, 100)) return bad(res, "luchaPropertyId is required.");
  if (!str(b.title, 200)) return bad(res, "title is required (at most 200 characters).");
  if (!str(b.description, 4000)) return bad(res, "description is required (at most 4000 characters).");
  if (!TRADES.includes(b.trade)) return bad(res, "trade is not one of the contract values.");
  if (!AREAS.includes(b.area)) return bad(res, "area is not one of the contract values.");
  if (!URGENCIES.includes(b.urgency)) return bad(res, "urgency must be routine, priority or urgent.");
  if (!isDate(b.reportedAt)) return bad(res, "reportedAt must be a date-time.");
  if (!optStr(b.locationNote, 150)) return bad(res, "locationNote: at most 150 characters.");
  if (!optStr(b.instructions, 2000)) return bad(res, "instructions: at most 2000 characters.");
  if (!optStr(b.address, 500)) return bad(res, "address: at most 500 characters.");
  if (b.mapLink !== undefined && b.mapLink !== null) {
    try { if (new URL(String(b.mapLink)).protocol !== "https:") throw new Error(); } catch { return bad(res, "mapLink must be an https link."); }
  }
  if (b.workWindows !== undefined && !windowsValid(b.workWindows)) return bad(res, "workWindows: each needs from < to.");
  if (b.photos !== undefined && (!Array.isArray(b.photos) || b.photos.length > 10 || !b.photos.every((p: any) => p && typeof p.url === "string"))) {
    return bad(res, "photos: at most 10, each with a url.");
  }
  let agreedPrice: number | null = null;
  if (b.agreedPrice !== undefined && b.agreedPrice !== null) {
    const amt = Number(b.agreedPrice.amount);
    if (b.agreedPrice.currency !== "AWG") return orgApiError(res, 422, "rule", "Job money is AWG only.");
    if (!Number.isFinite(amt) || amt <= 0 || Math.abs(amt * 100 - Math.round(amt * 100)) > 1e-6) return bad(res, "agreedPrice.amount must be a positive amount with at most two decimals.");
    agreedPrice = Math.round(amt * 100) / 100;
  }
  const actor = actorOf(b.createdBy);
  if (actor === "invalid") return bad(res, "createdBy needs luchaUserId and displayName.");
  // Only the contract's occupancy fields are kept (never a guest name or contact).
  let occupancy: OccupancySnapshot | null = null;
  if (b.occupancy !== undefined && b.occupancy !== null) {
    const o = sanitizeOccupancy(b.occupancy);
    if (!o.ok) return bad(res, `occupancy: ${o.message}`);
    occupancy = o.value;
  }

  const [existing] = await db.select({ id: directCasesTable.id }).from(directCasesTable)
    .where(and(eq(directCasesTable.orgId, orgId), eq(directCasesTable.luchaCaseId, b.luchaCaseId))).limit(1);
  if (existing) return orgApiError(res, 409, "conflict", "This Lucha issue already has a Hasi case.", { caseId: existing.id });

  const home = await homeForExternalId(orgId, b.luchaPropertyId.trim());
  if (!home) return orgApiError(res, 403, "forbidden", "This home is not one of the organization's homes in Hasi.");
  if (b.hostfullyPropertyUid !== undefined && b.hostfullyPropertyUid !== null && b.hostfullyPropertyUid !== home.hostfullyPropertyUid) {
    return orgApiError(res, 409, "conflict", "hostfullyPropertyUid does not match the Hostfully listing Hasi has for this home.");
  }
  if (actor && !(await checkStaffActor(orgId, actor.luchaUserId, b.luchaPropertyId.trim()))) {
    return orgApiError(res, 403, "forbidden", "createdBy is not on the staff list for this home.");
  }
  let preferred: string | null = null;
  if (b.preferredProviderId !== undefined && b.preferredProviderId !== null) {
    if (typeof b.preferredProviderId !== "string" || !(await providerEnabledForOrg(b.preferredProviderId, orgId))) {
      return orgApiError(res, 422, "rule", "preferredProviderId is not on the organization's provider list.");
    }
    preferred = b.preferredProviderId;
  }

  const caseId = newCaseId();
  const assignmentId = generateId();
  // Text from Lucha that reaches a provider has phone numbers, emails and WhatsApp links hidden.
  const instructions = typeof b.instructions === "string" && b.instructions.trim() ? masked(b.instructions.trim()) : null;
  const description = masked(b.description.trim())! + (instructions ? `\n\nInstructions: ${instructions}` : "");
  const createdBy = `Lucha Portal${actor ? ` (${actor.displayName})` : ""}`;
  let number: string;
  try {
    number = await db.transaction(async (tx) => {
      const [seq] = await tx.execute(sql`
        INSERT INTO direct_assignment_sequence (id, last_number) VALUES ('singleton', 1)
        ON CONFLICT (id) DO UPDATE SET last_number = direct_assignment_sequence.last_number + 1
        RETURNING last_number`).then((r) => r.rows as { last_number: number }[]);
      const n = `HD-${String(seq.last_number).padStart(4, "0")}`;
      await tx.insert(directCasesTable).values({
        id: caseId, orgId, luchaCaseId: b.luchaCaseId, propertyId: home.id, externalPropertyId: b.luchaPropertyId.trim(),
        trade: b.trade, area: b.area, urgency: b.urgency, reportedAt: new Date(b.reportedAt),
        workWindows: b.workWindows ?? [], instructions, occupancy, preferredProviderId: preferred,
        createdByLuchaUserId: actor?.luchaUserId ?? null, createdByName: actor?.displayName ?? null,
      });
      await tx.insert(directAssignmentsTable).values({
        id: assignmentId, assignmentNumber: n, clientOrgId: orgId, assignmentType: "direct", status: "draft",
        propertyName: home.name, title: masked(b.title.trim())!, description,
        directCategoryId: tradeToDirectCategory(b.trade), areaId: areaToAreaId(b.area), priority: urgencyToPriority(b.urgency),
        labourPrice: agreedPrice,
        mapLink: typeof b.mapLink === "string" ? b.mapLink : home.mapLink,
        locationNote: typeof b.locationNote === "string" && b.locationNote.trim() ? masked(b.locationNote.trim()) : null,
        luchaPropertyId: home.id, assignedProviderId: preferred, mediaJson: "[]", createdBy, caseId, visitKind: "normal",
      });
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor: actor ? `lucha:${actor.luchaUserId} ${actor.displayName}` : "lucha:system", actorRole: "org_api",
        action: "create_assignment", description: `${n} created from Lucha issue ${b.luchaCaseId} (case ${caseId})`,
      });
      return n;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const [dup] = await db.select({ id: directCasesTable.id }).from(directCasesTable)
        .where(and(eq(directCasesTable.orgId, orgId), eq(directCasesTable.luchaCaseId, b.luchaCaseId))).limit(1);
      if (dup) return orgApiError(res, 409, "conflict", "This Lucha issue already has a Hasi case.", { caseId: dup.id });
    }
    throw err;
  }

  await appendCaseEvent(caseId, {
    type: "case.created", stateKind: "stage", data: { number, stage: "received" },
    actorKind: actor ? "staff" : "system", actorId: actor?.luchaUserId ?? null, uniqueKey: `case.created:${caseId}`,
  });
  notifyAdmin({
    eventKey: `org_assignment_submitted:${assignmentId}`, title: "New case from Lucha Portal",
    body: `${number} — ${b.title} (${home.name})`, linkPath: `/admin/direct/assignments/${assignmentId}`, type: "quote",
  }).catch(() => {});
  if (Array.isArray(b.photos) && b.photos.length > 0) {
    void copyCasePhotos(assignmentId, b.photos).catch((err) => logger.warn({ err, caseId }, "case photos not copied"));
  }

  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, caseId)).limit(1);
  res.status(201).json(await caseView(c));
});

// ─── GET /cases?updated_since= ───────────────────────────────────────────────

router.get("/cases", async (req, res) => {
  const orgId = orgOf(req);
  const since = req.query.updated_since;
  if (!isDate(since)) return bad(res, "updated_since must be a date-time.");
  const limit = Math.min(Math.max(Number(req.query.limit ?? 100) || 100, 1), 500);
  let after: { at: Date; id: string } | null = null;
  if (typeof req.query.cursor === "string" && req.query.cursor) {
    try {
      const [at, id] = Buffer.from(req.query.cursor, "base64url").toString("utf8").split("|");
      if (!isDate(at) || !id) throw new Error();
      after = { at: new Date(at), id };
    } catch { return bad(res, "cursor is not valid."); }
  }
  const rows = await db.select().from(directCasesTable)
    .where(and(
      eq(directCasesTable.orgId, orgId),
      sql`${directCasesTable.updatedAt} >= ${new Date(since)}`,
      after ? or(gt(directCasesTable.updatedAt, after.at), and(eq(directCasesTable.updatedAt, after.at), gt(directCasesTable.id, after.id))) : undefined,
    ))
    .orderBy(asc(directCasesTable.updatedAt), asc(directCasesTable.id)).limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  res.json({
    cases: await Promise.all(page.map((c) => caseView(c))),
    nextCursor: rows.length > limit && last ? Buffer.from(`${last.updatedAt.toISOString()}|${last.id}`).toString("base64url") : null,
  });
});

// ─── GET / PATCH /cases/:caseId ──────────────────────────────────────────────

router.get("/cases/:caseId", async (req, res) => {
  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  res.json(await caseView(c));
});

router.patch("/cases/:caseId", async (req, res) => {
  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  const b = (req.body ?? {}) as Record<string, any>;
  if (b.description !== undefined && !str(b.description, 4000)) return bad(res, "description: 1 to 4000 characters.");
  if (b.urgency !== undefined && !URGENCIES.includes(b.urgency)) return bad(res, "urgency must be routine, priority or urgent.");
  if (b.workWindows !== undefined && !windowsValid(b.workWindows)) return bad(res, "workWindows: each needs from < to.");
  if (b.description === undefined && b.urgency === undefined && b.workWindows === undefined) return bad(res, "Nothing to change.");
  const visits = await caseVisits(c.id);
  const stage = stageFor(c, currentVisit(visits));
  if (["closed", "cancelled", "verifying", "work_reported"].includes(stage)) {
    return orgApiError(res, 409, "case_closed", "The work is already reported or the case is closed; message the provider instead.");
  }
  const cur = currentVisit(visits);
  await db.transaction(async (tx) => {
    await tx.update(directCasesTable).set({
      ...(b.urgency !== undefined ? { urgency: b.urgency } : {}),
      ...(b.workWindows !== undefined ? { workWindows: b.workWindows } : {}),
      updatedAt: new Date(),
    }).where(eq(directCasesTable.id, c.id));
    if (cur && (b.description !== undefined || b.urgency !== undefined)) {
      await tx.update(directAssignmentsTable).set({
        ...(b.description !== undefined ? { description: masked(b.description.trim())! + (c.instructions ? `\n\nInstructions: ${c.instructions}` : "") } : {}),
        ...(b.urgency !== undefined ? { priority: urgencyToPriority(b.urgency) } : {}),
      }).where(eq(directAssignmentsTable.id, cur.id));
    }
  });
  await appendCaseEvent(c.id, {
    type: "case.details_changed", data: { changed: Object.keys(b).filter((k) => ["description", "urgency", "workWindows"].includes(k)) },
    actorKind: "staff",
  });
  const [fresh] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, c.id)).limit(1);
  res.json(await caseView(fresh));
});

// ─── GET /cases/:caseId/events?after_sequence= ──────────────────────────────

router.get("/cases/:caseId/events", async (req, res) => {
  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  const after = Number(req.query.after_sequence);
  if (!Number.isInteger(after) || after < 0) return bad(res, "after_sequence must be a whole number ≥ 0.");
  res.json({ events: await caseEventsAfter(c, after) });
});

// ─── PUT /homes ──────────────────────────────────────────────────────────────
// Links Lucha property ids to Hasi homes on an exact Hostfully UID match only (never by name),
// never overwrites a link, never deletes; conflicts are refused per entry and Hasi admins alerted.

router.put("/homes", async (req, res) => {
  const orgId = orgOf(req);
  const { version, homes } = (req.body ?? {}) as { version?: unknown; homes?: unknown };
  if (!Number.isInteger(version) || (version as number) < 1) return bad(res, "version must be a whole number ≥ 1.");
  if (!Array.isArray(homes) || homes.length > 2000) return bad(res, "homes must be a list of at most 2000 homes.");
  const seen = new Set<string>(), seenUid = new Set<string>();
  for (const [i, h] of homes.entries()) {
    const uidOk = h?.hostfullyPropertyUid === undefined || h.hostfullyPropertyUid === null || str(h.hostfullyPropertyUid, 100);
    if (!h || !str(h.luchaPropertyId, 100) || !str(h.name, 200) || typeof h.active !== "boolean" || !uidOk
        || (h.area !== undefined && !AREAS.includes(h.area))) {
      return bad(res, `homes[${i}] is not valid (luchaPropertyId, name, active, optional hostfullyPropertyUid and area).`);
    }
    if (seen.has(h.luchaPropertyId)) return bad(res, `homes[${i}]: luchaPropertyId listed twice.`);
    if (h.hostfullyPropertyUid && seenUid.has(h.hostfullyPropertyUid)) return bad(res, `homes[${i}]: hostfullyPropertyUid listed twice.`);
    seen.add(h.luchaPropertyId);
    if (h.hostfullyPropertyUid) seenUid.add(h.hostfullyPropertyUid);
  }

  const result = await db.transaction(async (tx) => {
    const [org] = await tx.execute(sql`SELECT lucha_homes_version FROM direct_client_organizations WHERE id = ${orgId} FOR UPDATE`)
      .then((r) => r.rows as { lucha_homes_version: number }[]);
    if ((version as number) < (org?.lucha_homes_version ?? 0)) return null;
    const rels = await tx.execute(sql`
      SELECT r.id, r.external_property_id, l.hostfully_property_uid
      FROM direct_client_org_properties r
      LEFT JOIN hostfully_property_links l ON l.lucha_property_id = r.lucha_property_id
      WHERE r.client_org_id = ${orgId}`).then((r) => r.rows as { id: string; external_property_id: string | null; hostfully_property_uid: string | null }[]);
    const byExt = new Map(rels.filter((r) => r.external_property_id).map((r) => [r.external_property_id!, r]));
    const byUid = new Map(rels.filter((r) => r.hostfully_property_uid).map((r) => [r.hostfully_property_uid!, r]));
    let linked = 0, unchanged = 0;
    const unmatched: string[] = [], conflicts: { luchaPropertyId: string; reason: string }[] = [];
    for (const h of homes as { luchaPropertyId: string; hostfullyPropertyUid?: string | null; name: string; active: boolean }[]) {
      const id = h.luchaPropertyId.trim();
      const already = byExt.get(id);
      const target = h.hostfullyPropertyUid ? byUid.get(h.hostfullyPropertyUid) : undefined;
      if (already && target && already.id !== target.id) { conflicts.push({ luchaPropertyId: id, reason: "lucha_id_linked_to_another_home" }); continue; }
      if (already && h.hostfullyPropertyUid && already.hostfully_property_uid && already.hostfully_property_uid !== h.hostfullyPropertyUid) {
        conflicts.push({ luchaPropertyId: id, reason: "hostfully_uid_differs_from_link" }); continue;
      }
      if (!already && target?.external_property_id && target.external_property_id !== id) {
        conflicts.push({ luchaPropertyId: id, reason: "home_linked_to_another_lucha_id" }); continue;
      }
      const row = already ?? target;
      if (!row) { unmatched.push(id); continue; }
      await tx.execute(sql`UPDATE direct_client_org_properties SET external_property_id = ${id}, external_active = ${h.active}, updated_at = now() WHERE id = ${row.id}`);
      if (already) unchanged++; else { linked++; byExt.set(id, { ...row, external_property_id: id }); row.external_property_id = id; }
    }
    await tx.update(directClientOrganizationsTable).set({ luchaHomesVersion: version as number }).where(eq(directClientOrganizationsTable.id, orgId));
    return { linked, unchanged, unmatched, conflicts };
  });
  if (!result) return orgApiError(res, 409, "stale_state", "A newer home list version is already stored.");
  for (const c of result.conflicts) {
    notifyAdmin({
      eventKey: `org-home-conflict:${orgId}:${c.luchaPropertyId}:${c.reason}`,
      title: "Home link refused",
      body: `Lucha home ${c.luchaPropertyId} was not linked (${c.reason.replace(/_/g, " ")}). Check the organization's homes.`,
      linkPath: `/admin/direct/client-orgs/${orgId}`,
    }).catch(() => {});
  }
  res.json(result);
});

// ─── PUT /staff ──────────────────────────────────────────────────────────────

const ROLES = ["property_manager", "operations_manager", "agent"];
const E164 = /^\+[1-9]\d{6,14}$/;

router.put("/staff", async (req, res) => {
  const orgId = orgOf(req);
  const { version, staff } = (req.body ?? {}) as { version?: unknown; staff?: unknown };
  if (!Number.isInteger(version) || (version as number) < 1) return bad(res, "version must be a whole number ≥ 1.");
  if (!Array.isArray(staff) || staff.length > 500) return bad(res, "staff must be a list of at most 500 people.");
  const seen = new Set<string>();
  for (const [i, s] of staff.entries()) {
    const ok = s && str(s.luchaUserId, 100) && str(s.name, 120) && typeof s.phone === "string" && E164.test(s.phone)
      && ROLES.includes(s.role) && Array.isArray(s.homes) && s.homes.length <= 1000 && s.homes.every((h: unknown) => str(h, 100))
      && (s.language === undefined || ["en", "es", "nl"].includes(s.language));
    if (!ok) return bad(res, `staff[${i}] is not valid (luchaUserId, name, E.164 phone, role, homes, language).`);
    if (seen.has(s.luchaUserId)) return bad(res, `staff[${i}]: luchaUserId listed twice.`);
    seen.add(s.luchaUserId);
  }

  const result = await db.transaction(async (tx) => {
    const [org] = await tx.execute(sql`SELECT lucha_staff_version FROM direct_client_organizations WHERE id = ${orgId} FOR UPDATE`)
      .then((r) => r.rows as { lucha_staff_version: number }[]);
    if ((version as number) < (org?.lucha_staff_version ?? 0)) return null;
    const current = await tx.select().from(orgStaffMembersTable).where(eq(orgStaffMembersTable.orgId, orgId));
    const byUser = new Map(current.map((s) => [s.luchaUserId, s]));
    let added = 0, updated = 0, removed = 0;
    for (const s of staff as any[]) {
      const values = {
        name: s.name.trim(), phone: s.phone, role: s.role, homes: s.homes.map((h: string) => h.trim()),
        canApproveEntry: s.canApproveEntry === true, canVerify: s.canVerify === true, canConfirmPrice: s.canConfirmPrice === true,
        language: s.language === "es" ? "es" : "en",
      };
      const prev = byUser.get(s.luchaUserId);
      if (!prev) {
        await tx.insert(orgStaffMembersTable).values({ id: generateId(), orgId, luchaUserId: s.luchaUserId, ...values });
        added++;
      } else {
        // A changed phone needs a new proof from the new phone.
        await tx.update(orgStaffMembersTable).set({ ...values, ...(prev.phone !== s.phone ? { phoneVerifiedAt: null } : {}), updatedAt: new Date() })
          .where(eq(orgStaffMembersTable.id, prev.id));
        updated++;
      }
    }
    for (const prev of current) {
      if (!seen.has(prev.luchaUserId)) {
        // Missing from the list: WhatsApp access ends now and the number is deleted from Hasi.
        await tx.delete(orgStaffMembersTable).where(eq(orgStaffMembersTable.id, prev.id));
        removed++;
      }
    }
    await tx.update(directClientOrganizationsTable).set({ luchaStaffVersion: version as number }).where(eq(directClientOrganizationsTable.id, orgId));
    return { added, updated, removed };
  });
  if (!result) return orgApiError(res, 409, "stale_state", "A newer staff list version is already stored.");
  res.json(result);
});

// Money and verification (price confirmation, verification, charge flag, invoices, disputes, providers).
router.use(orgApiMoneyRouter);
// Case control, occupancy and entry (cancel, reopen, occupancy, entry approvals).
router.use(orgApiCaseControlRouter);
// Staff actions, scope and handover decisions, coordinator context (slice C2).
router.use(orgApiStaffRouter);
// Provider conversation: Lucha's messages to the provider and the backfill (slice A).
router.use(orgApiMessagesRouter);
// Lucha's AI coordinator: decisions and supervised proposal decisions (slice F).
router.use(orgApiCoordinationRouter);
// Lucha staff on the Hasi WhatsApp number: proof of the number (slice D).
router.use(orgApiStaffWhatsappRouter);
// Calls and night dispatch: call-target, bridged call outcomes, night dispatch keypad results (slice E).
router.use(orgApiCallsRouter);

router.use((_req, res) => orgApiError(res, 404, "not_found", "No such endpoint."));

export default router;
