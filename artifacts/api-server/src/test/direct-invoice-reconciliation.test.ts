import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentsTable,
  directClientOrganizationsTable,
  directEligibleJobsTable,
  directInvoiceJobsTable,
  directInvoicesTable,
  directJobReceiptsTable,
  providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { calculateDirectInvoiceJobFinancials } from "../lib/directInvoiceReconciliation.js";
import { ADMIN_INVOICE_FINALIZATION_STALE_MS } from "../lib/directInvoiceRegeneration.js";

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function adminToken() {
  return signToken({ sub: "reconciliation-admin", role: "admin", email: "reconciliation@test.invalid" }, 300);
}

const tag = uid();
const providerId = `recon-provider-${tag}`;
const orgId = `recon-org-${tag}`;
const paidInvoiceId = `recon-paid-invoice-${tag}`;
function providerToken() {
  return signToken({
    sub: providerId,
    role: "provider",
    email: `reconciliation-${tag}@test.invalid`,
    providerId,
  }, 300);
}
const assignmentIds = {
  first: `recon-assignment-first-${tag}`,
  last: `recon-assignment-last-${tag}`,
  outside: `recon-assignment-outside-${tag}`,
  paid: `recon-assignment-paid-${tag}`,
  legacyPaid: `recon-assignment-legacy-paid-${tag}`,
  missingDate: `recon-assignment-missing-date-${tag}`,
};
const eligibleIds = {
  first: `recon-eligible-first-${tag}`,
  last: `recon-eligible-last-${tag}`,
  outside: `recon-eligible-outside-${tag}`,
  paid: `recon-eligible-paid-${tag}`,
  legacyPaid: `recon-eligible-legacy-paid-${tag}`,
  missingDate: `recon-eligible-missing-date-${tag}`,
};
let draftInvoiceId = "";
let receiptId = "";

async function createAssignment(
  id: string,
  number: string,
  completionDate: string | null,
  breakdown: Array<{ label: string; amount: number }>,
) {
  await db.insert(directAssignmentsTable).values({
    id,
    assignmentNumber: number,
    clientOrgId: orgId,
    assignedProviderId: providerId,
    propertyName: `Reconciliation property ${number}`,
    title: "Invoice reconciliation test",
    description: "Fixture for Direct invoice reconciliation",
    status: "admin_approved",
    completionDate,
    completionBreakdownJson: JSON.stringify(breakdown),
    createdBy: "reconciliation@test.invalid",
  });
}

describe("Direct invoice reconciliation", () => {
  it("never lets completion materials exceed the approved work amount", () => {
    expect(calculateDirectInvoiceJobFinancials({
      approvedAmount: 100,
      completionBreakdownJson: JSON.stringify([{ label: "Overstated materials", amount: 150 }]),
      receipts: [{ amountLocal: 15, supplier: "Receipt" }],
    })).toMatchObject({
      breakdownMaterialsAmount: 100,
      labourAmount: 0,
      materialsAmount: 115,
      totalAmount: 115,
    });
  });

  beforeAll(async () => {
    await db.insert(providerProfilesTable).values({
      id: providerId,
      displayName: `Reconciliation Provider ${tag}`,
      email: `reconciliation-${tag}@test.invalid`,
      status: "active",
      hasDirectApproved: true,
    });
    await db.insert(directClientOrganizationsTable).values({
      id: orgId,
      name: `Reconciliation Org ${tag}`,
      financeEmail: `finance-${tag}@test.invalid`,
    });
    await createAssignment(assignmentIds.first, `HD-R1-${tag}`, "2026-08-01", [{ label: "Part", amount: 25 }]);
    await createAssignment(assignmentIds.last, `HD-R2-${tag}`, "2026-08-31", [{ label: "Part", amount: 20 }]);
    await createAssignment(assignmentIds.outside, `HD-R3-${tag}`, "2026-09-01", [{ label: "Part", amount: 30 }]);
    await createAssignment(assignmentIds.paid, `HD-R4-${tag}`, "2026-08-10", [{ label: "Part", amount: 10 }]);
    await createAssignment(assignmentIds.legacyPaid, `HD-R5-${tag}`, "2026-08-11", [{ label: "Part", amount: 10 }]);
    await createAssignment(assignmentIds.missingDate, `HD-R6-${tag}`, null, [{ label: "Part", amount: 10 }]);

    await db.insert(directEligibleJobsTable).values([
      { id: eligibleIds.first, assignmentId: assignmentIds.first, providerId, clientOrgId: orgId, approvedAmount: 100, billingPeriod: "2026-08" },
      { id: eligibleIds.last, assignmentId: assignmentIds.last, providerId, clientOrgId: orgId, approvedAmount: 120, billingPeriod: "2026-08" },
      { id: eligibleIds.outside, assignmentId: assignmentIds.outside, providerId, clientOrgId: orgId, approvedAmount: 130, billingPeriod: "2026-09" },
      { id: eligibleIds.paid, assignmentId: assignmentIds.paid, providerId, clientOrgId: orgId, approvedAmount: 110, billingPeriod: "2026-08" },
      { id: eligibleIds.legacyPaid, assignmentId: assignmentIds.legacyPaid, providerId, clientOrgId: orgId, approvedAmount: 115, billingPeriod: "2026-08", invoiceId: paidInvoiceId },
      { id: eligibleIds.missingDate, assignmentId: assignmentIds.missingDate, providerId, clientOrgId: orgId, approvedAmount: 90, billingPeriod: "2026-08" },
    ]);
    await db.insert(directInvoicesTable).values({
      id: paidInvoiceId,
      providerId,
      clientOrgId: orgId,
      status: "paid",
      invoiceNumber: `PAID-${tag}`,
      subtotal: 110,
      totalAmount: 110,
    });
    await db.insert(directInvoiceJobsTable).values({
      id: `recon-paid-link-${tag}`,
      invoiceId: paidInvoiceId,
      eligibleJobId: eligibleIds.paid,
      assignmentId: assignmentIds.paid,
      approvedAmount: 110,
    });
    receiptId = `recon-receipt-${tag}`;
    await db.insert(directJobReceiptsTable).values({
      id: receiptId,
      assignmentId: assignmentIds.first,
      amountLocal: 15,
      supplier: "Fixture supplier",
      storageKey: `/objects/reconciliation-${tag}`,
      mimeType: "application/pdf",
    });
  });

  afterAll(async () => {
    await db.delete(directJobReceiptsTable).where(inArray(directJobReceiptsTable.assignmentId, Object.values(assignmentIds))).catch(() => {});
    await db.delete(directInvoiceJobsTable).where(inArray(directInvoiceJobsTable.eligibleJobId, Object.values(eligibleIds))).catch(() => {});
    await db.delete(directInvoicesTable).where(eq(directInvoicesTable.providerId, providerId)).catch(() => {});
    await db.delete(directEligibleJobsTable).where(inArray(directEligibleJobsTable.id, Object.values(eligibleIds))).catch(() => {});
    await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, Object.values(assignmentIds))).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, orgId)).catch(() => {});
    await db.delete(providerProfilesTable).where(eq(providerProfilesTable.id, providerId)).catch(() => {});
    await pool.end();
  });

  it("uses inclusive August boundaries, preserves paid history, and refreshes receipt corrections", async () => {
    const create = await request(app)
      .post("/api/admin/direct/invoices")
      .set("Authorization", `Bearer ${adminToken()}`)
      .send({
        providerId,
        clientOrgId: orgId,
        fromDate: "2026-08-01",
        toDate: "2026-08-31",
        billingPeriod: "2026-08",
      });

    expect(create.status).toBe(201);
    draftInvoiceId = create.body.id;
    expect(create.body.periodStartDate).toBe("2026-08-01");
    expect(create.body.periodEndDate).toBe("2026-08-31");
    // 100 approved + 15 receipt, plus 120 approved. Completion breakdowns split
    // approved work into labour/materials but are not added a second time.
    expect(create.body.totalAmount).toBe(235);

    const coverage = await request(app)
      .get(`/api/admin/direct/invoices/${draftInvoiceId}/coverage`)
      .set("Authorization", `Bearer ${adminToken()}`);

    expect(coverage.status).toBe(200);
    expect(coverage.body.included).toHaveLength(2);
    expect(coverage.body.totals.included).toMatchObject({
      approvedAmount: 220,
      breakdownMaterialsAmount: 45,
      receiptsAmount: 15,
      labourAmount: 175,
      totalAmount: 235,
    });
    expect(coverage.body.excluded).toEqual(expect.arrayContaining([
      expect.objectContaining({ eligibleJobId: eligibleIds.outside, reason: "Outside the selected service-date period" }),
      expect.objectContaining({ eligibleJobId: eligibleIds.paid, reason: "Already invoiced in paid or corrected history" }),
      expect.objectContaining({ eligibleJobId: eligibleIds.legacyPaid, reason: "Already invoiced in paid or corrected history" }),
      expect.objectContaining({ eligibleJobId: eligibleIds.missingDate, reason: "Missing completion date" }),
    ]));

    const providerPaidReplacement = await request(app)
      .patch(`/api/provider/direct/invoices/${draftInvoiceId}`)
      .set("Authorization", `Bearer ${providerToken()}`)
      .send({ eligibleJobIds: [eligibleIds.first, eligibleIds.paid] });
    expect(providerPaidReplacement.status).toBe(409);

    const providerLegacyReplacement = await request(app)
      .patch(`/api/provider/direct/invoices/${draftInvoiceId}`)
      .set("Authorization", `Bearer ${providerToken()}`)
      .send({ eligibleJobIds: [eligibleIds.first, eligibleIds.legacyPaid] });
    expect(providerLegacyReplacement.status).toBe(409);

    const providerValidReplacement = await request(app)
      .patch(`/api/provider/direct/invoices/${draftInvoiceId}`)
      .set("Authorization", `Bearer ${providerToken()}`)
      .send({ eligibleJobIds: [eligibleIds.first, eligibleIds.last] });
    expect(providerValidReplacement.status).toBe(200);
    expect(providerValidReplacement.body.totalAmount).toBe(235);

    const correction = await request(app)
      .patch(`/api/admin/direct/receipts/${receiptId}`)
      .set("Authorization", `Bearer ${adminToken()}`)
      .send({ amountLocal: 20 });
    expect(correction.status).toBe(200);

    const detail = await request(app)
      .get(`/api/admin/direct/invoices/${draftInvoiceId}`)
      .set("Authorization", `Bearer ${adminToken()}`);
    expect(detail.status).toBe(200);
    expect(detail.body.totalAmount).toBe(240);

    const correctedCoverage = await request(app)
      .get(`/api/admin/direct/invoices/${draftInvoiceId}/coverage`)
      .set("Authorization", `Bearer ${adminToken()}`);
    expect(correctedCoverage.body.totals.included).toMatchObject({
      receiptsAmount: 20,
      totalAmount: 240,
    });

    await db.update(directInvoicesTable)
      .set({
        status: "finalizing",
        finalizationStartedAt: new Date(Date.now() - ADMIN_INVOICE_FINALIZATION_STALE_MS - 1),
        finalizationAttemptId: "stale-finalization-attempt",
        finalizationPdfStorageKeysJson: "[]",
        finalizationError: null,
      })
      .where(eq(directInvoicesTable.id, draftInvoiceId));

    const recovered = await request(app)
      .get(`/api/admin/direct/invoices/${draftInvoiceId}`)
      .set("Authorization", `Bearer ${adminToken()}`);

    expect(recovered.status).toBe(200);
    expect(recovered.body.status).toBe("draft");
    expect(recovered.body.finalizationError).toContain("interrupted");
    expect(recovered.body.finalizationAttemptId).toBeNull();
    expect(recovered.body.finalizationPdfStorageKeysJson).toBeNull();

    await db.update(directInvoicesTable)
      .set({
        status: "finalizing",
        finalizationStartedAt: null,
        finalizationAttemptId: null,
        finalizationPdfStorageKeysJson: null,
        finalizationError: null,
      })
      .where(eq(directInvoicesTable.id, draftInvoiceId));

    const providerOwnedFinalization = await request(app)
      .get(`/api/admin/direct/invoices/${draftInvoiceId}`)
      .set("Authorization", `Bearer ${adminToken()}`);

    expect(providerOwnedFinalization.status).toBe(200);
    expect(providerOwnedFinalization.body.status).toBe("finalizing");
    expect(providerOwnedFinalization.body.finalizationError).toBeNull();
  });
});