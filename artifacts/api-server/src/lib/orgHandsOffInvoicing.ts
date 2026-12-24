/**
 * Hands-off monthly invoices (Michael, 17 Nov 2026: "Hasi staff do nothing for Lucha jobs", part 3).
 *
 * Only for organizations with `direct_client_organizations.hands_off` on. On the 24th of every month
 * (Aruba time, UTC−4, from HANDS_OFF_INVOICE_HOUR, default 06:00), for every provider with approved work
 * for the organization that is not on an invoice yet, Hasi builds and issues that provider's invoice the
 * way a Hasi admin does — the admin "Create invoice" and "Finalize" code itself (lib/directInvoiceAdmin):
 * same job rules, amounts, provider's own number counter, provider-detail snapshot, invoice and work-report
 * PDFs; the visits become `invoiced` and the case sync tells Lucha (financialStatus invoiced). Then Hasi
 * emails the invoice (both PDFs) to the PROVIDER only, in the provider's language; the provider sends it to
 * the organization. A copy goes to Hasi's admin notification address (ADMIN_EMAIL). The organization's
 * finance address is never emailed.
 *
 * Period (plan §13.1): the work that became eligible (Hasi's approval) before 00:00 Aruba time on the 24th,
 * of any earlier month too; later work waits for the next 24th. The organization's invoiceCutoffDay (25 by
 * default) is not used for hands-off organizations: it only times the provider reminders, which hands-off
 * organizations do not get (lib/directReminders). Invoice date = the 24th, billing period = that month.
 *
 * Left out of this run (picked up by a later run once cleared): a visit with a questioned charge
 * (charge_flagged_at) and a visit whose case is cancelled. The admin's own invoicing is unchanged.
 *
 * One row per organization + provider + month (direct_invoice_runs) is the claim: several server instances
 * and overlapping loops never issue twice. A provider without an email address, with incomplete invoice
 * details, or whose PDFs fail is skipped whole (nothing half-issued: the draft is removed), Hasi admins get a
 * notice with the reason, and the next loop tries again, at most HANDS_OFF_INVOICE_MAX_ATTEMPTS times
 * (6), HANDS_OFF_INVOICE_RETRY_MINUTES (30) apart. Emails use one fixed key per invoice and recipient
 * (emailKey; the same on every try, so a send that timed out is not emailed twice) through the existing
 * outbox, retried the same way. When every provider of the month is settled, admins get one notice-only
 * bell summing up the run.
 *
 * An admin's own draft invoice for the provider and organization is never removed: that provider is skipped
 * with a notice (admin_draft) until the admin finalizes or deletes it. The visits are checked again for a
 * questioned charge or a cancelled case inside the transaction that writes the draft.
 *
 * Catch-up: when the server did not run on the 24th, the 25th and 26th run that period too (same cutoff,
 * invoice date and period; still one invoice per organization, provider and month).
 *
 * Events (events.md, to every case with a visit on the invoice): invoice.issued, invoice.emailed (to the
 * provider), invoice.delivery_failed (the provider could not be emailed; after the last try).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db, pool, directClientOrganizationsTable, directInvoiceJobsTable, directInvoiceRunsTable, directInvoicesTable,
  platformSettingsTable, providerAccountsTable, providerInvoiceTemplatesTable, providerProfilesTable,
} from "@workspace/db";
import { beginDirectInvoiceFinalization, createDirectInvoiceDraft, recoverStaleAdminInvoiceFinalization, type DraftTx } from "./directInvoiceAdmin";
import { DIRECT_INVOICE_OPEN_STATUSES, DIRECT_INVOICE_ORG_VISIBLE_STATUSES, DIRECT_INVOICE_TERMINAL_STATUSES } from "./directInvoiceReconciliation";
import { adminNotificationEmail, buildEmail, sendEmailWithAttachments, type EmailAttachment, type SendEmailResult } from "./email";
import { appendCaseEvent } from "./orgCases";
import { masked } from "./customerPrivacy";
import { notify, notifyAdmin } from "./notify";
import { ObjectStorageService } from "./objectStorage";
import { generateId } from "./tokens";
import { logger } from "./logger";
import { logAudit } from "./audit";

type Org = typeof directClientOrganizationsTable.$inferSelect;
type Run = typeof directInvoiceRunsTable.$inferSelect;
type Invoice = typeof directInvoicesTable.$inferSelect;

const ACTOR = "system:hands_off_invoicing";
const ARUBA_OFFSET_MS = 4 * 3_600_000; // Aruba is UTC−4 all year (no daylight saving time)
export const INVOICE_RUN_DAY = 24;

// ─── Settings ────────────────────────────────────────────────────────────────

export interface InvoiceRunSettings { hour: number; maxAttempts: number; retryMs: number; leaseMs: number }

const int = (v: string | undefined, fallback: number, min: number) => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isInteger(n) && n >= min ? n : fallback;
};

export function invoiceRunSettings(): InvoiceRunSettings {
  return {
    hour: Math.min(23, int(process.env.HANDS_OFF_INVOICE_HOUR, 6, 0)),
    maxAttempts: int(process.env.HANDS_OFF_INVOICE_MAX_ATTEMPTS, 6, 1),
    retryMs: int(process.env.HANDS_OFF_INVOICE_RETRY_MINUTES, 30, 1) * 60_000,
    // Longer than an admin finalization may take before it counts as stale (15 min).
    leaseMs: 20 * 60_000,
  };
}

export interface InvoiceRunWindow { period: string; invoiceDate: string; cutoff: Date; catchUp: boolean }

/** Days after the 24th on which a period whose run did not happen is still run (Hasi Check nice-to-have 5). */
export const CATCH_UP_DAYS = 2;

/**
 * The run of this moment: on the 24th (Aruba time) from the run hour on; on the 25th and 26th (any hour) as a
 * catch-up of that month's period (`catchUp`); else null.
 */
export function invoiceRunWindow(now: Date, s: InvoiceRunSettings = invoiceRunSettings()): InvoiceRunWindow | null {
  const aruba = new Date(now.getTime() - ARUBA_OFFSET_MS);
  const day = aruba.getUTCDate();
  const onDay = day === INVOICE_RUN_DAY && aruba.getUTCHours() >= s.hour;
  const catchUp = day > INVOICE_RUN_DAY && day <= INVOICE_RUN_DAY + CATCH_UP_DAYS;
  if (!onDay && !catchUp) return null;
  const y = aruba.getUTCFullYear(), m = aruba.getUTCMonth();
  const period = `${y}-${String(m + 1).padStart(2, "0")}`;
  return { period, invoiceDate: `${period}-${INVOICE_RUN_DAY}`, cutoff: new Date(Date.UTC(y, m, INVOICE_RUN_DAY) + ARUBA_OFFSET_MS), catchUp };
}

// ─── Test seams ──────────────────────────────────────────────────────────────

type Sender = (o: { to: string; subject: string; html: string; attachments?: EmailAttachment[]; idempotencyKey?: string }) => Promise<SendEmailResult>;
let sender: Sender = sendEmailWithAttachments;
/** Tests: a fake email transport (undefined restores the real one). */
export function setInvoiceEmailSenderForTests(f?: Sender) { sender = f ?? sendEmailWithAttachments; }

const loadPdf = async (key: string): Promise<Buffer> => {
  const file = await new ObjectStorageService().getObjectEntityFile(key);
  const [buf] = await file.download();
  return buf as Buffer;
};

// ─── Which work goes on the invoice ──────────────────────────────────────────

const TERMINAL = [...DIRECT_INVOICE_TERMINAL_STATUSES] as string[];
// Jobs on a draft are not taken: the admin "Create invoice" absorbs the provider's drafts for the organization.
const TAKEN = [...DIRECT_INVOICE_OPEN_STATUSES.filter((st) => st !== "draft"), ...TERMINAL] as string[];

/**
 * Approved work of the organization not on an issued (or being issued) invoice, eligible before the cutoff,
 * without a questioned charge and not in a cancelled case.
 */
async function candidates(orgId: string, cutoff: Date, providerId: string | null = null): Promise<{ id: string; providerId: string }[]> {
  const r = await pool.query(
    `SELECT ej.id, ej.provider_id FROM direct_eligible_jobs ej
       JOIN direct_assignments a ON a.id = ej.assignment_id
       LEFT JOIN direct_cases c ON c.id = a.case_id
      WHERE ej.client_org_id = $1 AND ej.eligible_at < $2 AND ($3::text IS NULL OR ej.provider_id = $3)
        AND a.status IN ('admin_approved', 'ready_for_invoice', 'invoiced')
        AND a.charge_flagged_at IS NULL
        AND c.cancelled_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM direct_invoice_jobs ij JOIN direct_invoices i ON i.id = ij.invoice_id
                         WHERE ij.eligible_job_id = ej.id AND i.status = ANY($4::text[]))
        AND NOT EXISTS (SELECT 1 FROM direct_invoices i WHERE i.id = ej.invoice_id AND i.status = ANY($5::text[]))
      ORDER BY ej.eligible_at, ej.id`,
    [orgId, cutoff, providerId, TAKEN, TERMINAL],
  );
  return (r.rows as { id: string; provider_id: string }[]).map((x) => ({ id: x.id, providerId: x.provider_id }));
}

/**
 * Inside the transaction that writes the draft (Hasi Check nice-to-have 4): locks the jobs' visits and their
 * cases, then checks again that none got a questioned charge or a cancelled case since they were chosen.
 * Setting a charge flag or cancelling a case updates those rows, so it either commits first (seen here)
 * or waits until the draft is written.
 */
export async function recheckInDraft(tx: DraftTx, assignmentIds: string[]): Promise<string | null> {
  if (assignmentIds.length === 0) return null;
  const ids = sql.join(assignmentIds.map((id) => sql`${id}`), sql`, `);
  await tx.execute(sql`SELECT id FROM direct_assignments WHERE id IN (${ids}) ORDER BY id FOR UPDATE`);
  await tx.execute(sql`SELECT id FROM direct_cases WHERE id IN (SELECT case_id FROM direct_assignments WHERE id IN (${ids})) ORDER BY id FOR UPDATE`);
  const bad = await tx.execute(sql`
    SELECT a.id FROM direct_assignments a LEFT JOIN direct_cases c ON c.id = a.case_id
     WHERE a.id IN (${ids})
       AND (a.charge_flagged_at IS NOT NULL OR c.cancelled_at IS NOT NULL
            OR a.status NOT IN ('admin_approved', 'ready_for_invoice', 'invoiced'))
     LIMIT 1`);
  return bad.rows.length ? "a charge was questioned or a case cancelled since the jobs were chosen" : null;
}

/** A draft the run made (its audit row), as opposed to an admin's. */
async function madeByRun(invoiceId: string): Promise<boolean> {
  const r = await pool.query(
    "SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'create_direct_invoice' AND actor = $2 LIMIT 1", [invoiceId, ACTOR]);
  return (r.rowCount ?? 0) > 0;
}

const ADMIN_DRAFT_TEXT = "a Hasi admin's draft invoice for this provider and organization is open, and Hasi does not remove it (finalize or delete the draft)";

// ─── Small helpers ───────────────────────────────────────────────────────────

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const money = (n: number) => Math.round(n * 100) / 100;
const fmt = (currency: string, n: number) => `${currency} ${money(n).toFixed(2)}`;

async function providerContact(providerId: string): Promise<{ name: string; email: string | null; lang: "en" | "es" }> {
  const [p] = await db.select({
    name: providerProfilesTable.displayName, profileEmail: providerProfilesTable.email,
    accountEmail: providerAccountsTable.email, lang: providerAccountsTable.preferredLanguage,
  }).from(providerProfilesTable)
    .leftJoin(providerAccountsTable, eq(providerProfilesTable.accountId, providerAccountsTable.id))
    .where(eq(providerProfilesTable.id, providerId)).limit(1);
  const email = (p?.accountEmail || p?.profileEmail || "").trim();
  return { name: p?.name ?? "Provider", email: email.includes("@") ? email : null, lang: p?.lang === "es" ? "es" : "en" };
}

async function publicUrl(): Promise<string> {
  const [row] = await db.select({ url: platformSettingsTable.hasiPublicUrl }).from(platformSettingsTable)
    .where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => []);
  return row?.url ?? "https://hasiaruba.com";
}

const loadRun = async (id: string) => (await db.select().from(directInvoiceRunsTable).where(eq(directInvoiceRunsTable.id, id)).limit(1))[0];

/** Records the invoice event on every case with a visit on the invoice (once per invoice and case). */
async function invoiceEvents(inv: Invoice, type: string, extra: Record<string, unknown> = {}): Promise<void> {
  const cases = await pool.query(
    `SELECT DISTINCT a.case_id FROM direct_invoice_jobs ij JOIN direct_assignments a ON a.id = ij.assignment_id
      WHERE ij.invoice_id = $1 AND a.case_id IS NOT NULL`, [inv.id]);
  if (cases.rows.length === 0) return;
  const [p] = await db.select({ name: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, inv.providerId)).limit(1);
  for (const { case_id: caseId } of cases.rows as { case_id: string }[]) {
    try {
      await appendCaseEvent(caseId, {
        type,
        data: {
          invoiceId: inv.id, number: inv.invoiceNumber, period: inv.billingPeriod,
          total: { amount: money(inv.totalAmount), currency: inv.currency },
          providerDisplayName: masked(p?.name ?? null), ...extra,
        },
        uniqueKey: `${type}:${inv.id}:${caseId}`,
      });
    } catch (err) {
      logger.warn({ err, caseId, invoiceId: inv.id, type }, "hands-off invoicing: case event failed");
    }
  }
}

/** Removes a draft the run made (nothing half-issued). A draft only; anything further is left alone. */
async function dropDraft(invoiceId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [d] = await tx.select({ id: directInvoicesTable.id }).from(directInvoicesTable)
      .where(and(eq(directInvoicesTable.id, invoiceId), eq(directInvoicesTable.status, "draft"))).for("update");
    if (!d) return;
    await tx.delete(directInvoiceJobsTable).where(eq(directInvoiceJobsTable.invoiceId, invoiceId));
    await tx.delete(directInvoicesTable).where(eq(directInvoicesTable.id, invoiceId));
  }).catch((err) => logger.warn({ err, invoiceId }, "hands-off invoicing: could not remove the draft"));
}

// ─── Claims ──────────────────────────────────────────────────────────────────

/**
 * Takes one step of a run row for this worker: `issue` (pending → working) or `email` (issued → emailing).
 * A row waits HANDS_OFF_INVOICE_RETRY_MINUTES after a failed try; a claim older than the lease (a worker
 * that stopped) can be taken over. Returns the claimed row, or null (someone else has it / not due).
 */
async function claim(id: string, phase: "issue" | "email", now: Date, s: InvoiceRunSettings): Promise<Run | null> {
  const [from, busy, counter] = phase === "issue" ? ["pending", "working", "attempts"] : ["issued", "emailing", "email_attempts"];
  const r = await pool.query(
    `UPDATE direct_invoice_runs SET status = $2, claimed_at = $3, ${counter} = ${counter} + 1, updated_at = $3
      WHERE id = $1 AND ${counter} < $4
        AND ((status = $5 AND (claimed_at IS NULL OR claimed_at <= $6)) OR (status = $2 AND claimed_at <= $7))
      RETURNING id`,
    [id, busy, now, s.maxAttempts, from, new Date(now.getTime() - s.retryMs), new Date(now.getTime() - s.leaseMs)],
  );
  return r.rowCount ? (await loadRun(id)) ?? null : null;
}

/** A claim whose worker stopped on its last allowed try: give up (it is not tried again). */
async function sweepAbandoned(org: Org, w: InvoiceRunWindow, now: Date, s: InvoiceRunSettings): Promise<void> {
  await pool.query(
    `UPDATE direct_invoice_runs SET status = 'gave_up', last_error = COALESCE(last_error, 'The run was interrupted.'), updated_at = $3
      WHERE client_org_id = $1 AND period = $2 AND claimed_at <= $4
        AND ((status = 'working' AND attempts >= $5) OR (status = 'emailing' AND email_attempts >= $5))`,
    [org.id, w.period, now, new Date(now.getTime() - s.leaseMs), s.maxAttempts],
  );
}

// ─── Missing invoice details: the provider is asked directly (autonomy round, audit C4) ──

/** From this day of the month (Aruba time, 08:00) Hasi asks; from REMIND_DAY it reminds once; the run is on the 24th. */
export const ASK_FROM_DAY = 17;
export const REMIND_DAY = 22;

type Template = typeof providerInvoiceTemplatesTable.$inferSelect;
/** The details the admin Finalize (and so the run) needs. */
export const invoiceDetailsComplete = (t: Template | undefined | null) => !!t && !!(t.kvkNumber || t.persoonsnummer) && !!t.bankAccountNumber && !!t.accountHolderName;

/** What keeps this provider's invoice from being made: no email address, incomplete details, or nothing. */
export async function missingInvoiceDetails(providerId: string): Promise<"email" | "details" | null> {
  if (!(await providerContact(providerId)).email) return "email";
  const [tpl] = await db.select().from(providerInvoiceTemplatesTable).where(eq(providerInvoiceTemplatesTable.providerId, providerId)).limit(1);
  return invoiceDetailsComplete(tpl) ? null : "details";
}

function detailsEmail(lang: "en" | "es", name: string, orgName: string, url: string): { subject: string; html: string } {
  const o = esc(orgName), n = esc(name), u = esc(url);
  if (lang === "es") {
    return {
      subject: `Agrega tus datos de factura para ${orgName}`,
      html: buildEmail("es", "Datos de factura", `
    <h2>Faltan tus datos de factura</h2>
    <p>Hola ${n},</p>
    <p>El día 24, Hasi prepara tu factura por tu trabajo para <strong>${o}</strong>. Faltan datos: tu número KVK o persoonsnummer, tu cuenta bancaria y el titular de la cuenta.</p>
    <p>Agrégalos en tu perfil (Datos de factura). En cuanto los guardes, Hasi puede hacer tu factura.</p>
    <p><a class="btn" href="${u}">Completar mis datos</a></p>`),
    };
  }
  return {
    subject: `Add your invoice details for ${orgName}`,
    html: buildEmail("en", "Invoice details", `
    <h2>Your invoice details are missing</h2>
    <p>Hi ${n},</p>
    <p>On the 24th, Hasi makes your invoice for your work for <strong>${o}</strong>. Some details are missing: your KVK number or persoonsnummer, your bank account and the account holder.</p>
    <p>Add them in your profile (Invoice details). As soon as you save them, Hasi can make your invoice.</p>
    <p><a class="btn" href="${u}">Complete my details</a></p>`),
  };
}

/** Bell + WhatsApp (and email when there is an address) to the provider, once per provider, month and step. */
async function askProviderForDetails(providerId: string, org: Pick<Org, "name">, period: string, step: "ask" | "remind" | "skip", what: "email" | "details"): Promise<void> {
  const eventKey = `hands-off-invoice-details:${providerId}:${period}:${step}`;
  // Once per step: the 5-minute loop must not email again (the bell itself is deduplicated by its key).
  if ((await pool.query("SELECT 1 FROM notifications WHERE event_key = $1", [eventKey])).rowCount) return;
  await notify({
    recipientType: "provider", recipientId: providerId, eventKey, type: "invoice", linkPath: "/provider/profile",
    title: what === "email" ? "Add your email address" : "Add your invoice details",
    body: what === "email"
      ? `On the 24th Hasi makes your invoice for ${org.name} and emails it to you, but your profile has no email address. Add it in your profile.`
      : `On the 24th Hasi makes your invoice for ${org.name}. Your invoice details are missing (KVK number or persoonsnummer, bank account and account holder). Add them in your profile.`,
  });
  const p = await providerContact(providerId);
  if (what === "details" && p.email) {
    const mail = detailsEmail(p.lang, p.name, org.name, `${await publicUrl()}/provider/profile`);
    await sender({ to: p.email, subject: mail.subject, html: mail.html, idempotencyKey: eventKey }).catch(() => undefined);
  }
}

/**
 * Days ASK_FROM_DAY–23 (Aruba time, from 08:00): every provider with approved work for a hands-off organization
 * that is not invoiced yet, whose invoice could not be made (details or email missing), is asked directly, and
 * reminded once from REMIND_DAY. Returns how many providers still miss something.
 */
export async function askForMissingInvoiceDetails(now = new Date(), opts: { orgId?: string } = {}): Promise<number> {
  const aruba = new Date(now.getTime() - ARUBA_OFFSET_MS);
  const day = aruba.getUTCDate();
  if (day < ASK_FROM_DAY || day >= INVOICE_RUN_DAY || aruba.getUTCHours() < 8) return 0;
  const period = `${aruba.getUTCFullYear()}-${String(aruba.getUTCMonth() + 1).padStart(2, "0")}`;
  const step = day >= REMIND_DAY ? "remind" : "ask";
  const orgs = await db.select().from(directClientOrganizationsTable).where(and(
    eq(directClientOrganizationsTable.handsOff, true), eq(directClientOrganizationsTable.isActive, true),
    ...(opts.orgId ? [eq(directClientOrganizationsTable.id, opts.orgId)] : [])));
  let n = 0;
  for (const org of orgs) {
    for (const providerId of new Set((await candidates(org.id, now)).map((x) => x.providerId))) {
      try {
        const what = await missingInvoiceDetails(providerId);
        if (!what) continue;
        await askProviderForDetails(providerId, org, period, step, what);
        n++;
      } catch (err) {
        logger.warn({ err, providerId, orgId: org.id }, "hands-off invoicing: asking for invoice details failed");
      }
    }
  }
  return n;
}

/**
 * The provider saved complete invoice details during a run's days: their skipped run of this month gets fresh
 * tries at once (a run that gave up included). Outside the run's days nothing is needed: the next 24th takes it.
 */
export async function rerunAfterDetailsSaved(providerId: string, now = new Date()): Promise<number> {
  const w = invoiceRunWindow(now);
  if (!w || (await missingInvoiceDetails(providerId))) return 0;
  const r = await pool.query(
    `UPDATE direct_invoice_runs SET status = 'pending', attempts = 0, claimed_at = NULL, updated_at = $3
      WHERE provider_id = $1 AND period = $2 AND status IN ('pending', 'gave_up') AND invoice_id IS NULL
        AND (last_error LIKE '%invoice details are incomplete%' OR last_error LIKE '%no email address%')
      RETURNING client_org_id`, [providerId, w.period, now]);
  for (const orgId of new Set((r.rows as { client_org_id: string }[]).map((x) => x.client_org_id))) {
    await handsOffInvoiceTick(now, { orgId }).catch((err) => logger.warn({ err, orgId }, "hands-off invoicing: re-run after details failed"));
  }
  return r.rowCount ?? 0;
}

// ─── Issuing ─────────────────────────────────────────────────────────────────

type Counters = { issued: number; emailed: number; skipped: number };

/** A try that did not issue: back to pending (or gave_up after the last try), and a notice with the reason. */
async function skipIssue(run: Run, org: Org, now: Date, s: InvoiceRunSettings, reason: string, text: string, c: Counters): Promise<void> {
  const gaveUp = run.attempts >= s.maxAttempts;
  await pool.query(
    "UPDATE direct_invoice_runs SET status = $2, last_error = $3, claimed_at = $4, updated_at = $4 WHERE id = $1 AND status = 'working'",
    [run.id, gaveUp ? "gave_up" : "pending", text, now],
  );
  c.skipped++;
  const p = await providerContact(run.providerId);
  // The provider can fix this themselves: ask them directly (autonomy round, audit C4); saving the details re-runs it.
  if (reason === "details" || reason === "no_email") await askProviderForDetails(run.providerId, org, run.period, "skip", reason === "no_email" ? "email" : "details");
  await notifyAdmin({
    eventKey: `hands-off-invoice:${org.id}:${run.providerId}:${run.period}:skip:${reason}`,
    title: "A Lucha invoice was not issued",
    body: `${p.name}'s ${run.period} invoice for ${org.name} was not issued: ${text}. ${gaveUp
      ? "Hasi stopped trying; the work stays uninvoiced and goes into next month's run (or issue the invoice by hand)."
      : `Hasi tries again by itself (try ${run.attempts} of ${s.maxAttempts}).`}`,
    linkPath: "/admin/direct/invoices", type: "invoice",
  });
  logger.warn({ orgId: org.id, providerId: run.providerId, period: run.period, reason }, "hands-off invoice skipped");
}

async function markIssued(run: Run, inv: Invoice, now: Date, c: Counters): Promise<void> {
  await pool.query(
    "UPDATE direct_invoice_runs SET status = 'issued', invoice_id = $2, last_error = NULL, claimed_at = NULL, updated_at = $3 WHERE id = $1 AND status = 'working'",
    [run.id, inv.id, now],
  );
  c.issued++;
  await invoiceEvents(inv, "invoice.issued");
  logger.info({ invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, providerId: run.providerId, period: run.period }, "hands-off invoice issued");
}

/** One try at issuing this provider's invoice (the row is claimed: status working). */
async function issue(run: Run, org: Org, w: InvoiceRunWindow, now: Date, s: InvoiceRunSettings, c: Counters): Promise<void> {
  // An earlier try that stopped after the invoice was issued: carry on with the email.
  if (run.invoiceId) {
    const [prev] = await db.select().from(directInvoicesTable).where(eq(directInvoicesTable.id, run.invoiceId)).limit(1);
    if (prev && DIRECT_INVOICE_ORG_VISIBLE_STATUSES.includes(prev.status)) return markIssued(run, prev, now, c);
  }
  const p = await providerContact(run.providerId);
  if (!p.email) return skipIssue(run, org, now, s, "no_email", "the provider has no email address in Hasi", c);
  const [tpl] = await db.select().from(providerInvoiceTemplatesTable).where(eq(providerInvoiceTemplatesTable.providerId, run.providerId)).limit(1);
  // The same details the admin Finalize requires; checked first so no draft is made for nothing.
  if (!invoiceDetailsComplete(tpl)) {
    return skipIssue(run, org, now, s, "details", "the provider's invoice details are incomplete (KVK number or persoonsnummer, bank account and account holder)", c);
  }
  // An invoice of this provider for the organization being finalized right now (an admin, or a stopped
  // try): recover it if it is stale, else wait for it without using up a try.
  const finalizing = await db.select().from(directInvoicesTable).where(and(
    eq(directInvoicesTable.providerId, run.providerId), eq(directInvoicesTable.clientOrgId, org.id), eq(directInvoicesTable.status, "finalizing")));
  for (const f of finalizing) {
    if ((await recoverStaleAdminInvoiceFinalization(f)).status === "finalizing") {
      await pool.query("UPDATE direct_invoice_runs SET status = 'pending', attempts = attempts - 1, claimed_at = NULL, updated_at = $2 WHERE id = $1 AND status = 'working'", [run.id, now]);
      return;
    }
  }
  // A draft of this provider for the organization (Hasi Check nice-to-have 3). The run's own draft from a
  // try that stopped is removed; an admin's draft is never touched (the admin "Create invoice" would absorb
  // it): this provider is skipped with a notice until the admin finalizes or deletes it.
  const drafts = await db.select({ id: directInvoicesTable.id }).from(directInvoicesTable).where(and(
    eq(directInvoicesTable.providerId, run.providerId), eq(directInvoicesTable.clientOrgId, org.id), eq(directInvoicesTable.status, "draft")));
  let adminDraft = false;
  for (const d of drafts) {
    if (d.id === run.invoiceId || (await madeByRun(d.id))) await dropDraft(d.id);
    else adminDraft = true;
  }
  if (adminDraft) return skipIssue(run, org, now, s, "admin_draft", ADMIN_DRAFT_TEXT, c);
  const ids = (await candidates(org.id, w.cutoff, run.providerId)).map((x) => x.id);
  if (ids.length === 0) {
    // Nothing left (e.g. flagged meanwhile): nothing to issue this month.
    await pool.query("UPDATE direct_invoice_runs SET status = 'nothing', claimed_at = NULL, updated_at = $2 WHERE id = $1 AND status = 'working'", [run.id, now]);
    return;
  }
  const draft = await createDirectInvoiceDraft({
    providerId: run.providerId, clientOrgId: org.id, invoiceDate: w.invoiceDate, billingPeriod: w.period,
    language: org.preferredInvoiceLanguage, actor: ACTOR, actorRole: "system", onlyEligibleJobIds: ids,
    recheck: recheckInDraft,
  });
  if (draft.status === 409 && draft.body.code === "open_draft") return skipIssue(run, org, now, s, "admin_draft", ADMIN_DRAFT_TEXT, c);
  if (draft.status === 409 && draft.body.code === "recheck") {
    // A charge was questioned or a case cancelled after the jobs were chosen: choose again on the next
    // loop, without using up a try (nothing was made).
    await pool.query("UPDATE direct_invoice_runs SET status = 'pending', attempts = attempts - 1, claimed_at = NULL, updated_at = $2 WHERE id = $1 AND status = 'working'", [run.id, now]);
    return;
  }
  if (draft.status !== 201) return skipIssue(run, org, now, s, "draft", String(draft.body.error ?? "the draft could not be made"), c);
  const invoiceId = String(draft.body.id);
  await pool.query("UPDATE direct_invoice_runs SET invoice_id = $2 WHERE id = $1", [run.id, invoiceId]);
  let outcome: { ok: true; invoice: Invoice } | { ok: false; message: string };
  try {
    const start = await beginDirectInvoiceFinalization(invoiceId, { actor: ACTOR, actorRole: "system" });
    outcome = start.kind === "respond" ? { ok: false, message: String(start.body.error ?? `finalize answered ${start.status}`) } : await start.finish();
  } catch (err) {
    logger.error({ err, invoiceId }, "hands-off invoicing: finalize threw");
    outcome = { ok: false, message: "Could not finalize the invoice." };
  }
  if (!outcome.ok) {
    await dropDraft(invoiceId);
    return skipIssue(run, org, now, s, "finalize", `the invoice could not be finalized (${outcome.message.replace(/\.?\s*(Please retry|Refresh and review the invoice|Refresh and try again)\.?$/i, "")})`, c);
  }
  return markIssued(run, outcome.invoice, now, c);
}

// ─── The email to the provider ───────────────────────────────────────────────

function providerEmail(lang: "en" | "es", v: {
  providerName: string; orgName: string; financeEmail: string | null; number: string; period: string; jobs: number; total: string; invoicesUrl: string;
  /** Admin email of a replacement invoice: the number of the invoice it replaces (cancelled). */
  replaces?: string | null;
}): { subject: string; html: string } {
  const n = esc(v.number), org = esc(v.orgName), name = esc(v.providerName), fin = v.financeEmail ? esc(v.financeEmail) : null;
  const old = v.replaces ? esc(v.replaces) : null;
  if (lang === "es") {
    return {
      subject: `Tu factura ${v.number} para ${v.orgName} está lista para enviar`,
      html: buildEmail("es", `Factura ${n}`, `
    <h2>Tu factura para ${org} está lista</h2>
    <p>Hola ${name},</p>
    <p>Hasi preparó tu factura <strong>${n}</strong> por el trabajo para <strong>${org}</strong> (${v.jobs} ${v.jobs === 1 ? "trabajo" : "trabajos"}, periodo ${esc(v.period)}). Total: <strong>${esc(v.total)}</strong>. La factura y el informe de trabajo van adjuntos.</p>${old ? `
    <p><strong>Esta factura reemplaza la factura ${old}, que está anulada.</strong> No envíes ${old}; si ya la enviaste, avisa a ${org} que ${n} la reemplaza.</p>` : ""}
    <p><strong>Envía tú la factura a ${org}</strong>${fin ? ` (finanzas: ${fin})` : ""}. Hasi no se la envía.</p>
    <p>Cuando la hayas enviado, márcala como enviada en Hasi:</p>
    <p><a class="btn" href="${esc(v.invoicesUrl)}">Mis facturas</a></p>
    <p>¿Algo no está bien en la factura? Contacta a Hasi antes de enviarla.</p>`),
    };
  }
  return {
    subject: `Your invoice ${v.number} for ${v.orgName} is ready to send`,
    html: buildEmail("en", `Invoice ${n}`, `
    <h2>Your invoice for ${org} is ready</h2>
    <p>Hi ${name},</p>
    <p>Hasi prepared your invoice <strong>${n}</strong> for your work for <strong>${org}</strong> (${v.jobs} ${v.jobs === 1 ? "job" : "jobs"}, period ${esc(v.period)}). Total: <strong>${esc(v.total)}</strong>. The invoice and the work report are attached.</p>${old ? `
    <p><strong>This invoice replaces invoice ${old}, which is cancelled.</strong> Do not send ${old}; if you already sent it, tell ${org} that ${n} replaces it.</p>` : ""}
    <p><strong>Please send the invoice to ${org} yourself</strong>${fin ? ` (finance: ${fin})` : ""}. Hasi does not send it to them.</p>
    <p>Once you have sent it, mark it as sent in Hasi:</p>
    <p><a class="btn" href="${esc(v.invoicesUrl)}">My invoices</a></p>
    <p>Something not right on the invoice? Contact Hasi before you send it.</p>`),
  };
}

/**
 * One fixed key per invoice and recipient, the same on every try (Hasi Check nice-to-have 1): when a send
 * went out but was reported failed (a timeout) or the server stopped before `emailed_at` was saved, the
 * next try reuses the key and Resend answers it as the same message instead of emailing again. A real
 * failure is still tried again by the run (the same email, so the same key is valid for Resend).
 */
export const emailKey = (invoiceId: string, to: "provider" | "admin") => `hands-off-invoice:${invoiceId}:${to}`;

/** A try that did not deliver: back to issued (or gave_up after the last try, then Lucha is told). */
async function failEmail(run: Run, inv: Invoice | undefined, now: Date, s: InvoiceRunSettings, reason: string, text: string): Promise<void> {
  const gaveUp = run.emailAttempts >= s.maxAttempts;
  await pool.query(
    "UPDATE direct_invoice_runs SET status = $2, last_error = $3, claimed_at = $4, updated_at = $4 WHERE id = $1 AND status = 'emailing'",
    [run.id, gaveUp ? "gave_up" : "issued", text, now],
  );
  if (gaveUp && inv && !run.emailedAt) await invoiceEvents(inv, "invoice.delivery_failed", { to: "provider", reason });
  logger.warn({ runId: run.id, invoiceId: run.invoiceId, reason, gaveUp }, "hands-off invoice email failed");
}

/** Emails the issued invoice to the provider, then the copy to Hasi's admin address (the row is claimed: emailing). */
async function deliver(run: Run, org: Org, now: Date, s: InvoiceRunSettings, c: Counters): Promise<void> {
  const [inv] = run.invoiceId ? await db.select().from(directInvoicesTable).where(eq(directInvoicesTable.id, run.invoiceId)).limit(1) : [];
  if (!inv?.pdfStorageKey) return failEmail(run, inv, now, s, "pdf_missing", "the issued invoice has no PDF");
  const p = await providerContact(run.providerId);
  let attachments: EmailAttachment[];
  try {
    const number = inv.invoiceNumber ?? inv.id;
    attachments = [{ filename: `Invoice-${number}.pdf`, content: (await loadPdf(inv.pdfStorageKey)).toString("base64") }];
    if (inv.proofOfWorkPdfStorageKey) {
      attachments.push({ filename: `Work-report-${number}.pdf`, content: (await loadPdf(inv.proofOfWorkPdfStorageKey)).toString("base64") });
    }
  } catch (err) {
    logger.warn({ err, invoiceId: inv.id }, "hands-off invoicing: PDF could not be read");
    return failEmail(run, inv, now, s, "pdf_unreadable", "the invoice PDF could not be read from storage");
  }
  const [{ jobs }] = (await pool.query("SELECT count(*)::int AS jobs FROM direct_invoice_jobs WHERE invoice_id = $1", [inv.id])).rows as { jobs: number }[];
  const base = await publicUrl();
  const mail = providerEmail(p.lang, {
    providerName: p.name, orgName: org.name, financeEmail: org.financeEmail || null, number: inv.invoiceNumber ?? inv.id,
    period: inv.billingPeriod ?? run.period, jobs, total: fmt(inv.currency, inv.totalAmount), invoicesUrl: `${base}/provider/direct/invoices`,
  });

  if (!run.emailedAt) {
    if (!p.email) return failEmail(run, inv, now, s, "no_email", "the provider has no email address");
    const r = await sender({ to: p.email, subject: mail.subject, html: mail.html, attachments, idempotencyKey: emailKey(inv.id, "provider") });
    if (r.status === "failed") return failEmail(run, inv, now, s, "provider_email_failed", `the email to the provider failed${r.errorMessage ? ` (${r.errorMessage})` : ""}`);
    await pool.query("UPDATE direct_invoice_runs SET emailed_at = $2 WHERE id = $1", [run.id, now]);
    run = { ...run, emailedAt: now };
    c.emailed++;
    await invoiceEvents(inv, "invoice.emailed", { to: "provider" });
  }
  const adminTo = adminNotificationEmail();
  if (adminTo && !run.adminCopiedAt) {
    const note = `<p style="background:#f4f4f4;padding:8px 12px;border-radius:6px"><strong>Copy for Hasi.</strong> Sent to ${esc(p.name)} (${esc(p.email ?? "")}) for ${esc(org.name)}; the provider sends it on. Nothing to do.</p>`;
    const html = mail.html.replace('<div class="body">', `<div class="body">${note}`);
    const r = await sender({ to: adminTo, subject: `Copy: ${mail.subject}`, html, attachments, idempotencyKey: emailKey(inv.id, "admin") });
    if (r.status === "failed") return failEmail(run, inv, now, s, "admin_copy_failed", "the copy to Hasi's admin address failed");
    await pool.query("UPDATE direct_invoice_runs SET admin_copied_at = $2 WHERE id = $1", [run.id, now]);
  }
  await pool.query(
    "UPDATE direct_invoice_runs SET status = 'done', last_error = NULL, claimed_at = NULL, updated_at = $2 WHERE id = $1 AND status = 'emailing'",
    [run.id, now],
  );
}

// ─── Admin: email an issued invoice to the provider ──────────────────────────

/** Statuses of an invoice that was issued and is still valid (not draft, finalizing, cancelled, paid or corrected). */
const EMAILABLE = ["finalized", "downloaded", "provider_marked_sent"];
export const ADMIN_EMAIL_ACTION = "email_direct_invoice";
export const adminEmailKey = (invoiceId: string, to: "provider" | "admin") => `admin-invoice:${invoiceId}:${to}`;

export type AdminInvoiceEmailOutcome = { status: number; body: Record<string, unknown> };

/**
 * Admin "Email invoice to provider" (Michael, 24 Dec 2026: invoices an admin issued outside the monthly run,
 * e.g. a replacement): the run's own email, unchanged — both PDFs, the provider's language, then the copy to
 * Hasi's admin address — plus, for a replacement, the line that it replaces the cancelled invoice. Once per
 * invoice (an audit row; Resend keys per invoice and recipient guard a retried send). Records the same
 * invoice.issued / invoice.emailed case events as the run (once per invoice and case).
 */
export async function emailInvoiceToProvider(
  invoiceId: string, opts: { actor: string; replacesInvoiceNumber?: string | null },
): Promise<AdminInvoiceEmailOutcome> {
  const [inv] = await db.select().from(directInvoicesTable).where(eq(directInvoicesTable.id, invoiceId)).limit(1);
  if (!inv) return { status: 404, body: { error: "Invoice not found" } };
  if (!EMAILABLE.includes(inv.status)) return { status: 409, body: { error: `Only an issued invoice can be emailed (this one is ${inv.status}).` } };
  if (!inv.pdfStorageKey) return { status: 409, body: { error: "The invoice has no PDF yet." } };
  const done = await pool.query("SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = $2 LIMIT 1", [inv.id, ADMIN_EMAIL_ACTION]);
  if ((done.rowCount ?? 0) > 0) return { status: 409, body: { code: "already_emailed", error: "This invoice was already emailed to the provider." } };

  let replaces: string | null = null;
  const wanted = opts.replacesInvoiceNumber?.trim();
  if (wanted) {
    const [old] = await db.select({ status: directInvoicesTable.status }).from(directInvoicesTable).where(and(
      eq(directInvoicesTable.providerId, inv.providerId), eq(directInvoicesTable.clientOrgId, inv.clientOrgId),
      eq(directInvoicesTable.invoiceNumber, wanted),
    )).limit(1);
    if (!old || old.status !== "cancelled") {
      return { status: 400, body: { error: `${wanted} is not a cancelled invoice of this provider for this organization.` } };
    }
    replaces = wanted;
  }

  const [org] = await db.select().from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, inv.clientOrgId)).limit(1);
  const p = await providerContact(inv.providerId);
  if (!p.email) return { status: 409, body: { error: "The provider has no email address." } };
  const number = inv.invoiceNumber ?? inv.id;
  let attachments: EmailAttachment[];
  try {
    attachments = [{ filename: `Invoice-${number}.pdf`, content: (await loadPdf(inv.pdfStorageKey)).toString("base64") }];
    if (inv.proofOfWorkPdfStorageKey) {
      attachments.push({ filename: `Work-report-${number}.pdf`, content: (await loadPdf(inv.proofOfWorkPdfStorageKey)).toString("base64") });
    }
  } catch (err) {
    logger.warn({ err, invoiceId: inv.id }, "admin invoice email: PDF could not be read");
    return { status: 502, body: { error: "The invoice PDF could not be read from storage." } };
  }
  const [{ jobs }] = (await pool.query("SELECT count(*)::int AS jobs FROM direct_invoice_jobs WHERE invoice_id = $1", [inv.id])).rows as { jobs: number }[];
  const orgName = org?.name ?? "the organization";
  const mail = providerEmail(p.lang, {
    providerName: p.name, orgName, financeEmail: org?.financeEmail || null, number,
    period: inv.billingPeriod ?? "", jobs, total: fmt(inv.currency, inv.totalAmount),
    invoicesUrl: `${await publicUrl()}/provider/direct/invoices`, replaces,
  });

  const r = await sender({ to: p.email, subject: mail.subject, html: mail.html, attachments, idempotencyKey: adminEmailKey(inv.id, "provider") });
  if (r.status === "failed") return { status: 502, body: { error: `The email to the provider failed${r.errorMessage ? ` (${r.errorMessage})` : ""}.` } };
  await logAudit({
    actor: opts.actor, actorRole: "admin", action: ADMIN_EMAIL_ACTION, entityType: "direct_invoice", entityId: inv.id,
    description: `Invoice ${number} emailed to the provider${replaces ? ` (replaces ${replaces}, cancelled)` : ""}`,
  });
  await invoiceEvents(inv, "invoice.issued");
  await invoiceEvents(inv, "invoice.emailed", { to: "provider" });

  let adminCopy = false;
  const adminTo = adminNotificationEmail();
  if (adminTo) {
    const note = `<p style="background:#f4f4f4;padding:8px 12px;border-radius:6px"><strong>Copy for Hasi.</strong> Sent to ${esc(p.name)} (${esc(p.email)}) for ${esc(orgName)}; the provider sends it on. Nothing to do.</p>`;
    const html = mail.html.replace('<div class="body">', `<div class="body">${note}`);
    const c = await sender({ to: adminTo, subject: `Copy: ${mail.subject}`, html, attachments, idempotencyKey: adminEmailKey(inv.id, "admin") });
    adminCopy = c.status !== "failed";
  }
  logger.info({ invoiceId: inv.id, invoiceNumber: number, adminCopy }, "admin invoice email sent");
  return { status: 200, body: { ok: true, invoiceNumber: number, jobs, adminCopy, replaces } };
}

// ─── The run's summary for Hasi admins ───────────────────────────────────────

const OPEN_RUN = ["pending", "working", "issued", "emailing"];

/** Once every provider of the month is settled: one notice-only bell summing up the run. */
async function summarize(org: Org, period: string): Promise<void> {
  const rows = await db.select().from(directInvoiceRunsTable)
    .where(and(eq(directInvoiceRunsTable.clientOrgId, org.id), eq(directInvoiceRunsTable.period, period)));
  if (rows.length === 0 || rows.some((r) => OPEN_RUN.includes(r.status)) || rows.every((r) => r.status === "nothing")) return;
  const invIds = rows.map((r) => r.invoiceId).filter((x): x is string => Boolean(x));
  const invoices = invIds.length ? await db.select().from(directInvoicesTable).where(inArray(directInvoicesTable.id, invIds)) : [];
  const issuedLines: string[] = [], problems: string[] = [];
  for (const r of rows) {
    if (r.status === "nothing") continue;
    const p = await providerContact(r.providerId);
    const inv = invoices.find((i) => i.id === r.invoiceId && DIRECT_INVOICE_ORG_VISIBLE_STATUSES.includes(i.status));
    if (inv) {
      const note = r.emailedAt ? "emailed to the provider" : `NOT emailed to the provider (${r.lastError ?? "email failed"})`;
      issuedLines.push(`${inv.invoiceNumber} · ${p.name} · ${fmt(inv.currency, inv.totalAmount)} · ${note}`);
    } else {
      problems.push(`${p.name}: not issued (${r.lastError ?? "stopped"})`);
    }
  }
  const copy = adminNotificationEmail() ? "" : " No copies were emailed to Hasi: ADMIN_EMAIL is not set.";
  const body = [
    issuedLines.length
      ? `Hasi issued ${issuedLines.length} invoice${issuedLines.length === 1 ? "" : "s"} for ${org.name} (${period}); each provider sends theirs on: ${issuedLines.join("; ")}.`
      : `Hasi issued no invoices for ${org.name} (${period}).`,
    problems.length ? `Not issued (the work goes into next month's run): ${problems.join("; ")}.` : "",
    `Nothing to do here.${copy}`,
  ].filter(Boolean).join(" ");
  await notifyAdmin({
    eventKey: `hands-off-invoices:${org.id}:${period}`,
    title: `Lucha invoices ${period}`,
    body, linkPath: "/admin/direct/invoices", type: "invoice",
  });
}

// ─── The tick (5-minute background loop) ─────────────────────────────────────

async function runOrg(org: Org, w: InvoiceRunWindow, now: Date, s: InvoiceRunSettings, c: Counters): Promise<void> {
  // Catch-up days: the period's providers are chosen only when the 24th's run did not happen (no run rows
  // yet); a run that did happen only carries on with its open rows (retries), adding no provider.
  const ranAlready = w.catchUp && (await pool.query(
    "SELECT 1 FROM direct_invoice_runs WHERE client_org_id = $1 AND period = $2 LIMIT 1", [org.id, w.period])).rowCount;
  const providers = ranAlready ? new Set<string>() : new Set((await candidates(org.id, w.cutoff)).map((x) => x.providerId));
  for (const providerId of providers) {
    await pool.query(
      `INSERT INTO direct_invoice_runs (id, client_org_id, provider_id, period, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5)
       ON CONFLICT (client_org_id, provider_id, period) DO NOTHING`,
      [generateId(), org.id, providerId, w.period, now],
    );
  }
  await sweepAbandoned(org, w, now, s);
  const rows = await db.select().from(directInvoiceRunsTable).where(and(
    eq(directInvoiceRunsTable.clientOrgId, org.id), eq(directInvoiceRunsTable.period, w.period), inArray(directInvoiceRunsTable.status, OPEN_RUN)));
  for (const row of rows) {
    if (row.status === "pending" || row.status === "working") {
      const mine = await claim(row.id, "issue", now, s);
      if (mine) {
        try {
          await issue(mine, org, w, now, s, c);
        } catch (err) {
          logger.error({ err, runId: mine.id }, "hands-off invoicing: issue failed");
          const again = await loadRun(mine.id);
          if (again?.status === "working") {
            if (again.invoiceId) await dropDraft(again.invoiceId);
            await skipIssue(again, org, now, s, "error", "an unexpected error stopped it", c);
          }
        }
      }
    }
    const fresh = await loadRun(row.id);
    if (fresh && (fresh.status === "issued" || fresh.status === "emailing")) {
      const mine = await claim(row.id, "email", now, s);
      if (mine) {
        try {
          await deliver(mine, org, now, s, c);
        } catch (err) {
          logger.error({ err, runId: mine.id }, "hands-off invoicing: email failed");
          const again = await loadRun(mine.id);
          if (again?.status === "emailing") await failEmail(again, undefined, now, s, "error", "an unexpected error stopped it");
        }
      }
    }
  }
  await summarize(org, w.period);
}

/**
 * On the 24th (Aruba time): issues and emails the month's invoices of every hands-off organization (or
 * only `orgId`); on the 25th–26th it catches up a period that did not run. Any other day it does nothing.
 * Safe to run from several instances at once.
 */
export async function handsOffInvoiceTick(now = new Date(), opts: { orgId?: string } = {}): Promise<Counters> {
  const c: Counters = { issued: 0, emailed: 0, skipped: 0 };
  const s = invoiceRunSettings();
  const w = invoiceRunWindow(now, s);
  if (!w) return c;
  const orgs = await db.select().from(directClientOrganizationsTable).where(and(
    eq(directClientOrganizationsTable.handsOff, true), eq(directClientOrganizationsTable.isActive, true),
    ...(opts.orgId ? [eq(directClientOrganizationsTable.id, opts.orgId)] : [])));
  for (const org of orgs) {
    try { await runOrg(org, w, now, s, c); } catch (err) { logger.error({ err, orgId: org.id }, "hands-off invoice run failed"); }
  }
  return c;
}
