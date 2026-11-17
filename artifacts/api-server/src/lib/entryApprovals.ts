/**
 * Entry approvals from the organization (contract EntryApproval, plan §7.4). An approval names one
 * visit and one window. Its access (method, code, instructions) is stored encrypted
 * (lib/credential-crypto) and reaches the provider only through the existing property-access card
 * in the provider's job chat: a job_property_access_grants row (expires at the window's end), fetched
 * per view and logged, never mirrored to WhatsApp. The card is posted when the window opens (30 min
 * before its start). The access is dropped (ciphertext deleted, grant revoked) when the approval is
 * revoked or expires, and when the visit is approved, declined, released or cancelled.
 */
import { and, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import {
  db, directAssignmentsTable, directCasesTable, directEntryApprovalsTable, jobMessagesTable, jobPropertyAccessGrantsTable,
  jobPropertyAccessViewsTable, luchaPropertiesTable, orgAccountsTable, type DirectEntryApproval,
} from "@workspace/db";
import { decryptCredential, encryptCredential } from "./credential-crypto";
import { fanOutSse, openJobConversation, publishJobEvent, serializeMessage } from "./chatService";
import { appendCaseEvent } from "./orgCases";
import { requireStaffAction } from "./orgStaffActions";
import { formatWindow } from "./orgOccupancy";
import { notify } from "./notify";
import { providerEnabledForOrg } from "./directAccess";
import { generateId } from "./tokens";
import { logger } from "./logger";

export const ACCESS_METHODS = ["smart_lock", "keybox", "key_pickup", "person"] as const;
export type AccessMethod = typeof ACCESS_METHODS[number];
export interface EntryAccess { method: AccessMethod; code: string | null; instructions: string | null }

/** The card appears this long before the window starts. */
export const ENTRY_ACCESS_LEAD_MS = 30 * 60_000;
/** Visit statuses in which the provider may be shown the access (the provider confirmed the visit). */
export const ACCESS_SHOWN_STATUSES = ["accepted", "in_progress", "provider_marked_complete", "changes_requested", "completion_rejected"];
/** Statuses that end the approval (the existing property-access rule plus decline). */
const ENDING_STATUS: Record<string, string> = {
  declined: "declined", cancelled: "cancelled", admin_approved: "visit_approved", ready_for_invoice: "visit_approved", invoiced: "visit_approved",
};
/** Endings that were not planned: if the provider saw the code, Lucha is asked to change it. */
const CODE_CHANGE_REASONS = new Set(["revoked", "revoked_by_hasi", "cancelled", "released", "declined"]);

export function encryptAccess(code: string | null, instructions: string | null): string | null {
  if (!code && !instructions) return null;
  return encryptCredential(JSON.stringify({ code, instructions }));
}

function decryptAccess(row: Pick<DirectEntryApproval, "accessMethod" | "accessEnc">): EntryAccess | null {
  if (!row.accessMethod) return null;
  let code: string | null = null, instructions: string | null = null;
  if (row.accessEnc) {
    const plain = JSON.parse(decryptCredential(row.accessEnc) ?? "{}") as { code?: string | null; instructions?: string | null };
    code = plain.code ?? null;
    instructions = plain.instructions ?? null;
  }
  return { method: row.accessMethod as AccessMethod, code, instructions };
}

const METHOD_LABEL: Record<AccessMethod, string> = {
  smart_lock: "Smart lock", keybox: "Key box", key_pickup: "Key pick-up", person: "Someone lets you in",
};

/**
 * For the provider's credentials view (routes/chat.ts): null when the grant is not an entry
 * approval's; "ended" when the approval ended or its access was dropped; else the access in the
 * card's shape (no alarm code).
 */
export async function entryAccessForGrant(grantId: string): Promise<null | "ended" | {
  smartLockCode: string | null; keyboxCode: string | null; alarmCode: null; sensitiveNotes: string | null;
}> {
  const [ap] = await db.select().from(directEntryApprovalsTable).where(eq(directEntryApprovalsTable.grantId, grantId)).limit(1);
  if (!ap) return null;
  if (ap.endedAt || !ap.accessMethod || ap.accessDroppedAt || ap.windowTo.getTime() <= Date.now()) return "ended";
  const access = decryptAccess(ap);
  if (!access) return "ended";
  const notes = [
    access.method === "key_pickup" || access.method === "person" ? `${METHOD_LABEL[access.method]}${access.code ? `: ${access.code}` : ""}` : null,
    access.instructions,
  ].filter(Boolean).join("\n");
  return {
    smartLockCode: access.method === "smart_lock" ? access.code : null,
    keyboxCode: access.method === "keybox" ? access.code : null,
    alarmCode: null,
    sensitiveNotes: notes || null,
  };
}

/**
 * Ends one approval: access deleted, its card's grant revoked (open chats clear the code at once).
 * Hasi-side endings are told to Lucha (`entry_approval.ended`); if the provider viewed the code and
 * the ending was not planned, Lucha gets `access.code_change_needed` (never a code). Returns false
 * when it had already ended.
 */
export async function endEntryApproval(ap: DirectEntryApproval, reason: string, by: string | null = null): Promise<boolean> {
  const now = new Date();
  const [ended] = await db.update(directEntryApprovalsTable)
    .set({ endedAt: now, endReason: reason, endedBy: by, accessEnc: null, accessDroppedAt: ap.accessMethod ? now : null })
    .where(and(eq(directEntryApprovalsTable.id, ap.id), isNull(directEntryApprovalsTable.endedAt)))
    .returning();
  if (!ended) return false;
  let viewed = false;
  if (ap.grantId) {
    const revoked = await db.update(jobPropertyAccessGrantsTable).set({ revokedAt: now })
      .where(and(eq(jobPropertyAccessGrantsTable.id, ap.grantId), isNull(jobPropertyAccessGrantsTable.revokedAt)))
      .returning({ id: jobPropertyAccessGrantsTable.id, conversationId: jobPropertyAccessGrantsTable.conversationId });
    for (const g of revoked) fanOutSse(g.conversationId, "property_access_revoked", { grantId: g.id });
    const [v] = await db.select({ id: jobPropertyAccessViewsTable.id }).from(jobPropertyAccessViewsTable)
      .where(eq(jobPropertyAccessViewsTable.grantId, ap.grantId)).limit(1);
    viewed = Boolean(v);
  }
  try {
    if (reason !== "revoked") {
      await appendCaseEvent(ap.caseId, {
        type: "entry_approval.ended", data: { visitId: ap.assignmentId, approvalId: ap.id, reason },
        uniqueKey: `entry_approval.ended:${ap.id}`,
      });
    }
    if (viewed && CODE_CHANGE_REASONS.has(reason)) {
      const text = `The provider viewed the access for this visit and the entry approval ended (${reason.replace(/_/g, " ")}). Change the code.`;
      const added = await appendCaseEvent(ap.caseId, {
        type: "access.code_change_needed", data: { visitId: ap.assignmentId, reason: text },
        uniqueKey: `access.code_change_needed:${ap.id}`,
      });
      // A Lucha person changes the code and marks the staff action done (POST .../staff-actions/{id}).
      const [c] = added ? await db.select().from(directCasesTable).where(eq(directCasesTable.id, ap.caseId)).limit(1) : [];
      if (c) await requireStaffAction(c, { kind: "code_change", subjectKey: `code_change:${ap.id}`, visitId: ap.assignmentId, refId: ap.id, data: { text } });
    }
  } catch (err) {
    logger.warn({ err: String(err), approvalId: ap.id }, "entry approval end: case event not recorded");
  }
  if (reason === "revoked" || reason === "revoked_by_hasi") {
    publishJobEvent({
      directAssignmentId: ap.assignmentId, side: "provider", eventKey: `entry_revoked:${ap.id}`,
      body: `Entry for ${formatWindow(ap.windowFrom, ap.windowTo)} is no longer approved. Do not enter the home; Hasi will contact you.`,
      notificationLevel: "critical",
    }).catch(() => {});
  }
  return true;
}

const REASON_FOR_WHY: Record<string, string> = {
  "job cancelled": "cancelled", "completion approved": "visit_approved", "provider declined": "declined", "provider reassigned": "released",
};

/**
 * Called whenever a job's property access is revoked (lib/propertyAccess): its entry approvals end
 * too (only those for `providerId` when given). Never throws.
 */
export async function endEntryApprovalsForJob(assignmentId: string, why: string, providerId?: string): Promise<number> {
  try {
    const rows = await db.select().from(directEntryApprovalsTable)
      .where(and(eq(directEntryApprovalsTable.assignmentId, assignmentId), isNull(directEntryApprovalsTable.endedAt)));
    let n = 0;
    for (const ap of rows) {
      if (providerId && ap.providerId && ap.providerId !== providerId) continue;
      if (await endEntryApproval(ap, REASON_FOR_WHY[why] ?? why.replace(/\s+/g, "_"))) n++;
    }
    return n;
  } catch (err) {
    logger.warn({ err: String(err), assignmentId }, "Failed to end entry approvals");
    return 0;
  }
}

/** A Hasi admin revoked the card in the job chat: the approval behind it ends too. Never throws. */
export async function endEntryApprovalForGrant(grantId: string, by: string | null): Promise<void> {
  try {
    const [ap] = await db.select().from(directEntryApprovalsTable)
      .where(and(eq(directEntryApprovalsTable.grantId, grantId), isNull(directEntryApprovalsTable.endedAt))).limit(1);
    if (ap) await endEntryApproval(ap, "revoked_by_hasi", by);
  } catch (err) {
    logger.warn({ err: String(err), grantId }, "Failed to end entry approval for grant");
  }
}

/**
 * Posts the property-access card for an approval whose window has opened, in the provider's job
 * chat (opened if needed, like acceptance does). Returns true when a card was posted.
 */
export async function openEntryAccess(ap: DirectEntryApproval, now = new Date()): Promise<boolean> {
  if (ap.endedAt || ap.grantId || !ap.accessMethod) return false;
  if (now.getTime() < ap.windowFrom.getTime() - ENTRY_ACCESS_LEAD_MS || now.getTime() >= ap.windowTo.getTime()) return false;
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, ap.assignmentId)).limit(1);
  if (!a || !a.assignedProviderId || !a.luchaPropertyId || !ACCESS_SHOWN_STATUSES.includes(a.status)) return false;
  if (ap.providerId && a.assignedProviderId !== ap.providerId) return false;
  if (!(await providerEnabledForOrg(a.assignedProviderId, a.clientOrgId))) return false;
  const [property] = await db.select({ id: luchaPropertiesTable.id, name: luchaPropertiesTable.name, address: luchaPropertiesTable.address, mapLink: luchaPropertiesTable.mapLink })
    .from(luchaPropertiesTable).where(eq(luchaPropertiesTable.id, a.luchaPropertyId)).limit(1);
  if (!property) return false;

  const orgUsers = await db.select({ id: orgAccountsTable.id }).from(orgAccountsTable)
    .where(and(eq(orgAccountsTable.orgId, a.clientOrgId), eq(orgAccountsTable.isActive, true)));
  const conversationId = await openJobConversation({
    jobType: "direct", directAssignmentId: a.id, providerId: a.assignedProviderId, conversationType: "direct",
    providerUserId: a.assignedProviderId, orgAccountIds: orgUsers.map((u) => u.id), organizationId: a.clientOrgId,
  });
  const grantId = generateId(), messageId = generateId();
  // The card shows no code: only the home, the method and the approved window.
  const body = JSON.stringify({
    grantId, propertyName: property.name, address: property.address, mapLink: property.mapLink ?? null,
    accessInstructions: `${METHOD_LABEL[ap.accessMethod as AccessMethod] ?? "Access"} · entry approved by Lucha for ${formatWindow(ap.windowFrom, ap.windowTo)}.${ap.guestsStaying ? " Guests are staying: knock first and keep noise low." : ""}`,
    expiresAt: ap.windowTo.toISOString(),
  });
  const posted = await db.transaction(async (tx) => {
    const claimed = await tx.update(directEntryApprovalsTable).set({ grantId })
      .where(and(eq(directEntryApprovalsTable.id, ap.id), isNull(directEntryApprovalsTable.grantId), isNull(directEntryApprovalsTable.endedAt)))
      .returning({ id: directEntryApprovalsTable.id });
    if (claimed.length === 0) return false;
    await tx.insert(jobMessagesTable).values({
      id: messageId, conversationId, senderType: "admin", senderUserId: null, messageType: "property_access", body, notificationLevel: "critical",
    });
    await tx.insert(jobPropertyAccessGrantsTable).values({
      id: grantId, conversationId, messageId, jobId: a.id, propertyId: property.id,
      sharedByAdminId: `lucha:${ap.approvedByLuchaUserId} ${ap.approvedByName}`, assignedProviderId: a.assignedProviderId!, expiresAt: ap.windowTo,
    });
    return true;
  });
  if (!posted) return false;
  const [saved] = await db.select().from(jobMessagesTable).where(eq(jobMessagesTable.id, messageId)).limit(1);
  if (saved) fanOutSse(conversationId, "message", serializeMessage(saved, []));
  await db.execute(sql`
    UPDATE job_conversation_participants SET unread_count = unread_count + 1, unread_since = COALESCE(unread_since, NOW())
    WHERE conversation_id = ${conversationId} AND participant_type = 'provider' AND removed_at IS NULL`);
  notify({
    recipientType: "provider", recipientId: a.assignedProviderId, eventKey: `property_access:${grantId}:shared`,
    title: "Property Access Shared", body: "Property access information is available for your assigned job.",
    linkPath: `/provider/direct/${a.id}`, type: "chat",
  }).catch(() => {});
  return true;
}

/**
 * Every 15 s with the case sync: ends approvals whose window passed, whose visit ended (approved,
 * declined, cancelled) or whose provider changed (released), and posts cards for windows that
 * opened. Returns how many approvals changed.
 */
export async function entryApprovalTick(now = new Date()): Promise<number> {
  const rows = await db.select({ ap: directEntryApprovalsTable, status: directAssignmentsTable.status, provider: directAssignmentsTable.assignedProviderId, cancelledAt: directCasesTable.cancelledAt })
    .from(directEntryApprovalsTable)
    .innerJoin(directAssignmentsTable, eq(directAssignmentsTable.id, directEntryApprovalsTable.assignmentId))
    .innerJoin(directCasesTable, eq(directCasesTable.id, directEntryApprovalsTable.caseId))
    .where(and(isNull(directEntryApprovalsTable.endedAt), or(
      lte(directEntryApprovalsTable.windowTo, now),
      inArray(directAssignmentsTable.status, Object.keys(ENDING_STATUS)),
      isNotNull(directCasesTable.cancelledAt),
      and(isNotNull(directEntryApprovalsTable.providerId), sql`${directAssignmentsTable.assignedProviderId} IS DISTINCT FROM ${directEntryApprovalsTable.providerId}`),
      and(isNotNull(directEntryApprovalsTable.accessMethod), isNull(directEntryApprovalsTable.grantId),
        lte(directEntryApprovalsTable.windowFrom, new Date(now.getTime() + ENTRY_ACCESS_LEAD_MS))),
    )))
    .limit(200);
  let n = 0;
  for (const { ap, status, provider, cancelledAt } of rows) {
    try {
      let reason: string | null = ENDING_STATUS[status] ?? null;
      if (!reason && cancelledAt) reason = "cancelled";
      if (!reason && ap.providerId && provider !== ap.providerId) reason = "released";
      if (!reason && ap.windowTo.getTime() <= now.getTime()) reason = "expired";
      if (reason) { if (await endEntryApproval(ap, reason)) n++; continue; }
      if (await openEntryAccess(ap, now)) n++;
    } catch (err) {
      logger.warn({ err: String(err), approvalId: ap.id }, "entry approval tick failed");
    }
  }
  return n;
}
