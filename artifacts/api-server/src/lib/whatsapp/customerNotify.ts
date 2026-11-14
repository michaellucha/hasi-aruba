/**
 * Mirror customer notifications to WhatsApp (called from notifyCustomersByRequest()).
 * Only for customers who have written to the WhatsApp number themselves (their own opt-in).
 * New quotes become a list they can choose from; other updates a short message with the
 * status link. Outside the 24-hour window an approved template is used instead.
 */
import { db, customerRequestsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import type { CustomerNotifyOptions } from "../notify";
import { logger } from "../logger";
import { normalizeWaId, whatsappEnabled } from "./config";
import { sendTemplate, sendText, windowOpen, templateLang } from "./cloudApi";
import { claimForHasi } from "./service";
import { getContact, waIdsForRequest, type Contact } from "./bot/contacts";
import { sendQuotes } from "./bot/quotes";
import { sendAppointmentCard, sendCompletionCard } from "./bot/jobs";
import { jobsTable } from "@workspace/db";
import { and, ne } from "drizzle-orm";
import { bodyFor, t, tidy, titleFor } from "./bot/messages";
import { publicUrl } from "./bot/util";

export const CUSTOMER_TEMPLATES = {
  quotesReady: "hasi_quotes_ready", // {{1}} request number; quick reply: See options
  update: "hasi_request_update",    // {{1}} request number, {{2}} short title; quick reply: Show me
};

const QUOTE_EVENT = /:(first_quote|first_inspection|more_options)(:|$)|:grouped_options/;

export async function mirrorCustomerNotification(requestId: string, opts: CustomerNotifyOptions): Promise<void> {
  if (!whatsappEnabled()) return;
  const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, requestId)).limit(1);
  if (!req) return;
  // Only numbers that own the request (created it in WhatsApp, or linked it with the status-page code).
  // Everyone else keeps getting email and push only, as before.
  for (const waId of await waIdsForRequest(requestId)) {
    const contact = await getContact(waId);
    if (contact) await mirrorTo(contact, req, requestId, opts);
  }
}

async function mirrorTo(contact: Contact, req: typeof customerRequestsTable.$inferSelect, requestId: string, opts: CustomerNotifyOptions): Promise<void> {
  try {
    await claimForHasi(contact.waId);
    const open = windowOpen(contact.lastInboundAt);
    // Visit proposed: confirm or ask for another time.
    const appt = /^appointment:proposed:([^:]+):/.exec(opts.eventKey);
    if (appt) {
      if (open) await sendAppointmentCard(contact.waId, contact.language, appt[1]);
      else await sendTemplate(contact.waId, CUSTOMER_TEMPLATES.update, templateLang(contact.language), [req.requestNumber, titleFor(templateLang(contact.language), opts.title)], { quickReplyPayloads: [`ap:card:${appt[1]}`] });
      return;
    }
    // Provider marked the job done: confirm the amount paid, or report a problem.
    if (opts.eventKey.endsWith(":completion_pending")) {
      const [job] = await db.select({ id: jobsTable.id }).from(jobsTable)
        .where(and(eq(jobsTable.requestId, requestId), ne(jobsTable.status, "cancelled"))).limit(1);
      if (job) {
        if (open) await sendCompletionCard(contact.waId, contact.language, job.id);
        else await sendTemplate(contact.waId, CUSTOMER_TEMPLATES.update, templateLang(contact.language), [req.requestNumber, titleFor(templateLang(contact.language), opts.title)], { quickReplyPayloads: [`cd:card:${job.id}`] });
        return;
      }
    }
    const isQuote = opts.type === "quote" || QUOTE_EVENT.test(opts.eventKey);
    if (isQuote) {
      if (open) await sendQuotes(contact, requestId);
      else await sendTemplate(contact.waId, CUSTOMER_TEMPLATES.quotesReady, templateLang(contact.language), [req.requestNumber], { quickReplyPayloads: [`cq:list:${requestId}`] });
      return;
    }
    const link = `${await publicUrl()}/status/${req.statusToken}`;
    if (open) await sendText(contact.waId, tidy(t(contact.language, "update.generic", { requestNumber: req.requestNumber, title: titleFor(contact.language, opts.title), body: bodyFor(contact.language, opts.body), link })));
    else await sendTemplate(contact.waId, CUSTOMER_TEMPLATES.update, templateLang(contact.language), [req.requestNumber, titleFor(templateLang(contact.language), opts.title)], { quickReplyPayloads: ["menu:mine"] });
  } catch (err) {
    logger.warn({ err: String(err), eventKey: opts.eventKey }, "WhatsApp: customer mirror failed");
  }
}
