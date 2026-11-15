/**
 * Package 0 money safety (openbot/p0-money): approved jobs are not cancelled around their invoice
 * line and fee, invoice numbers never collide, admin finalize needs the provider's invoice details,
 * and issued invoices keep the details they were issued with.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentsTable, directClientOrganizationsTable, directInvoicesTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { allocateDirectInvoiceNumber, issuedDetailsSnapshot, templateForIssuedInvoice } from "../lib/directInvoiceIssue.js";

const tag = Math.random().toString(36).slice(2, 10);
const PROV = `p0m-prov-${tag}`, ORG = `p0m-org-${tag}`;
const JOB_APPROVED = `p0m-appr-${tag}`, JOB_OPEN = `p0m-open-${tag}`;
const INV_TAKEN = `p0m-inv1-${tag}`, INV_DRAFT = `p0m-inv2-${tag}`;
const admin = { authorization: `Bearer ${signToken({ sub: `p0m-admin-${tag}`, role: "admin", email: `p0m-admin-${tag}@test.invalid` }, 300)}` };

describe("Package 0: money safety", () => {
  beforeAll(async () => {
    await db.insert(providerProfilesTable).values({ id: PROV, displayName: PROV, email: `${PROV}@test.invalid`, status: "active", hasDirectApproved: true });
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid` });
    for (const [id, status] of [[JOB_APPROVED, "admin_approved"], [JOB_OPEN, "in_progress"]] as const) {
      await db.insert(directAssignmentsTable).values({
        id, assignmentNumber: `HD-${id}`, clientOrgId: ORG, assignmentType: "direct", status, assignedProviderId: PROV,
        propertyName: "Villa Test", title: "Fix", description: "Fix it", labourPrice: 100, createdBy: "p0m@test.invalid",
      });
    }
    // An invoice number the old global counter could also have produced for this provider.
    await db.insert(directInvoicesTable).values({ id: INV_TAKEN, providerId: PROV, clientOrgId: ORG, invoiceNumber: "TST-0001", status: "finalized" });
    await db.insert(directInvoicesTable).values({ id: INV_DRAFT, providerId: PROV, clientOrgId: ORG, status: "draft" });
  });

  afterAll(async () => {
    await pool.query("DELETE FROM direct_assignment_audit WHERE assignment_id = ANY($1)", [[JOB_APPROVED, JOB_OPEN]]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [[`%${JOB_APPROVED}%`, `%${JOB_OPEN}%`]]).catch(() => {});
    await db.delete(directInvoicesTable).where(inArray(directInvoicesTable.id, [INV_TAKEN, INV_DRAFT])).catch(() => {});
    await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, [JOB_APPROVED, JOB_OPEN])).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, ORG)).catch(() => {});
    await pool.query("DELETE FROM invoice_sequence WHERE id = $1", [PROV]).catch(() => {});
    await db.delete(providerProfilesTable).where(eq(providerProfilesTable.id, PROV)).catch(() => {});
  });

  it("an approved job is not cancelled directly: the approval is undone first", async () => {
    const res = await request(app).patch(`/api/admin/direct/assignments/${JOB_APPROVED}`).set(admin).send({ status: "cancelled" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("undo_approval_first");
    const [row] = await db.select({ status: directAssignmentsTable.status }).from(directAssignmentsTable).where(eq(directAssignmentsTable.id, JOB_APPROVED));
    expect(row.status).toBe("admin_approved");
    // A job that is not approved can still be cancelled.
    expect((await request(app).patch(`/api/admin/direct/assignments/${JOB_OPEN}`).set(admin).send({ status: "cancelled" })).status).toBe(200);
  });

  it("invoice numbers come from the provider's own counter and skip numbers already used", async () => {
    await pool.query("DELETE FROM invoice_sequence WHERE id = $1", [PROV]);
    const first = await db.transaction((tx) => allocateDirectInvoiceNumber(tx, PROV, "TST"));
    expect(first).toBe("TST-0002"); // TST-0001 is taken
    const second = await db.transaction((tx) => allocateDirectInvoiceNumber(tx, PROV, "TST"));
    expect(second).toBe("TST-0003");
  });

  it("an admin cannot finalize an invoice for a provider without legal id and bank details", async () => {
    const res = await request(app).post(`/api/admin/direct/invoices/${INV_DRAFT}/finalize`).set(admin).send({});
    expect(res.status).toBe(422);
    const [row] = await db.select({ status: directInvoicesTable.status }).from(directInvoicesTable).where(eq(directInvoicesTable.id, INV_DRAFT));
    expect(row.status).toBe("draft");
  });

  it("an issued invoice keeps the provider details it was issued with", () => {
    const atIssue = { kvkNumber: "K-1", bankAccountNumber: "OLD-123", accountHolderName: "Dino", logoUrl: null, id: "tpl", providerId: PROV };
    const saved = issuedDetailsSnapshot(atIssue);
    expect(saved).not.toContain("tpl"); // only invoice fields, no row ids
    const now = { ...atIssue, bankAccountNumber: "NEW-999", logoUrl: "/new-logo.png" };
    const used = templateForIssuedInvoice(saved, now)!;
    expect(used.bankAccountNumber).toBe("OLD-123");
    expect(used.logoUrl).toBeNull();
    // Invoices issued before this change have no saved copy and use the current template.
    expect(templateForIssuedInvoice(null, now)!.bankAccountNumber).toBe("NEW-999");
  });
});
