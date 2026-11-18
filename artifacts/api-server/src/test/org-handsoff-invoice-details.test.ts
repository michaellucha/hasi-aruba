/**
 * Autonomy round (Michael, 17 Nov 2026), audit C4: a provider whose invoice details are missing is asked
 * directly (bell, WhatsApp, email in their language) in the week before the 24th and when the run skips them,
 * and saving the details re-runs the skipped invoice at once. No amount changes. Email is faked.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentsTable, directClientOrganizationsTable, directEligibleJobsTable, directInvoicesTable, notificationsTable, providerAccountsTable,
  providerInvoiceTemplatesTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import type { EmailAttachment, SendEmailResult } from "../lib/email.js";
import {
  askForMissingInvoiceDetails, handsOffInvoiceTick, rerunAfterDetailsSaved, setInvoiceEmailSenderForTests,
} from "../lib/orgHandsOffInvoicing.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `hid-org-${tag}`, P = `hid-p-${tag}`, OK = `hid-ok-${tag}`, ACCT = `hid-acct-${tag}`;
const DEC18 = new Date("2026-12-18T13:00:00Z");  // 09:00 Aruba time
const DEC22 = new Date("2026-12-22T13:00:00Z");
const DEC10 = new Date("2026-12-10T13:00:00Z");
const DEC24 = new Date("2026-12-24T11:00:00Z");  // 07:00 Aruba time: the run
const BEFORE = new Date("2026-12-15T15:00:00Z");
type Sent = { to: string; subject: string; html: string; attachments?: EmailAttachment[]; idempotencyKey?: string };
const sent: Sent[] = [];
const fake = async (o: Sent): Promise<SendEmailResult> => { sent.push(o); return { status: "sent", outboxId: o.idempotencyKey ?? "x", resendMessageId: "re", senderAddress: "t", errorMessage: null }; };
const bells = async (like: string) => db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, like));
const asProvider = { authorization: `Bearer ${signToken({ sub: ACCT, role: "provider", email: `${P}@test.invalid`, providerId: P }, 600)}` };
const prevAdmin = process.env.ADMIN_EMAIL;

async function approvedJob(provider: string, n: number) {
  const id = `hid-job-${tag}-${n}`;
  await db.insert(directAssignmentsTable).values({
    id, assignmentNumber: `HD-HID${tag}${n}`, clientOrgId: ORG, assignmentType: "direct", status: "admin_approved", assignedProviderId: provider,
    propertyName: "Villa", title: "Fix", description: "Fix it", labourPrice: 100, createdBy: "t", completionFinalAmount: 100,
    completionDate: "2026-12-14", completionDescription: "Done", completionSubmittedAt: BEFORE, adminApprovedAt: BEFORE,
  });
  await db.insert(directEligibleJobsTable).values({ id: `hid-ej-${tag}-${n}`, assignmentId: id, providerId: provider, clientOrgId: ORG, approvedAmount: 100, billingPeriod: "2026-12", eligibleAt: BEFORE });
}

describe("hands-off invoices: missing invoice details", () => {
  beforeAll(async () => {
    process.env.ADMIN_EMAIL = `hid-admin-${tag}@test.invalid`;
    setInvoiceEmailSenderForTests(fake);
    vi.spyOn(ObjectStorageService.prototype, "saveBufferAsPrivateObject").mockImplementation(async (_b, sub) => `/objects/${sub}`);
    vi.spyOn(ObjectStorageService.prototype, "getObjectEntityFile").mockImplementation(async (key) => ({ download: async () => [Buffer.from(`%PDF-1.4 ${key}`)], delete: async () => undefined }) as never);
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Details Test", financeEmail: `${ORG}@test.invalid`, handsOff: true });
    await db.insert(providerAccountsTable).values({ id: ACCT, email: `${P}@test.invalid`, preferredLanguage: "es" });
    await db.insert(providerProfilesTable).values([
      { id: P, displayName: "Ruiz Plumbing", accountId: ACCT, status: "active", hasDirectApproved: true },
      { id: OK, displayName: "Complete Co", email: `${OK}@test.invalid`, status: "active", hasDirectApproved: true },
    ]);
    // P has no KVK / persoonsnummer yet; OK has everything.
    await db.insert(providerInvoiceTemplatesTable).values([
      { id: P, providerId: P, bankAccountNumber: "NL00TEST", accountHolderName: "Ruiz", invoicePrefix: "HID" },
      { id: OK, providerId: OK, kvkNumber: "K-1", bankAccountNumber: "NL00OK", accountHolderName: "OK", invoicePrefix: "HOK" },
    ]);
    await approvedJob(P, 1);
    await approvedJob(OK, 2);
  });

  afterAll(async () => {
    setInvoiceEmailSenderForTests();
    vi.restoreAllMocks();
    if (prevAdmin === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = prevAdmin;
    const invoiceIds = (await db.select({ id: directInvoicesTable.id }).from(directInvoicesTable).where(eq(directInvoicesTable.clientOrgId, ORG))).map((r) => r.id);
    const jobIds = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(eq(directAssignmentsTable.clientOrgId, ORG))).map((r) => r.id);
    await pool.query("DELETE FROM direct_invoice_runs WHERE client_org_id = $1", [ORG]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1) OR recipient_id = ANY($2)", [[`%${ORG}%`, `%${P}%`, `%${OK}%`], [P, OK]]).catch(() => {});
    if (invoiceIds.length) {
      await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [invoiceIds]).catch(() => {});
      await pool.query("DELETE FROM direct_invoice_jobs WHERE invoice_id = ANY($1)", [invoiceIds]).catch(() => {});
    }
    for (const t of ["direct_proof_tokens", "direct_assignment_audit"]) await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobIds]).catch(() => {});
    await db.delete(directEligibleJobsTable).where(eq(directEligibleJobsTable.clientOrgId, ORG)).catch(() => {});
    if (invoiceIds.length) await db.delete(directInvoicesTable).where(inArray(directInvoicesTable.id, invoiceIds)).catch(() => {});
    await db.delete(directAssignmentsTable).where(eq(directAssignmentsTable.clientOrgId, ORG)).catch(() => {});
    await pool.query("DELETE FROM invoice_sequence WHERE id = ANY($1)", [[P, OK]]).catch(() => {});
    await db.delete(providerInvoiceTemplatesTable).where(inArray(providerInvoiceTemplatesTable.providerId, [P, OK])).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, [P, OK])).catch(() => {});
    await db.delete(providerAccountsTable).where(eq(providerAccountsTable.id, ACCT)).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, ORG)).catch(() => {});
  });

  it("the week before the 24th: only the provider with missing details is asked (bell + email in Spanish), once; a reminder from the 22nd", async () => {
    expect(await askForMissingInvoiceDetails(DEC10, { orgId: ORG })).toBe(0);
    expect(await askForMissingInvoiceDetails(DEC18, { orgId: ORG })).toBe(1);
    const [bell] = await bells(`hands-off-invoice-details:${P}:2026-12:ask`);
    expect(bell).toMatchObject({ recipientType: "provider", recipientId: P, title: "Add your invoice details", linkPath: "/provider/profile" });
    expect(sent.map((m) => [m.to, m.subject])).toEqual([[`${P}@test.invalid`, "Agrega tus datos de factura para Lucha Details Test"]]);
    expect(await bells(`hands-off-invoice-details:${OK}:2026-12:ask`)).toHaveLength(0);
    await askForMissingInvoiceDetails(DEC18, { orgId: ORG });
    expect(sent).toHaveLength(1);
    await askForMissingInvoiceDetails(DEC22, { orgId: ORG });
    expect(await bells(`hands-off-invoice-details:${P}:2026-12:remind`)).toHaveLength(1);
    expect(sent).toHaveLength(2);
  });

  it("the 24th skips the provider (asked again), and saving complete details re-runs the invoice at once", async () => {
    sent.length = 0;
    await handsOffInvoiceTick(DEC24, { orgId: ORG });
    expect(await bells(`hands-off-invoice-details:${P}:2026-12:skip`)).toHaveLength(1);
    expect((await db.select().from(directInvoicesTable).where(eq(directInvoicesTable.providerId, P)))).toHaveLength(0);
    // The provider saves the missing KVK number in the portal.
    expect((await request(app).put("/api/provider/me/invoice-template").set(asProvider).send({ kvkNumber: "K-777" })).status).toBe(200);
    // (The route re-runs with the real clock; here the run's day is the 24th.)
    expect(await rerunAfterDetailsSaved(P, new Date(DEC24.getTime() + 5 * 60_000))).toBe(1);
    const [inv] = await db.select().from(directInvoicesTable).where(eq(directInvoicesTable.providerId, P));
    expect(inv?.status).not.toBe("draft");
    expect(inv.totalAmount).toBe(100);
    expect(sent.some((m) => m.to === `${P}@test.invalid` && m.subject.includes("HID"))).toBe(true);
  });
});
