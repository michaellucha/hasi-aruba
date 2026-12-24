/**
 * Automatic approval of reported work (Michael, 24 Dec 2026: "make submitted jobs automatically approved all").
 * Every reported job is approved by Hasi through the admin approve path, for every organization, with no
 * verification step; the approve path's own money guards still hold the job until they are settled.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentAuditTable, directAssignmentsTable, directClientOrganizationsTable, directEligibleJobsTable,
  directLabourPriceRequestsTable, providerFeeEntriesTable, providerProfilesTable,
} from "@workspace/db/schema";
import { AUTO_APPROVE_ACTOR, autoApproveCompletion, autoApproveReportedWork } from "../lib/autoApproveCompletions.js";
import { orgPriceToConfirm, recordOrgPriceConfirmation } from "../lib/directPriceConfirm.js";

const tag = Math.random().toString(36).slice(2, 10);
const HANDS_OFF = `aa-ho-${tag}`, PLAIN = `aa-plain-${tag}`, PROV = `aa-prov-${tag}`;
const ORGS = [HANDS_OFF, PLAIN];
let n = 0;

async function job(over: Partial<typeof directAssignmentsTable.$inferInsert> = {}) {
  const id = `aa-job-${tag}-${++n}`;
  await db.insert(directAssignmentsTable).values({
    id, assignmentNumber: `AA-${tag}-${n}`, clientOrgId: HANDS_OFF, propertyName: "Safir 4", title: "Sink blocked",
    description: "Kitchen sink blocked", createdBy: "test", status: "provider_marked_complete", assignedProviderId: PROV,
    labourPrice: 100, completionFinalAmount: 100, completionBreakdownJson: "[]", completionDescription: "Cleared the drain",
    completionSubmittedAt: new Date(Date.now() - 60_000), ...over,
  });
  return id;
}
const visit = async (id: string) => (await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, id)))[0];
const eligible = async (id: string) => db.select().from(directEligibleJobsTable).where(eq(directEligibleJobsTable.assignmentId, id));
const fees = async (id: string) => db.select().from(providerFeeEntriesTable).where(eq(providerFeeEntriesTable.directAssignmentId, id));

describe("automatic approval of reported work", () => {
  beforeAll(async () => {
    await db.insert(directClientOrganizationsTable).values([
      { id: HANDS_OFF, name: "Auto Approve Hands-off", financeEmail: `${HANDS_OFF}@test.invalid`, handsOff: true },
      { id: PLAIN, name: "Auto Approve Plain", financeEmail: `${PLAIN}@test.invalid` },
    ]);
    await db.insert(providerProfilesTable).values({ id: PROV, displayName: "Auto Plumbing", email: `${PROV}@test.invalid`, status: "active", hasDirectApproved: true });
  });

  afterAll(async () => {
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(inArray(directAssignmentsTable.clientOrgId, ORGS))).map((r) => r.id);
    await db.delete(directEligibleJobsTable).where(inArray(directEligibleJobsTable.clientOrgId, ORGS)).catch(() => {});
    await db.delete(providerFeeEntriesTable).where(eq(providerFeeEntriesTable.providerId, PROV)).catch(() => {});
    if (jobs.length) {
      await pool.query("DELETE FROM job_messages WHERE conversation_id IN (SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1))", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_conversation_participants WHERE conversation_id IN (SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1))", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
      await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [jobs.map((j) => `%${j}%`)]).catch(() => {});
      await db.delete(directLabourPriceRequestsTable).where(inArray(directLabourPriceRequestsTable.assignmentId, jobs)).catch(() => {});
      await db.delete(directAssignmentAuditTable).where(inArray(directAssignmentAuditTable.assignmentId, jobs)).catch(() => {});
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    await db.delete(providerProfilesTable).where(eq(providerProfilesTable.id, PROV)).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, ORGS)).catch(() => {});
  });

  it("approves reported work for every organization, with no verification, exactly as an admin approval", async () => {
    const handsOff = await job({ completionBreakdownJson: JSON.stringify([{ label: "Pipe", amount: 15 }]) });
    const plain = await job({ clientOrgId: PLAIN, labourPrice: 60, completionFinalAmount: 60 });
    const inProgress = await job({ status: "in_progress", completionSubmittedAt: null });

    const r = await autoApproveReportedWork({ clientOrgIds: ORGS });
    expect(r.approved.sort()).toEqual([handsOff, plain].sort());

    const a = await visit(handsOff);
    expect([a.status, a.adminApprovedBy, a.adminApprovedAmount, a.orgVerification]).toEqual(["admin_approved", AUTO_APPROVE_ACTOR, 115, null]);
    expect((await eligible(handsOff)).map((e) => e.approvedAmount)).toEqual([115]);
    expect((await fees(handsOff)).length).toBe(1);
    expect((await visit(plain)).status).toBe("admin_approved");
    expect((await eligible(plain)).map((e) => e.approvedAmount)).toEqual([60]);
    expect((await visit(inProgress)).status).toBe("in_progress");

    // A second pass changes nothing: one approval, one invoice item, one fee.
    expect((await autoApproveReportedWork({ clientOrgIds: ORGS })).approved).toEqual([]);
    expect((await eligible(handsOff)).length).toBe(1);
    expect((await fees(handsOff)).length).toBe(1);
  });

  it("no agreed price: waits for the organization's price confirmation, then approves on the next pass", async () => {
    const id = await job({ labourPrice: null, completionFinalAmount: 80 });
    expect(await autoApproveCompletion(id)).toBe("waiting");
    expect((await visit(id)).status).toBe("provider_marked_complete");
    expect(await eligible(id)).toEqual([]);

    const a = await visit(id);
    const amounts = await orgPriceToConfirm(a);
    expect(amounts).not.toBeNull();
    await recordOrgPriceConfirmation(a, amounts!, "manager@test.invalid", "org");
    expect(await autoApproveCompletion(id)).toBe("approved");
    expect((await eligible(id)).map((e) => e.approvedAmount)).toEqual([amounts!.total]);
  });

  it("a questioned charge or a pending price change holds the job until it is settled", async () => {
    const flagged = await job({ chargeFlaggedAt: new Date() });
    const pcr = await job();
    await db.insert(directLabourPriceRequestsTable).values({
      id: `aa-pcr-${tag}`, assignmentId: pcr, requestedByProviderId: PROV, status: "pending", currentLabourPrice: 100,
      additionalAmount: 50, proposedTotal: 150, reason: "More pipe", extraWorkDescription: "Second drain",
    });
    expect(await autoApproveCompletion(flagged)).toBe("waiting");
    expect(await autoApproveCompletion(pcr)).toBe("waiting");
    expect([(await visit(flagged)).status, (await visit(pcr)).status]).toEqual(["provider_marked_complete", "provider_marked_complete"]);

    await db.update(directAssignmentsTable).set({ chargeFlaggedAt: null }).where(eq(directAssignmentsTable.id, flagged));
    await db.update(directLabourPriceRequestsTable).set({ status: "rejected" }).where(eq(directLabourPriceRequestsTable.assignmentId, pcr));
    const r = await autoApproveReportedWork({ clientOrgIds: ORGS });
    expect(r.approved.sort()).toEqual([flagged, pcr].sort());
  });

  it("an approval a Hasi admin took back by hand after this report is left to the admin", async () => {
    const id = await job();
    await db.insert(directAssignmentAuditTable).values({
      id: `aa-undo-${tag}`, assignmentId: id, actor: "admin@test.invalid", actorRole: "admin", action: "unapprove_completion", description: "Taken back",
    });
    expect(await autoApproveCompletion(id)).toBe("skipped");
    expect((await visit(id)).status).toBe("provider_marked_complete");
    // A new report after that is approved again.
    await db.update(directAssignmentsTable).set({ completionSubmittedAt: new Date(Date.now() + 1000) }).where(eq(directAssignmentsTable.id, id));
    expect(await autoApproveCompletion(id)).toBe("approved");
  });

  it("a job with no price at all is not approved", async () => {
    const id = await job({ labourPrice: null, completionFinalAmount: null });
    // No agreed price: the organization is asked first (waiting), as for an admin approval.
    expect(await autoApproveCompletion(id)).toBe("waiting");
    expect((await visit(id)).status).toBe("provider_marked_complete");
  });
});
