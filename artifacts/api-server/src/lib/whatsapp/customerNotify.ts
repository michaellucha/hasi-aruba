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
import { sendTemplate, sendText, windowOpen, templateLang, templateViaNotice, templateNameFor, NOTICE_TEMPLATE } from "./cloudApi";
import { claimForHasi } from "./service";
import { getContact, waIdsForRequest, type Contact } from "./bot/contacts";
import { sendQuotes } from "./bot/quotes";
import { sendAppointmentCard, sendCompletionCard } from "./bot/jobs";
import { jobsTable } from "@workspace/db";
import { and, ne } from "drizzle-orm";
import { asLang, bodyFor, t, tidy, titleFor } from "./bot/messages";
import { langParam, publicUrl } from "./bot/util";

export const CUSTOMER_TEMPLATES = {
  quotesReady: "hasi_quotes_ready", // {{1}} request number; quick reply: See options
  update: "hasi_request_update",    // {{1}} request number, {{2}} short title; quick reply: Show me
};

/**
 * A request template outside the 24-hour window. Where Meta only takes that template's version
 * as Marketing (templateViaNotice), the same news goes out as hasi_notice in the same language:
 * "<title> (<request number>)", with the same quick-reply payload.
 */
export function sendRequestTemplate(
  waId: string,
  kind: "quotesReady" | "update",
  language: string,
  requestNumber: string,
  title: string,
  quickReplyPayloads: string[],
) {
  const tl = templateLang(asLang(language));
  const name = CUSTOMER_TEMPLATES[kind];
  if (templateViaNotice(name, tl)) {
    const what = titleFor(tl, kind === "quotesReady" ? "New quote available" : title);
    return sendTemplate(waId, NOTICE_TEMPLATE, tl, [`${what} (${requestNumber})`], { quickReplyPayloads });
  }
  const params = kind === "quotesReady" ? [requestNumber] : [requestNumber, titleFor(tl, title)];
  return sendTemplate(waId, templateNameFor(name, tl), tl, params, { quickReplyPayloads });
}

/**
 * For WhatsApp customers without an email: a message with its own link (anti-bypass question,
 * review, completion reminder) that website customers get by email. Inside 24 hours a text with
 * the link; outside, the update template whose "Show me" button (go:<path>) sends the link.
 * Returns true when it went to at least one of the request's WhatsApp numbers.
 */
export async function sendCustomerLink(
  requestId: string,
  o: { key: "cust.link_antibypass" | "cust.link_review" | "cust.link_confirm_reminder"; title: string; path: string; vars?: Record<string, string> },
): Promise<boolean> {
  if (!whatsappEnabled()) return false;
  const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, requestId)).limit(1);
  if (!req) return false;
  let sent = 0;
  for (const waId of await waIdsForRequest(requestId)) {
    const contact = await getContact(waId);
    if (!contact) continue;
    try {
      await claimForHasi(contact.waId);
      const r = windowOpen(contact.lastInboundAt)
        ? await sendText(contact.waId, t(contact.language, o.key, { requestNumber: req.requestNumber, link: `${await publicUrl()}${o.path}`, ...(o.vars ?? {}) }))
        : await sendRequestTemplate(contact.waId, "update", contact.language, req.requestNumber, o.title, [`go:${o.path}`]);
      // Only a message Meta accepted counts; otherwise the caller does not mark it sent and retries later.
      if (r.ok) sent++;
      else logger.warn({ error: r.error, key: o.key }, "WhatsApp: customer link not accepted by Meta");
    } catch (err) {
      logger.warn({ err: String(err), key: o.key }, "WhatsApp: customer link failed");
    }
  }
  return sent > 0;
}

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
      else await sendRequestTemplate(contact.waId, "update", contact.language, req.requestNumber, opts.title, [`ap:card:${appt[1]}`]);
      return;
    }
    // Provider marked the job done: confirm the amount paid, or report a problem.
    if (opts.eventKey.endsWith(":completion_pending")) {
      const [job] = await db.select({ id: jobsTable.id }).from(jobsTable)
        .where(and(eq(jobsTable.requestId, requestId), ne(jobsTable.status, "cancelled"))).limit(1);
      if (job) {
        if (open) await sendCompletionCard(contact.waId, contact.language, job.id);
        else await sendRequestTemplate(contact.waId, "update", contact.language, req.requestNumber, opts.title, [`cd:card:${job.id}`]);
        return;
      }
    }
    const isQuote = opts.type === "quote" || QUOTE_EVENT.test(opts.eventKey);
    if (isQuote) {
      if (open) await sendQuotes(contact, requestId);
      else await sendRequestTemplate(contact.waId, "quotesReady", contact.language, req.requestNumber, opts.title, [`cq:list:${requestId}`]);
      return;
    }
    const link = `${await publicUrl()}/status/${req.statusToken}${langParam(contact.language)}`;
    if (open) await sendText(contact.waId, tidy(t(contact.language, "update.generic", { requestNumber: req.requestNumber, title: titleFor(contact.language, opts.title), body: bodyFor(contact.language, opts.body), link })));
    else await sendRequestTemplate(contact.waId, "update", contact.language, req.requestNumber, opts.title, ["menu:mine"]);
  } catch (err) {
    logger.warn({ err: String(err), eventKey: opts.eventKey }, "WhatsApp: customer mirror failed");
  }
}
