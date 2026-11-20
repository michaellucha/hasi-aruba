/**
 * The contract's CaseContext (GET /cases/{id}/context, and the `snapshot` of every
 * POST {Lucha}/api/integrations/hasi/coordinate). Moved here from routes/org-api-staff.ts so both use
 * the same builder. Built only from what Lucha may see: the Case view, the visit time and due date (or
 * the commitments Lucha's coordinator recorded for the current visit), the job chat with the provider
 * (Hasi's internal notes and access cards left out, contact details hidden), completion media and
 * receipts (short links), approvals and open staff actions. Never a provider's phone or email, guest
 * data, access codes, Hasi's fee or the provider's earnings.
 */
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import {
  db, directEntryApprovalsTable, directJobReceiptsTable, directLabourPriceRequestsTable, jobConversationsTable, jobMessagesTable,
  type DirectCase,
} from "@workspace/db";
import { caseView, caseVisits, currentVisit, parseMedia, shortLink } from "./orgCases";
import { openStaffActions, staffActionView } from "./orgStaffActions";
import { appointmentInstant, operationalOccupancySnapshot } from "./orgOccupancy";
import { masked } from "./customerPrivacy";
import { messageViews } from "./orgCaseMessages";

const MESSAGE_LIMIT = 30;
const ACTIVE_STATUSES = ["accepted", "in_progress", "changes_requested", "completion_rejected", "provider_marked_complete"];
const APPROVED = ["admin_approved", "ready_for_invoice", "invoiced"];
const nameOf = (tagged: string | null | undefined) => (tagged?.startsWith("lucha:") ? tagged.replace(/^lucha:\S+\s*/, "") || "Lucha" : "Hasi");

/** Commitments the coordinator recorded on the case (direct_cases.commitments). */
export interface StoredCommitments { arrivalBy?: string; completeBy?: string; visitId?: string | null; source?: string; at?: string }
export const commitmentsOf = (c: Pick<DirectCase, "commitments">): StoredCommitments => {
  const v = c.commitments as StoredCommitments | null;
  return v && typeof v === "object" ? v : {};
};

export async function buildCaseContext(c: DirectCase) {
  const visits = await caseVisits(c.id);
  const view = await caseView(c, visits);
  const cur = currentVisit(visits);
  const ids = visits.map((v) => v.id);

  // Commitments: the provider's visit time and the requested completion date (end of that day, Aruba);
  // a commitment Lucha's coordinator recorded for the current visit replaces them.
  const arrival = cur && ACTIVE_STATUSES.includes(cur.status) ? appointmentInstant(cur.appointmentDatetime) : null;
  const due = cur?.requestedCompletionDate && /^\d{4}-\d{2}-\d{2}$/.test(cur.requestedCompletionDate.slice(0, 10))
    ? new Date(`${cur.requestedCompletionDate.slice(0, 10)}T23:59:00-04:00`) : null;
  const commitments: { arrivalBy?: string; completeBy?: string } = {
    ...(arrival ? { arrivalBy: arrival.toISOString() } : {}),
    ...(due && !Number.isNaN(due.getTime()) && cur && !APPROVED.includes(cur.status) && cur.status !== "cancelled" ? { completeBy: due.toISOString() } : {}),
  };
  const stored = commitmentsOf(c);
  if (cur && stored.visitId === cur.id && cur.status !== "cancelled") {
    if (stored.arrivalBy && ACTIVE_STATUSES.includes(cur.status)) commitments.arrivalBy = stored.arrivalBy;
    if (stored.completeBy && !APPROVED.includes(cur.status)) commitments.completeBy = stored.completeBy;
  }

  // Messages: the newest of the case's job chats (oldest first), never internal notes or access cards.
  const convs = ids.length ? await db.select({ id: jobConversationsTable.id, visitId: jobConversationsTable.directAssignmentId }).from(jobConversationsTable)
    .where(and(inArray(jobConversationsTable.directAssignmentId, ids), eq(jobConversationsTable.jobType, "direct"))) : [];
  const msgs = convs.length ? (await db.select().from(jobMessagesTable)
    .where(and(inArray(jobMessagesTable.conversationId, convs.map((x) => x.id)), ne(jobMessagesTable.messageType, "internal_note"),
      ne(jobMessagesTable.messageType, "property_access"), isNull(jobMessagesTable.removedAt)))
    .orderBy(desc(jobMessagesTable.createdAt)).limit(MESSAGE_LIMIT)).reverse() : [];
  // The contract Message, as in the Provider conversation backfill (lib/orgCaseMessages).
  const messages = await messageViews(msgs);

  // Evidence: the provider's completion photos, note and receipts per visit.
  const receipts = ids.length ? await db.select().from(directJobReceiptsTable).where(inArray(directJobReceiptsTable.assignmentId, ids)).orderBy(asc(directJobReceiptsTable.createdAt)) : [];
  const evidence: { visitId: string; kind: string; url?: string; note?: string; addedAt: string }[] = [];
  for (const v of visits) {
    if (!v.completionSubmittedAt) continue;
    const at = v.completionSubmittedAt.toISOString();
    for (const m of parseMedia(v.completionImagesJson)) {
      const url = await shortLink(m.url);
      if (url) evidence.push({ visitId: v.id, kind: m.mediaType === "video" ? "video" : "photo", url, addedAt: at });
    }
    if (v.completionDescription?.trim()) evidence.push({ visitId: v.id, kind: "note", note: masked(v.completionDescription.trim())!, addedAt: at });
  }
  for (const r of receipts) {
    const url = r.storageKey ? await shortLink(r.storageKey) : null;
    evidence.push({ visitId: r.assignmentId, kind: "receipt", ...(url ? { url } : {}), note: masked(r.supplier?.trim() || r.description?.trim() || "Receipt")!, addedAt: r.createdAt.toISOString() });
  }

  // Approvals: entry, scope (labour price change requests), price, verification.
  const approvals: { kind: string; visitId: string; status: string; by?: string; at?: string }[] = [];
  const entries = ids.length ? await db.select().from(directEntryApprovalsTable).where(inArray(directEntryApprovalsTable.assignmentId, ids)).orderBy(asc(directEntryApprovalsTable.createdAt)) : [];
  for (const e of entries) {
    approvals.push({ kind: "entry", visitId: e.assignmentId, status: e.endReason === "revoked" || e.endReason === "revoked_by_hasi" ? "revoked" : "approved", by: e.approvedByName, at: e.createdAt.toISOString() });
  }
  const open = await openStaffActions(c.id);
  for (const sa of open.filter((x) => x.kind === "entry_approval" && x.assignmentId)) approvals.push({ kind: "entry", visitId: sa.assignmentId!, status: "pending", at: sa.createdAt.toISOString() });
  const pcrs = ids.length ? await db.select().from(directLabourPriceRequestsTable).where(inArray(directLabourPriceRequestsTable.assignmentId, ids)).orderBy(asc(directLabourPriceRequestsTable.createdAt)) : [];
  for (const p of pcrs) {
    const status = p.status === "approved" ? "approved" : p.status === "rejected" ? "declined" : "pending";
    approvals.push({ kind: "scope", visitId: p.assignmentId, status, ...(status !== "pending" ? { by: nameOf(p.resolvedByAdminEmail) } : {}), at: (p.resolvedAt ?? p.createdAt).toISOString() });
  }
  if (cur && view.priceToConfirm) {
    approvals.push({ kind: "price", visitId: cur.id, status: view.priceToConfirm.confirmedAt ? "approved" : "pending",
      ...(view.priceToConfirm.confirmedBy ? { by: view.priceToConfirm.confirmedBy } : {}), ...(view.priceToConfirm.confirmedAt ? { at: view.priceToConfirm.confirmedAt } : {}) });
  }
  for (const v of visits.filter((x) => APPROVED.includes(x.status))) {
    approvals.push({ kind: "verification", visitId: v.id, status: v.orgVerification === "confirmed" ? "approved" : v.orgVerification === "not_fixed" ? "declined" : "pending",
      ...(v.orgVerifiedAt ? { at: v.orgVerifiedAt.toISOString() } : {}) });
  }

  // Next action: Lucha's (coordination) if set; else the earliest open staff action; else what the stage waits for.
  const first = open[0];
  const nextAction = view.nextAction ?? (first
    ? { kind: first.kind, who: "lucha_staff", dueAt: first.dueAt.toISOString(), text: staffActionView(first).subject }
    : stageNextAction(view.stage, commitments.arrivalBy));

  const operationalOccupancy = await operationalOccupancySnapshot(cur?.luchaPropertyId, new Date());
  return {
    case: { ...view, nextAction },
    commitments,
    messages,
    evidence,
    approvals,
    openFollowUps: open.map((sa) => {
      const s = staffActionView(sa);
      return { staffActionId: s.staffActionId, kind: s.kind, visitId: s.visitId, subject: s.subject, dueAt: s.dueAt, forLuchaUserId: s.forLuchaUserId };
    }),
    occupancy: operationalOccupancy ?? c.occupancy ?? null,
    sequence: view.sequence,
  };
}

export type CaseContext = Awaited<ReturnType<typeof buildCaseContext>>;

export function stageNextAction(stage: string, arrivalBy?: string) {
  switch (stage) {
    case "received": return { kind: "offer_provider", who: "hasi", text: "Hasi offers the job to a provider." };
    case "offered": return { kind: "provider_acceptance", who: "provider", text: "Waiting for a provider to accept." };
    case "assigned": return { kind: "provider_schedule", who: "provider", text: "Waiting for the provider to set the visit time." };
    case "scheduled": return { kind: "provider_arrival", who: "provider", ...(arrivalBy ? { dueAt: arrivalBy } : {}), text: "The provider arrives at the visit time." };
    case "in_progress": return { kind: "provider_completion", who: "provider", text: "The provider finishes the work and reports it." };
    case "work_reported": return { kind: "hasi_review", who: "hasi", text: "Hasi reviews the reported work." };
    case "verifying": return { kind: "verification", who: "lucha_staff", text: "The property manager checks the work and confirms it is fixed." };
    case "blocked": return { kind: "unblock", who: "hasi", text: "Hasi needs a person to move the case on." };
    default: return null;
  }
}
