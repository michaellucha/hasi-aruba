/**
 * Monthly Hasi fee statements on WhatsApp (providers who opted in).
 * Called after an admin releases a statement (POST /api/admin/statements/:id/issue), next to the
 * existing email. Sends the statement PDF and the payment link; "I've paid" alerts Hasi admins.
 * Nothing about the statement itself changes here: admins still verify and mark it paid.
 */
import { db, pool, monthlyStatementsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "../logger";
import { notifyAdmin } from "../notify";
import { ObjectStorageService } from "../objectStorage";
import { whatsappEnabled } from "./config";
import { sendButtons, sendDocument, sendTemplate, sendText, uploadMedia, windowOpen, templateLang } from "./cloudApi";
import { claimForHasi } from "./service";
import { asLang, t, type Lang } from "./bot/messages";
import { money } from "./bot/util";
import type { Contact } from "./bot/contacts";

export const STATEMENT_TEMPLATE = "hasi_statement_ready"; // {{1}} statement number, {{2}} total AWG; quick reply: Show statement

type Stmt = typeof monthlyStatementsTable.$inferSelect;

async function sendCard(waId: string, lang: Lang, s: Stmt): Promise<void> {
  const key = s.pdfStorageKey ?? s.pdfUrl;
  if (key) {
    try {
      const file = await new ObjectStorageService().getObjectEntityFile(key);
      const [bytes] = await file.download();
      const filename = `Hasi-${s.statementNumber}.pdf`;
      const mediaId = await uploadMedia(Buffer.from(bytes), "application/pdf", filename);
      if (mediaId) await sendDocument(waId, { mediaId, filename, caption: `Hasi Aruba · ${s.statementNumber}` });
    } catch (err) {
      logger.warn({ err: String(err), statement: s.statementNumber }, "WhatsApp: statement PDF not attached");
    }
  }
  if (["paid", "cancelled"].includes(s.status)) {
    await sendText(waId, t(lang, "st.already_paid", { number: s.statementNumber }));
    return;
  }
  await sendButtons(waId, t(lang, "st.ready", {
    number: s.statementNumber, period: `${s.periodStart} – ${s.periodEnd}`, total: money(Number(s.totalDueAwg)), payUrl: s.paymentUrl ?? "",
  }), [{ id: `st:paid:${s.id}`, title: t(lang, "st.btn_paid") }]);
}

export async function sendStatementOnWhatsapp(statementId: string): Promise<void> {
  if (!whatsappEnabled()) return;
  try {
    const [s] = await db.select().from(monthlyStatementsTable).where(eq(monthlyStatementsTable.id, statementId)).limit(1);
    if (!s) return;
    const r = await pool.query(
      "SELECT wa_id, language, last_inbound_at FROM wa_contacts WHERE provider_id = $1 AND provider_alerts_opt_in IS NOT NULL AND EXISTS (SELECT 1 FROM provider_profiles p WHERE p.id = wa_contacts.provider_id AND regexp_replace(coalesce(p.whatsapp, ''), '\\D', '', 'g') IN (wa_contacts.wa_id, substr(wa_contacts.wa_id, 4)))",
      [s.providerId],
    );
    for (const row of r.rows as Array<{ wa_id: string; language: string; last_inbound_at: string | null }>) {
      const lang: Lang = asLang(row.language);
      await claimForHasi(row.wa_id);
      if (windowOpen(row.last_inbound_at)) await sendCard(row.wa_id, lang, s);
      else await sendTemplate(row.wa_id, STATEMENT_TEMPLATE, templateLang(lang), [s.statementNumber, money(Number(s.totalDueAwg))], { quickReplyPayloads: [`st:show:${s.id}`] });
    }
  } catch (err) {
    logger.warn({ err: String(err), statementId }, "WhatsApp: statement not sent");
  }
}

/** st:show:<id> (template tap) and st:paid:<id>. Only the statement's own provider. */
export async function handleStatementTap(c: Contact, rid: string): Promise<boolean> {
  const m = /^st:(show|paid):([A-Za-z0-9_-]+)$/.exec(rid);
  if (!m) return false;
  const [s] = await db.select().from(monthlyStatementsTable).where(eq(monthlyStatementsTable.id, m[2])).limit(1);
  if (!s || !c.providerId || s.providerId !== c.providerId) { await sendText(c.waId, t(c.language, "job.not_yours")); return true; }
  if (m[1] === "show") { await sendCard(c.waId, c.language, s); return true; }
  if (["paid", "cancelled"].includes(s.status)) { await sendText(c.waId, t(c.language, "st.already_paid", { number: s.statementNumber })); return true; }
  await notifyAdmin({
    eventKey: `whatsapp:statement_paid:${s.id}`,
    title: `Provider says ${s.statementNumber} is paid`,
    body: `A provider tapped "I've paid" on WhatsApp for statement ${s.statementNumber} (AWG ${money(Number(s.totalDueAwg))}). Please verify and mark it paid.`,
    linkPath: "/admin/statements",
  });
  await sendText(c.waId, t(c.language, "st.paid_thanks"));
  return true;
}
