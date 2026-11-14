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
import { sendTemplate, sendText, windowOpen } from "./cloudApi";
import { claimForHasi } from "./service";
import { getContact } from "./bot/contacts";
import { sendQuotes } from "./bot/quotes";
import { t } from "./bot/messages";
import { publicUrl } from "./bot/util";

export const CUSTOMER_TEMPLATES = {
  quotesReady: "hasi_quotes_ready", // {{1}} request number; quick reply: See options
  update: "hasi_request_update",    // {{1}} request number, {{2}} short title; quick reply: Show me
};

const QUOTE_EVENT = /:(first_quote|first_inspection|more_options)(:|$)|:grouped_options/;

export async function mirrorCustomerNotification(requestId: string, opts: CustomerNotifyOptions): Promise<void> {
  if (!whatsappEnabled()) return;
  const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, requestId)).limit(1);
  if (!req?.whatsapp) return;
  const contact = await getContact(normalizeWaId(req.whatsapp));
  if (!contact) return; // never wrote to us on WhatsApp: email and push only, as before

  try {
    await claimForHasi(contact.waId);
    const open = windowOpen(contact.lastInboundAt);
    const isQuote = opts.type === "quote" || QUOTE_EVENT.test(opts.eventKey);
    if (isQuote) {
      if (open) await sendQuotes(contact, requestId);
      else await sendTemplate(contact.waId, CUSTOMER_TEMPLATES.quotesReady, contact.language, [req.requestNumber], { quickReplyPayloads: [`cq:list:${requestId}`] });
      return;
    }
    const link = `${await publicUrl()}/status/${req.statusToken}`;
    if (open) await sendText(contact.waId, t(contact.language, "update.generic", { requestNumber: req.requestNumber, title: opts.title, body: opts.body, link }));
    else await sendTemplate(contact.waId, CUSTOMER_TEMPLATES.update, contact.language, [req.requestNumber, opts.title], { quickReplyPayloads: ["menu:mine"] });
  } catch (err) {
    logger.warn({ err: String(err), eventKey: opts.eventKey }, "WhatsApp: customer mirror failed");
  }
}
