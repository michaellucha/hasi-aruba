/**
 * Lucha ↔ Hasi cases (contract hasi-lucha-v1, events.md). A case is one Lucha issue; its visits are
 * the existing Hasi Direct assignments (direct_assignments.case_id), so the provider side, approval,
 * invoicing and fee settlement are unchanged. This file maps between the two and keeps the case
 * history (direct_case_events), which is also the Hasi → Lucha outbox.
 */
import { randomBytes } from "crypto";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directAssignmentMediaTable, directAssignmentsTable, directCaseEventsTable, directCasesTable, directClientOrgPropertiesTable,
  directJobReceiptsTable, hostfullyPropertyLinksTable, luchaPropertiesTable, orgAccountsTable, orgInvoiceLineDisputesTable, orgStaffMembersTable, providerProfilesTable,
  type DirectCase, type OrgStaffMember,
} from "@workspace/db";
import { masked } from "./customerPrivacy";
import { orgPriceConfirmation, orgPriceShown, orgPriceToConfirm } from "./directPriceConfirm";
import { ObjectStorageService } from "./objectStorage";
import { logger } from "./logger";
import { isUniqueViolation } from "./orgApi";
import { generateId } from "./tokens";

type Assignment = typeof directAssignmentsTable.$inferSelect;

export const TRADES = ["general", "ac", "plumbing", "electrical", "appliance", "painting", "cleaning", "pool", "security", "other"] as const;
export const AREAS = ["oranjestad", "noord", "eagle_beach", "palm_beach", "santa_cruz", "savaneta", "san_nicolas", "paradera", "tanki_leendert", "bubali", "piedra_plat", "anywhere"] as const;
export const URGENCIES = ["routine", "priority", "urgent"] as const;

/**
 * Trade → Hasi Direct job type (the seven of 17 Nov 2026, lib/serviceCategories.ts). The contract's
 * trades stay as they are: painting, security and other are Handyman & Maintenance; pool is Pool & Garden.
 */
export const TRADE_DIRECT_CATEGORY: Record<typeof TRADES[number], string> = {
  general: "dcat-001", ac: "dcat-002", plumbing: "dcat-003", electrical: "dcat-004", appliance: "dcat-005",
  painting: "dcat-001", cleaning: "dcat-007", pool: "dcat-008", security: "dcat-001", other: "dcat-001",
};
export const tradeToDirectCategory = (t: string) => TRADE_DIRECT_CATEGORY[t as typeof TRADES[number]] ?? "dcat-001";
/** Area code → Hasi area (area-001…012), in contract order. */
export const areaToAreaId = (a: string) => `area-${String(AREAS.indexOf(a as never) + 1).padStart(3, "0")}`;
/** Urgency → existing assignment priority. */
export const urgencyToPriority = (u: string) => (u === "urgent" ? "urgent" : u === "priority" ? "high" : "normal");

export const newCaseId = () => `cs_${randomBytes(8).toString("hex")}`;
export const newEventId = () =>`evt_${Date.now().toString(36)}${randomBytes(6).toString("hex")}`;

// ─── Homes ───────────────────────────────────────────────────────────────────

/** The organization's home for the id its own system uses; null when not mapped, disabled or inactive. */
export async function homeForExternalId(orgId: string, externalPropertyId: string) {
  const [row] = await db.select({
    id: luchaPropertiesTable.id, name: luchaPropertiesTable.name, address: luchaPropertiesTable.address, mapLink: luchaPropertiesTable.mapLink,
    hostfullyPropertyUid: hostfullyPropertyLinksTable.hostfullyPropertyUid,
  })
    .from(directClientOrgPropertiesTable)
    .innerJoin(luchaPropertiesTable, eq(directClientOrgPropertiesTable.luchaPropertyId, luchaPropertiesTable.id))
    .leftJoin(hostfullyPropertyLinksTable, eq(hostfullyPropertyLinksTable.luchaPropertyId, luchaPropertiesTable.id))
    .where(and(
      eq(directClientOrgPropertiesTable.clientOrgId, orgId),
      eq(directClientOrgPropertiesTable.externalPropertyId, externalPropertyId),
      eq(directClientOrgPropertiesTable.enabled, true),
      eq(directClientOrgPropertiesTable.externalActive, true),
      eq(luchaPropertiesTable.isActive, true),
    )).limit(1);
  return row ?? null;
}

// ─── Staff and actor checks ──────────────────────────────────────────────────

export type StaffPermission = "canApproveEntry" | "canVerify" | "canConfirmPrice";

/**
 * Contract "Actor checks": the person is on the last staff list, the case's home is in their homes,
 * and they hold the permission the action needs. Returns the staff row or null (→ 403 forbidden).
 */
export async function checkStaffActor(orgId: string, luchaUserId: string | undefined, externalPropertyId: string | null, opts: {
  permission?: StaffPermission; roles?: OrgStaffMember["role"][];
} = {}): Promise<OrgStaffMember | null> {
  if (!luchaUserId) return null;
  const [s] = await db.select().from(orgStaffMembersTable)
    .where(and(eq(orgStaffMembersTable.orgId, orgId), eq(orgStaffMembersTable.luchaUserId, luchaUserId))).limit(1);
  if (!s) return null;
  // A case whose home is not linked to the organization's own home id ("" — e.g. a Hasi-portal job of a
  // hands-off org) may only be handled by operations managers: the organization's permissions are per home
  // (Lucha Lead, 18 Nov). null means "not about one case" (a general question) and keeps the list check only.
  if (externalPropertyId === "" && s.role !== "operations_manager") return null;
  if (externalPropertyId && !(Array.isArray(s.homes) && (s.homes as string[]).includes(externalPropertyId))) return null;
  if (opts.permission && !s[opts.permission]) return null;
  if (opts.roles && !opts.roles.includes(s.role)) return null;
  return s;
}

// ─── Events (history + outbox) ───────────────────────────────────────────────

export interface CaseEventInput {
  type: string;
  stateKind?: "stage" | "next_action" | "financial" | null;
  data?: Record<string, unknown>;
  actorKind?: "staff" | "provider" | "ai" | "system" | "hasi_admin";
  actorId?: string | null;
  /** Run-once key; a second event with the same key is skipped. */
  uniqueKey?: string;
}

/** Adds an event with the case's next sequence. Returns null when uniqueKey was already used. */
export async function appendCaseEvent(caseId: string, e: CaseEventInput): Promise<{ id: string; sequence: number } | null> {
  const added = await insertCaseEvent(caseId, e);
  // Every update in the chat (Michael, 18 Nov 2026): some kinds also become a line in the visit's chat.
  if (added) {
    const { CHAT_LINE_TYPES, postCaseChatLine } = await import("./orgCaseChat");
    if (CHAT_LINE_TYPES.has(e.type)) await postCaseChatLine(added.id, e.type, e.data ?? {});
  }
  return added;
}

async function insertCaseEvent(caseId: string, e: CaseEventInput): Promise<{ id: string; sequence: number } | null> {
  try {
    return await db.transaction(async (tx) => {
      if (e.uniqueKey) {
        const [seen] = await tx.select({ id: directCaseEventsTable.id }).from(directCaseEventsTable)
          .where(eq(directCaseEventsTable.uniqueKey, e.uniqueKey)).limit(1);
        if (seen) return null;
      }
      const [c] = await tx.update(directCasesTable)
        .set({ lastSequence: sql`${directCasesTable.lastSequence} + 1`, updatedAt: new Date() })
        .where(eq(directCasesTable.id, caseId))
        .returning({ seq: directCasesTable.lastSequence });
      if (!c) throw new Error(`case ${caseId} not found`);
      const id = newEventId();
      await tx.insert(directCaseEventsTable).values({
        id, caseId, sequence: c.seq, type: e.type, stateKind: e.stateKind ?? null, data: e.data ?? {},
        actorKind: e.actorKind ?? "system", actorId: e.actorId ?? null, uniqueKey: e.uniqueKey ?? null,
      });
      return { id, sequence: c.seq };
    });
  } catch (err) {
    // Two writers with the same uniqueKey at once: the loser's transaction (and its sequence) rolls back.
    if (e.uniqueKey && isUniqueViolation(err)) return null;
    throw err;
  }
}

export function eventView(c: Pick<DirectCase, "id" | "luchaCaseId"> & { reportedAt?: Date | null }, e: typeof directCaseEventsTable.$inferSelect) {
  // A case Hasi opened (hasi:<assignmentId>): Lucha needs reportedAt in case.created to tell a new job from an
  // older one (it notifies the home's managers only for jobs reported in the last 24 hours). Events queued
  // before reportedAt was part of case.created get it here from the case.
  let data = e.data as Record<string, unknown>;
  if (e.type === "case.created" && c.luchaCaseId.startsWith("hasi:") && data && data.reportedAt == null && c.reportedAt) {
    data = { ...data, reportedAt: c.reportedAt.toISOString() };
  }
  return {
    id: e.id, type: e.type, occurredAt: e.occurredAt.toISOString(), caseId: c.id, luchaCaseId: c.luchaCaseId,
    sequence: e.sequence, stateKind: e.stateKind, data,
  };
}

export async function caseEventsAfter(c: DirectCase, afterSequence: number, limit = 500) {
  const rows = await db.select().from(directCaseEventsTable)
    .where(and(eq(directCaseEventsTable.caseId, c.id), gt(directCaseEventsTable.sequence, afterSequence)))
    .orderBy(asc(directCaseEventsTable.sequence)).limit(limit);
  return rows.map((e) => eventView(c, e));
}

// ─── Status mapping (events.md "How Hasi's states map to the contract") ──────

const STAGE: Record<string, string> = {
  draft: "received", declined: "received", invited: "offered", accepted: "assigned", in_progress: "in_progress",
  provider_marked_complete: "work_reported", changes_requested: "in_progress", completion_rejected: "in_progress",
  admin_approved: "verifying", ready_for_invoice: "closed", invoiced: "closed", cancelled: "cancelled",
};
const VISIT_STATUS: Record<string, string> = {
  accepted: "scheduled", in_progress: "in_progress", changes_requested: "in_progress", completion_rejected: "in_progress",
  provider_marked_complete: "reported", admin_approved: "approved", ready_for_invoice: "approved", invoiced: "approved", cancelled: "cancelled",
};
const PROVIDER_VISIBLE = new Set(["accepted", "in_progress", "provider_marked_complete", "changes_requested", "completion_rejected", "admin_approved", "ready_for_invoice", "invoiced"]);
const PRICE_VISIBLE = new Set(["provider_marked_complete", "changes_requested", "admin_approved", "ready_for_invoice", "invoiced"]);

export function stageFor(c: Pick<DirectCase, "blockedReason" | "cancelledAt">, current: Assignment | undefined): string {
  if (c.cancelledAt) return "cancelled";
  if (c.blockedReason) return "blocked";
  if (!current) return "received";
  if (current.status === "accepted" && current.appointmentDatetime) return "scheduled";
  // Hasi approved the work: the case waits for the property manager's verification, then closes.
  // ready_for_invoice / invoiced stay closed as before, so invoicing never waits on verification.
  if (current.status === "admin_approved" && current.orgVerification === "confirmed") return "closed";
  return STAGE[current.status] ?? "received";
}

/**
 * Hands-off organizations (lib/orgHandsOffApproval): the property manager confirmed the work of the
 * provider's CURRENT report. A confirmation given for an earlier report (before changes were requested
 * and the provider reported again) does not count.
 */
export function verifiedForCurrentReport(a: Pick<Assignment, "orgVerification" | "orgVerifiedAt" | "completionSubmittedAt">): boolean {
  return a.orgVerification === "confirmed" && !!a.orgVerifiedAt && !!a.completionSubmittedAt
    && a.orgVerifiedAt.getTime() >= a.completionSubmittedAt.getTime();
}

/** The visit the case is about now: the newest one that is not cancelled, else the newest. */
export function currentVisit(visits: Assignment[]): Assignment | undefined {
  const sorted = [...visits].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return sorted.find((v) => v.status !== "cancelled") ?? sorted[0];
}

export function parseMedia(json: string | null | undefined): { url: string; mediaType?: string }[] {
  try { const v = JSON.parse(json || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}

const storage = () => new ObjectStorageService();
/** A link valid ≥15 minutes (contract); private objects get a 20-minute signed URL. */
export async function shortLink(url: string): Promise<string | null> {
  if (!url.startsWith("/objects/")) return url.startsWith("https://") ? url : null;
  try { return await storage().getSignedDownloadURL(url, 1200); } catch { return null; }
}

export async function priceToConfirmView(a: Assignment) {
  // Hands-off organizations: an agreed-price job with materials (or another total) is confirmed too
  // (lib/directPriceConfirm handsOffPriceToConfirm / orgPriceShown).
  if (!PRICE_VISIBLE.has(a.status) || !(await orgPriceShown(a))) return null;
  const amounts = await orgPriceToConfirm(a);
  if (!amounts) return null;
  const confirmation = await orgPriceConfirmation(a);
  const receipts = await db.select().from(directJobReceiptsTable)
    .where(eq(directJobReceiptsTable.assignmentId, a.id)).orderBy(asc(directJobReceiptsTable.createdAt));
  return {
    work: amounts.labour, materials: amounts.materials, total: amounts.total, currency: "AWG" as const,
    receipts: await Promise.all(receipts.map(async (r) => ({
      receiptId: r.id, amount: r.amountLocal ?? 0, label: masked(r.supplier?.trim() || r.description?.trim() || null),
      url: r.storageKey ? await shortLink(r.storageKey) : null,
    }))),
    confirmedAt: confirmation?.at.toISOString() ?? null,
    confirmedBy: confirmation ? await confirmerName(a, confirmation.by) : null,
  };
}

/**
 * Who confirmed, as Lucha may see it. The audit row keeps "lucha:<id> <name>" for the API and the
 * login email for an org-portal user (that row format stays: orgPriceConfirmation matches on it);
 * Lucha gets the portal user's account name, never the email.
 */
async function confirmerName(a: Assignment, by: string): Promise<string | null> {
  if (by.startsWith("lucha:")) return by.replace(/^lucha:\S+\s*/, "") || null;
  if (!a.clientOrgId) return null;
  const [acct] = await db.select({ name: orgAccountsTable.name }).from(orgAccountsTable)
    .where(and(eq(orgAccountsTable.email, by), eq(orgAccountsTable.orgId, a.clientOrgId))).limit(1);
  const name = acct?.name?.trim();
  return name && !name.includes("@") ? masked(name) ?? null : null;
}

export async function caseVisits(caseId: string): Promise<Assignment[]> {
  return db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, caseId)).orderBy(asc(directAssignmentsTable.createdAt));
}

/** The contract's `Case`. Never the provider's phone or email, Hasi's fee or admin notes. */
export async function caseView(c: DirectCase, visitsIn?: Assignment[]) {
  const visits = visitsIn ?? await caseVisits(c.id);
  const cur = currentVisit(visits);
  const providerId = cur && PROVIDER_VISIBLE.has(cur.status) ? cur.assignedProviderId : null;
  const [provider] = providerId
    ? await db.select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName })
        .from(providerProfilesTable).where(eq(providerProfilesTable.id, providerId)).limit(1)
    : [];
  const priceToConfirm = cur ? await priceToConfirmView(cur) : null;
  let financialStatus = "none";
  if (cur) {
    if (cur.status === "provider_marked_complete" && priceToConfirm && !priceToConfirm.confirmedAt) financialStatus = "price_to_confirm";
    else if (cur.status === "admin_approved" || cur.status === "ready_for_invoice") financialStatus = "approved";
    else if (cur.status === "invoiced") financialStatus = "invoiced";
  }
  // events.md: a flagged charge → held, a disputed invoice line → disputed (any visit of the case).
  if (visits.some((v) => v.chargeFlaggedAt && v.status !== "cancelled")) financialStatus = "held";
  if (visits.length > 0) {
    const [open] = await db.select({ id: orgInvoiceLineDisputesTable.id }).from(orgInvoiceLineDisputesTable)
      .where(and(inArray(orgInvoiceLineDisputesTable.assignmentId, visits.map((v) => v.id)), isNull(orgInvoiceLineDisputesTable.resolvedAt))).limit(1);
    if (open) financialStatus = "disputed";
  }
  return {
    caseId: c.id,
    luchaCaseId: c.luchaCaseId,
    number: (visits[0] ?? cur)?.assignmentNumber ?? null,
    stage: stageFor(c, cur),
    financialStatus,
    nextAction: c.nextAction ?? null,
    provider: provider ? { providerId: provider.id, displayName: masked(provider.displayName) } : null,
    visits: await Promise.all(visits.filter((v) => Boolean(VISIT_STATUS[v.status]))
      .map(async (v) => ({
        visitId: v.id,
        kind: v.visitKind === "corrective" ? "corrective" : "normal",
        status: VISIT_STATUS[v.status],
        reportedAt: v.completionSubmittedAt?.toISOString(),
        description: v.completionSubmittedAt ? masked(v.completionDescription) ?? undefined : undefined,
        media: v.completionSubmittedAt
          ? (await Promise.all(parseMedia(v.completionImagesJson).map(async (m) => ({ url: await shortLink(m.url), mediaType: m.mediaType === "video" ? "video" : "photo" }))))
              .filter((m): m is { url: string; mediaType: "photo" | "video" } => Boolean(m.url))
          : [],
      }))),
    priceToConfirm,
    sequence: c.lastSequence,
    updatedAt: c.updatedAt.toISOString(),
  };
}

// ─── API actors and visits ───────────────────────────────────────────────────

export type ApiActor = { luchaUserId: string; displayName: string };
const nonEmpty = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;

/** The contract's StaffActor from a request body; null when missing or not valid. */
export function apiActorOf(v: unknown): ApiActor | null {
  const a = (v ?? {}) as { luchaUserId?: unknown; displayName?: unknown };
  if (!nonEmpty(a.luchaUserId, 100) || !nonEmpty(a.displayName, 80)) return null;
  return { luchaUserId: a.luchaUserId.trim(), displayName: a.displayName.trim() };
}

/** How Hasi records an API actor (priceToConfirmView strips the "lucha:<id> " prefix). */
export const apiActorTag = (a: ApiActor) => `lucha:${a.luchaUserId} ${a.displayName}`;

/** A visit (a case's assignment) of this organization, with its case; null → 404. */
export async function orgCaseVisit(orgId: string, visitId: string): Promise<{ a: Assignment; c: DirectCase } | null> {
  const [a] = await db.select().from(directAssignmentsTable)
    .where(and(eq(directAssignmentsTable.id, visitId), eq(directAssignmentsTable.clientOrgId, orgId))).limit(1);
  if (!a?.caseId) return null;
  const [c] = await db.select().from(directCasesTable)
    .where(and(eq(directCasesTable.id, a.caseId), eq(directCasesTable.orgId, orgId))).limit(1);
  return c ? { a, c } : null;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * A new draft visit under a case, copied from an earlier visit (job type, area, home, photos):
 * a corrective visit after "not fixed" or a reopen, or a normal visit when a cancelled case is
 * reopened. Runs inside the caller's transaction; returns the new id and HD number. A Hasi admin
 * sends the draft as with any new case (hands-off organizations: Hasi offers it itself, lib/orgHandsOff).
 */
export async function insertCaseVisit(tx: Tx, p: {
  caseId: string; orgId: string; from: Assignment; kind: "normal" | "corrective"; followsAssignmentId: string | null;
  title: string; description: string; labourPrice: number | null; assignedProviderId: string | null;
  createdBy: string; auditActor: string; auditDescription: (number: string) => string;
}): Promise<{ id: string; number: string }> {
  const id = generateId();
  const [seq] = await tx.execute(sql`
    INSERT INTO direct_assignment_sequence (id, last_number) VALUES ('singleton', 1)
    ON CONFLICT (id) DO UPDATE SET last_number = direct_assignment_sequence.last_number + 1
    RETURNING last_number`).then((r) => r.rows as { last_number: number }[]);
  const number = `HD-${String(seq.last_number).padStart(4, "0")}`;
  const a = p.from;
  await tx.insert(directAssignmentsTable).values({
    id, assignmentNumber: number, clientOrgId: p.orgId, assignmentType: "direct", status: "draft",
    propertyName: a.propertyName, title: p.title.slice(0, 200), description: p.description,
    categoryId: a.categoryId, directCategoryId: a.directCategoryId, areaId: a.areaId, priority: a.priority,
    labourPrice: p.labourPrice,
    mapLink: a.mapLink, locationNote: a.locationNote, luchaPropertyId: a.luchaPropertyId, mediaJson: a.mediaJson,
    assignedProviderId: p.assignedProviderId, createdBy: p.createdBy,
    caseId: p.caseId, visitKind: p.kind, followsAssignmentId: p.followsAssignmentId,
  });
  const media = await tx.select().from(directAssignmentMediaTable).where(eq(directAssignmentMediaTable.assignmentId, a.id));
  if (media.length > 0) {
    await tx.insert(directAssignmentMediaTable).values(media.map((m) => ({ id: generateId(), assignmentId: id, url: m.url, mediaType: m.mediaType }))).onConflictDoNothing();
  }
  await tx.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: id, actor: p.auditActor, actorRole: "org_api", action: "create_assignment",
    description: p.auditDescription(number),
  });
  return { id, number };
}

export async function casesByIds(orgId: string, ids: string[]) {
  if (ids.length === 0) return [];
  return db.select().from(directCasesTable).where(and(eq(directCasesTable.orgId, orgId), inArray(directCasesTable.id, ids)));
}

// ─── Photos from Lucha ───────────────────────────────────────────────────────

const PHOTO_MAX_BYTES = 15 * 1024 * 1024;
const PHOTO_TYPES = /^(image\/(jpeg|png|webp|heic|heif)|video\/(mp4|quicktime|3gpp))$/;
type Fetcher = typeof fetch;
let fetcher: Fetcher = (...a) => fetch(...a);
export function setCasePhotoFetcherForTests(f?: Fetcher) { fetcher = f ?? ((...a) => fetch(...a)); }

/** The response body, or null as soon as it passes `max` bytes (the download is cancelled). */
export async function readCapped(r: Response, max: number): Promise<Buffer | null> {
  if (!r.body) return Buffer.alloc(0);
  const reader = r.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts, total);
}

export type LuchaFileCopy ={ ok: true; key: string; type: string } | { ok: false; reason: "host" | "rejected" | "failed" };

/**
 * Copies one file from a Lucha signed link into Hasi's private storage under `dir`. Only https links
 * on hosts in LUCHA_MEDIA_HOSTS are fetched (no other server is ever called); the content type must
 * match `types` and the file be at most 15 MB. "host": link not allowed; "rejected": wrong type, size
 * or an error answer; "failed": the download or the save did not work (worth retrying).
 */
export async function copyLuchaFile(rawUrl: string, types: RegExp, dir: string, logCtx: Record<string, unknown> = {}): Promise<LuchaFileCopy> {
  const hosts = (process.env.LUCHA_MEDIA_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  let u: URL;
  try { u = new URL(rawUrl); } catch { return { ok: false, reason: "host" }; }
  if (u.protocol !== "https:" || !hosts.includes(u.hostname.toLowerCase())) {
    logger.warn({ ...logCtx, host: u.hostname }, "Lucha file skipped: host not in LUCHA_MEDIA_HOSTS");
    return { ok: false, reason: "host" };
  }
  try {
    const r = await fetcher(u.toString(), { redirect: "error", signal: AbortSignal.timeout(20_000) });
    const type = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const len = Number(r.headers.get("content-length") ?? 0);
    if (!r.ok || !types.test(type) || len > PHOTO_MAX_BYTES) {
      await r.body?.cancel().catch(() => {});
      return { ok: false, reason: "rejected" };
    }
    // Read with a cap: a server that sends no (or a wrong) content-length is cut off past 15 MB.
    const buf = await readCapped(r, PHOTO_MAX_BYTES);
    if (!buf || buf.length === 0) return { ok: false, reason: "rejected" };
    const ext = type.split("/")[1].replace("quicktime", "mov").replace("jpeg", "jpg");
    const key = await storage().saveBufferAsPrivateObject(buf, `${dir}/${randomBytes(8).toString("hex")}.${ext}`, type, 30_000);
    return { ok: true, key, type };
  } catch (err) {
    logger.warn({ err, ...logCtx }, "Lucha file copy failed");
    return { ok: false, reason: "failed" };
  }
}

/**
 * Lucha's photo links are signed and valid ~1 hour, so Hasi copies the files at once. Only https
 * links on hosts in LUCHA_MEDIA_HOSTS are fetched (no other server is ever called); others are skipped.
 */
export async function copyCasePhotos(assignmentId: string, photos: { url: string; mediaType?: string }[]): Promise<number> {
  const saved: { url: string; mediaType: string }[] = [];
  for (const p of photos.slice(0, 10)) {
    const r = await copyLuchaFile(p.url, PHOTO_TYPES, `direct-cases/${assignmentId}`, { assignmentId });
    if (r.ok) saved.push({ url: r.key, mediaType: r.type.startsWith("video/") ? "video" : "photo" });
  }
  if (saved.length > 0) {
    const { directAssignmentMediaTable } = await import("@workspace/db");
    await db.insert(directAssignmentMediaTable).values(saved.map((m) => ({ id: `dam_${randomBytes(8).toString("hex")}`, assignmentId, url: m.url, mediaType: m.mediaType }))).onConflictDoNothing();
    const [a] = await db.select({ mediaJson: directAssignmentsTable.mediaJson }).from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId)).limit(1);
    await db.update(directAssignmentsTable).set({ mediaJson: JSON.stringify([...parseMedia(a?.mediaJson), ...saved]) }).where(eq(directAssignmentsTable.id, assignmentId));
  }
  return saved.length;
}
