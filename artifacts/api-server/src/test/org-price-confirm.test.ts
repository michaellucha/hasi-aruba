/**
 * Price after the work (Michael, 16 Nov 2026): a job an organization reported without a price is
 * priced by the provider when finishing; a manager of the organization confirms that price before
 * Hasi approves (and invoices) it. The organization sees what it pays, never Hasi's fee.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentInvitesTable, directAssignmentsTable, directClientOrganizationsTable, directJobReceiptsTable,
  orgAccountsTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { orgPriceChanged } from "../lib/directPriceConfirm.js";

const tag = Math.random().toString(36).slice(2, 10);
const PROV = `opc-prov-${tag}`, ORG = `opc-org-${tag}`, COLIN = `opc-colin-${tag}`, VERA = `opc-vera-${tag}`;
const J = { open: `opc-open-${tag}`, override: `opc-ovr-${tag}`, agreed: `opc-agreed-${tag}`, changed: `opc-chg-${tag}` };
const jobs = Object.values(J);
const admin = { authorization: `Bearer ${signToken({ sub: `opc-admin-${tag}`, role: "admin", email: `opc-admin-${tag}@test.invalid` }, 300)}` };
const orgUser = (id: string, orgRole: string) => ({ authorization: `Bearer ${signToken({ sub: id, role: "org_user", email: `${id}@test.invalid`, orgId: ORG, orgRole }, 300)}` });
const colin = orgUser(COLIN, "manager"), vera = orgUser(VERA, "agent");

async function job(id: string, labourPrice: number | null) {
  await db.insert(directAssignmentsTable).values({
    id, assignmentNumber: `HD-${id}`, clientOrgId: ORG, assignmentType: "direct", status: "provider_marked_complete", assignedProviderId: PROV,
    propertyName: "Safir 4", title: "AC leaking", description: "Water drips", labourPrice, createdBy: "opc@test.invalid",
    completionFinalAmount: 120, completionDate: "2026-11-16", completionDescription: "Cleared the drain and tested it",
    completionSubmittedAt: new Date(Date.now() - 60_000),
  });
  await db.insert(directAssignmentInvitesTable).values({ id: `inv-${id}`, assignmentId: id, providerId: PROV, status: "accepted" });
}

describe("price after the work: the organization's manager confirms it", () => {
  beforeAll(async () => {
    await db.insert(providerProfilesTable).values({ id: PROV, displayName: PROV, email: `${PROV}@test.invalid`, status: "active", hasDirectApproved: true });
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid` });
    await db.insert(orgAccountsTable).values([
      { id: COLIN, orgId: ORG, email: `${COLIN}@test.invalid`, name: "Colin", role: "manager" },
      { id: VERA, orgId: ORG, email: `${VERA}@test.invalid`, name: "Vera", role: "agent" },
    ]);
    await job(J.open, null);
    await job(J.override, null);
    await job(J.agreed, 150);
    await job(J.changed, null);
    await db.insert(directJobReceiptsTable).values({ id: `rc-${tag}`, assignmentId: J.open, amountLocal: 35, storageKey: `/objects/rc-${tag}`, mimeType: "image/jpeg" });
  });

  afterAll(async () => {
    for (const t of ["direct_assignment_audit", "direct_eligible_jobs", "provider_fee_entries", "direct_job_receipts", "direct_assignment_media"]) {
      await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
    }
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [jobs.map((j) => `%${j}%`)]).catch(() => {});
    await db.delete(directAssignmentInvitesTable).where(inArray(directAssignmentInvitesTable.assignmentId, jobs)).catch(() => {});
    await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    await db.delete(orgAccountsTable).where(inArray(orgAccountsTable.id, [COLIN, VERA])).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, [ORG])).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, [PROV])).catch(() => {});
  });

  it("the organization sees what it pays (work + materials), never Hasi's fee", async () => {
    const res = await request(app).get(`/api/org/assignments/${J.open}`).set(colin);
    expect(res.status).toBe(200);
    expect(res.body.priceToConfirm).toMatchObject({ labour: 120, materials: 35, total: 155, confirmedAt: null, canConfirm: true });
    expect(JSON.stringify(res.body)).not.toMatch(/hasiFee|providerEarnings|amountDueToHasi|completionFinalAmount/);
    // The receipts behind the materials, listed separately (the photo opens through a short-lived link).
    expect(res.body.receipts).toEqual([expect.objectContaining({ id: `rc-${tag}`, amount: 35, isImage: true })]);
    const other = { authorization: `Bearer ${signToken({ sub: `opc-x-${tag}`, role: "org_user", email: `opc-x-${tag}@test.invalid`, orgId: `opc-other-${tag}`, orgRole: "manager" }, 300)}` };
    expect((await request(app).get(`/api/org/receipts/rc-${tag}/download-url`).set(other)).status).not.toBe(200);
    // A job with an agreed price has nothing to confirm.
    expect((await request(app).get(`/api/org/assignments/${J.agreed}`).set(colin)).body.priceToConfirm).toBeNull();
  });

  it("Hasi cannot approve before the manager confirms; an agent cannot confirm", async () => {
    const early = await request(app).post(`/api/admin/direct/assignments/${J.open}/approve`).set(admin).send({});
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("org_price_unconfirmed");
    expect((await request(app).post(`/api/org/assignments/${J.open}/confirm-price`).set(vera)).status).toBe(403);
    const adminView = await request(app).get(`/api/admin/direct/assignments/${J.open}`).set(admin);
    expect(adminView.body.orgPrice).toMatchObject({ needed: true, confirmation: null, toConfirm: { total: 155 } });
  });

  it("after the manager confirms, Hasi approves with the provider's price", async () => {
    const ok = await request(app).post(`/api/org/assignments/${J.open}/confirm-price`).set(colin);
    expect(ok.status).toBe(200);
    expect(ok.body.total).toBe(155);
    const after = (await request(app).get(`/api/org/assignments/${J.open}`).set(vera)).body.priceToConfirm;
    expect(after.confirmedAt).toBeTruthy();
    expect(after.confirmedBy).toBe("Colin"); // the team sees who confirmed
    const approved = await request(app).post(`/api/admin/direct/assignments/${J.open}/approve`).set(admin).send({});
    expect(approved.status).toBe(200);
    expect(approved.body.approvedAmount).toBe(120);
  });

  it("Hasi does not replace a price the organization confirms (request changes instead)", async () => {
    await request(app).post(`/api/org/assignments/${J.override}/confirm-price`).set(colin);
    const res = await request(app).post(`/api/admin/direct/assignments/${J.override}/approve`).set(admin).send({ adjustedLabourAmount: 90, adjustmentReason: "too high" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("org_price_override");
  });

  it("the confirmation is for that total: a receipt added afterwards needs a new confirmation", async () => {
    expect((await request(app).post(`/api/org/assignments/${J.changed}/confirm-price`).set(colin)).body.total).toBe(120);
    // The provider adds a AWG 40 receipt after Colin confirmed AWG 120.
    await db.insert(directJobReceiptsTable).values({ id: `rc2-${tag}`, assignmentId: J.changed, amountLocal: 40, storageKey: `/objects/rc2-${tag}`, mimeType: "image/jpeg" });
    await orgPriceChanged(J.changed); // what the receipt routes call after a change
    const card = (await request(app).get(`/api/org/assignments/${J.changed}`).set(colin)).body.priceToConfirm;
    expect(card).toMatchObject({ total: 160, confirmedAt: null, confirmedBy: null, canConfirm: true });
    const bells = (await pool.query("SELECT title FROM notifications WHERE recipient_id = $1 AND link_path = $2", [COLIN, `/org/requests/${J.changed}`])).rows.map((r: { title: string }) => r.title);
    expect(bells).toContain("Price to confirm again");
    const blocked = await request(app).post(`/api/admin/direct/assignments/${J.changed}/approve`).set(admin).send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("org_price_unconfirmed");
    // Confirmed again at 160: approval goes through.
    expect((await request(app).post(`/api/org/assignments/${J.changed}/confirm-price`).set(colin)).body.total).toBe(160);
    expect((await request(app).post(`/api/admin/direct/assignments/${J.changed}/approve`).set(admin).send({})).status).toBe(200);
  });

  it("text the provider typed (receipt, progress note, work description) reaches the organization with contact details hidden", async () => {
    await db.insert(directJobReceiptsTable).values({ id: `rc3-${tag}`, assignmentId: J.agreed, amountLocal: 12, description: "Bought it myself, call me 564-3480", storageKey: `/objects/rc3-${tag}`, mimeType: "image/jpeg" });
    await pool.query(
      "UPDATE direct_assignments SET completion_description = $2, progress_notes_json = $3 WHERE id = $1",
      [J.agreed, "Replaced the valve. Questions: mark.cooling@example.invalid", JSON.stringify([{ id: "n1", text: "On site, WhatsApp me at +297 564 3480", imagesJson: [], createdAt: new Date().toISOString() }])],
    );
    const body = JSON.stringify((await request(app).get(`/api/org/assignments/${J.agreed}`).set(colin)).body);
    expect(body).not.toMatch(/564[- ]?3480|mark\.cooling/);
    expect(body).toContain("Bought it myself");
    expect(body).toContain("Replaced the valve.");
    expect(body).toContain("On site");
  });

  it("a job with an agreed price is approved as before, without a confirmation", async () => {
    expect((await request(app).post(`/api/admin/direct/assignments/${J.agreed}/approve`).set(admin).send({})).status).toBe(200);
  });
});
