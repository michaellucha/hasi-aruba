/**
 * Admin "Email invoice to provider" (Michael, 24 Dec 2026): the monthly run's email for an invoice an admin
 * issued (e.g. a replacement), both PDFs, the provider's language, a copy to Hasi, the line naming the
 * cancelled invoice it replaces, once per invoice.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import { directClientOrganizationsTable, directInvoicesTable, providerProfilesTable } from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { setInvoiceEmailSenderForTests } from "../lib/orgHandsOffInvoicing.js";
import type { EmailAttachment, SendEmailResult } from "../lib/email.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `aie-org-${tag}`, PROV = `aie-prov-${tag}`, OTHER_PROV = `aie-other-${tag}`;
const EMAIL = `${PROV}@test.invalid`, ADMIN_COPY = `aie-admin-${tag}@test.invalid`;
const INV_OLD = `aie-inv-old-${tag}`, INV_NEW = `aie-inv-new-${tag}`, INV_DRAFT = `aie-inv-draft-${tag}`, INV_OTHER = `aie-inv-other-${tag}`;
type Sent = { to: string; subject: string; html: string; attachments?: EmailAttachment[]; idempotencyKey?: string };
const sent: Sent[] = [];
let failNext = false;
const adminToken = signToken({ sub: `aie-admin-${tag}`, role: "admin", email: `aie-admin-${tag}@test.invalid` }, 600);
const emailIt = (id: string, body: Record<string, unknown> = {}) =>
  request(app).post(`/api/admin/direct/invoices/${id}/email-provider`).set("Authorization", `Bearer ${adminToken}`).send(body);

describe("admin: email an issued invoice to the provider", () => {
  const prevAdmin = process.env.ADMIN_EMAIL;
  beforeAll(async () => {
    process.env.ADMIN_EMAIL = ADMIN_COPY;
    setInvoiceEmailSenderForTests(async (o): Promise<SendEmailResult> => {
      if (failNext) { failNext = false; return { status: "failed", errorMessage: "boom" } as SendEmailResult; }
      sent.push(o); return { status: "sent" } as SendEmailResult;
    });
    vi.spyOn(ObjectStorageService.prototype, "getObjectEntityFile").mockImplementation(async (key) => ({
      download: async () => [Buffer.from(`%PDF-1.4 ${key}`)], delete: async () => undefined,
    }) as never);
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Email Test", financeEmail: `${ORG}@test.invalid`, handsOff: true });
    await db.insert(providerProfilesTable).values([
      { id: PROV, displayName: "Email Handyman", email: EMAIL, status: "active", hasDirectApproved: true },
      { id: OTHER_PROV, displayName: "Other", email: `${OTHER_PROV}@test.invalid`, status: "active", hasDirectApproved: true },
    ]);
    const base = { clientOrgId: ORG, currency: "AWG", billingPeriod: "2026-12" };
    await db.insert(directInvoicesTable).values([
      { ...base, id: INV_OLD, providerId: PROV, invoiceNumber: "INV-0019", status: "cancelled", totalAmount: 152.5, pdfStorageKey: "/objects/old.pdf" },
      { ...base, id: INV_NEW, providerId: PROV, invoiceNumber: "INV-0020", status: "finalized", totalAmount: 1313.5, pdfStorageKey: "/objects/new.pdf", proofOfWorkPdfStorageKey: "/objects/new-report.pdf" },
      { ...base, id: INV_DRAFT, providerId: PROV, invoiceNumber: null, status: "draft", totalAmount: 10 },
      { ...base, id: INV_OTHER, providerId: OTHER_PROV, invoiceNumber: "INV-0005", status: "cancelled", totalAmount: 10, pdfStorageKey: "/objects/x.pdf" },
    ] as never);
  });

  afterAll(async () => {
    if (prevAdmin === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = prevAdmin;
    setInvoiceEmailSenderForTests();
    vi.restoreAllMocks();
    await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [[INV_OLD, INV_NEW, INV_DRAFT, INV_OTHER]]).catch(() => {});
    await db.delete(directInvoicesTable).where(inArray(directInvoicesTable.id, [INV_OLD, INV_NEW, INV_DRAFT, INV_OTHER])).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, [PROV, OTHER_PROV])).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, ORG)).catch(() => {});
  });

  it("needs an admin", async () => {
    expect((await request(app).post(`/api/admin/direct/invoices/${INV_NEW}/email-provider`).send({})).status).toBe(401);
  });

  it("refuses an unissued invoice and a replaced number that is not a cancelled invoice of this provider", async () => {
    expect((await emailIt(INV_DRAFT)).status).toBe(409);
    expect((await emailIt(INV_NEW, { replacesInvoiceNumber: "INV-0005" })).status).toBe(400);
    expect((await emailIt(INV_NEW, { replacesInvoiceNumber: "INV-0020" })).status).toBe(400);
    expect(sent).toEqual([]);
  });

  it("a failed send records nothing, so it can be tried again", async () => {
    failNext = true;
    expect((await emailIt(INV_NEW, { replacesInvoiceNumber: "INV-0019" })).status).toBe(502);
    expect((await pool.query("SELECT 1 FROM audit_logs WHERE entity_id = $1", [INV_NEW])).rowCount).toBe(0);
  });

  it("emails the provider (both PDFs, the replaced invoice named) and the copy to Hasi, once", async () => {
    const r = await emailIt(INV_NEW, { replacesInvoiceNumber: "INV-0019" });
    expect([r.status, r.body.invoiceNumber, r.body.adminCopy, r.body.replaces]).toEqual([200, "INV-0020", true, "INV-0019"]);
    expect(sent.map((m) => m.to)).toEqual([EMAIL, ADMIN_COPY]);
    const [toProvider, copy] = sent;
    expect(toProvider.subject).toBe("Your invoice INV-0020 for Lucha Email Test is ready to send");
    expect(toProvider.html).toContain("This invoice replaces invoice INV-0019, which is cancelled.");
    expect(toProvider.html).toContain("AWG 1313.50");
    expect(toProvider.attachments?.map((a) => a.filename)).toEqual(["Invoice-INV-0020.pdf", "Work-report-INV-0020.pdf"]);
    expect(toProvider.idempotencyKey).toBe(`admin-invoice:${INV_NEW}:provider`);
    expect(copy.subject).toBe(`Copy: ${toProvider.subject}`);
    expect(copy.html).toContain("Copy for Hasi.");

    const again = await emailIt(INV_NEW, { replacesInvoiceNumber: "INV-0019" });
    expect([again.status, again.body.code]).toEqual([409, "already_emailed"]);
    expect(sent).toHaveLength(2);
  });
});
