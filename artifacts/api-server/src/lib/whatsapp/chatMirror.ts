/**
 * Job chat → WhatsApp. Called from notifyChatMessage() for every new chat message.
 * Customers and providers who have written to the WhatsApp number get the message there
 * (text, plus photos/voice notes as media). Internal notes and Hasi's automatic system
 * messages are not sent (customers and providers already get those as notifications).
 * Outside the 24-hour window one template ("new message about your job") is sent instead,
 * at most once until the person replies.
 */
import {
  db, pool, jobConversationsTable, jobConversationParticipantsTable, jobMessagesTable, jobMessageAttachmentsTable,
  customerRequestsTable, directAssignmentsTable, providerProfilesTable,
} from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { logger } from "../logger";
import { ObjectStorageService } from "../objectStorage";
import { normalizeWaId, whatsappEnabled } from "./config";
import { sendImage, sendTemplate, sendText, uploadMedia, windowOpen, templateLang } from "./cloudApi";
import { providerLinkSql } from "./providerLink";
import { claimForHasi } from "./service";
import { chatSenderLabel } from "../chatService";
import { asLang, dbName, t, type Lang } from "./bot/messages";
import { waIdsForRequest } from "./bot/contacts";

export const CHAT_TEMPLATE = "hasi_new_message"; // {{1}} job reference; quick reply: Read it

type Target = { waId: string; language: Lang; lastInboundAt: Date | null; lastOutboundAt: Date | null; side: "customer" | "provider"; formNumber?: boolean };

async function targetsFor(participant: { participantType: string; userId: string | null }): Promise<Target[]> {
  if (!participant.userId) return [];
  if (participant.participantType === "customer") {
    const [req] = await db.select({ whatsapp: customerRequestsTable.whatsapp }).from(customerRequestsTable)
      .where(eq(customerRequestsTable.id, participant.userId)).limit(1);
    if (!req?.whatsapp) return [];
    const owners = await waIdsForRequest(participant.userId);
    if (!owners.length) return formNumberTarget(participant.userId, req.whatsapp);
    const r = await pool.query("SELECT wa_id, language, last_inbound_at, last_outbound_at FROM wa_contacts WHERE wa_id = ANY($1)", [owners]);
    return r.rows.map((x: Record<string, string | null>) => toTarget(x, "customer"));
  }
  if (participant.participantType === "provider") {
    const r = await pool.query(`SELECT wa_id, language, last_inbound_at, last_outbound_at FROM wa_contacts WHERE provider_id = $1 AND ${providerLinkSql()}`, [participant.userId]);
    return r.rows.map((x: Record<string, string | null>) => toTarget(x, "provider"));
  }
  return [];
}

/**
 * A website customer who has not written to the WhatsApp number yet (Michael, 19 Nov 2026: "it should let me
 * WhatsApp her"). The request form asks for a WhatsApp number and says "We'll send you a WhatsApp message", so a
 * message about their request goes to that number, as an email goes to the address on the form. The number is not
 * verified, so it only ever gets the "new message about HA-…" template; the text itself goes out once they tap
 * "Read it", which links the request to their WhatsApp (lib/whatsapp/bot/chat.ts).
 */
async function formNumberTarget(requestId: string, whatsapp: string): Promise<Target[]> {
  const waId = normalizeWaId(whatsapp);
  if (waId.length < 7) return [];
  const [req] = await db.select({ language: customerRequestsTable.preferredLanguage }).from(customerRequestsTable)
    .where(eq(customerRequestsTable.id, requestId)).limit(1);
  await pool.query("INSERT INTO wa_contacts (wa_id, language) VALUES ($1, $2) ON CONFLICT (wa_id) DO NOTHING", [waId, asLang(req?.language)]);
  const r = await pool.query("SELECT wa_id, language, last_inbound_at, last_outbound_at FROM wa_contacts WHERE wa_id = $1", [waId]);
  if (!r.rows[0]) return [];
  // Template only, even when this number happens to be talking to Hasi about something else.
  return [{ ...toTarget(r.rows[0], "customer"), lastInboundAt: null, formNumber: true }];
}

function toTarget(x: Record<string, string | null>, side: "customer" | "provider"): Target {
  return {
    waId: x["wa_id"]!, language: asLang(x["language"]), side,
    lastInboundAt: x["last_inbound_at"] ? new Date(x["last_inbound_at"]) : null,
    lastOutboundAt: x["last_outbound_at"] ? new Date(x["last_outbound_at"]) : null,
  };
}

async function jobRef(conv: typeof jobConversationsTable.$inferSelect): Promise<string> {
  if (conv.requestId) {
    const [r] = await db.select({ n: customerRequestsTable.requestNumber }).from(customerRequestsTable).where(eq(customerRequestsTable.id, conv.requestId)).limit(1);
    if (r) return r.n;
  }
  if (conv.directAssignmentId) {
    const [a] = await db.select({ n: directAssignmentsTable.assignmentNumber }).from(directAssignmentsTable).where(eq(directAssignmentsTable.id, conv.directAssignmentId)).limit(1);
    if (a) return a.n;
  }
  return "Hasi";
}

/** "AC repair, Noord (HA-1042)" for relayed messages; the plain reference when details are missing. */
async function relayRef(conv: typeof jobConversationsTable.$inferSelect, lang: Lang, ref: string): Promise<string> {
  if (!conv.requestId) return ref;
  const r = await pool.query(
    `SELECT c.name, c.name_es, a.name AS area, a.name_es AS area_es FROM customer_requests cr
     LEFT JOIN service_categories c ON c.id = cr.category_id LEFT JOIN aruba_areas a ON a.id = cr.area_id WHERE cr.id = $1`, [conv.requestId]);
  const x = r.rows[0] as { name?: string; name_es?: string; area?: string; area_es?: string } | undefined;
  const cat = x?.name ? dbName(lang, x.name, x.name_es) : undefined;
  const area = x?.area ? dbName(lang, x.area, x.area_es) : undefined;
  return cat && area ? `${cat}, ${area} (${ref})` : ref;
}

async function senderLabel(lang: Lang, msg: typeof jobMessagesTable.$inferSelect): Promise<string> {
  // Sent by an organization through its API (Lucha staff or Lucha's AI): "Colin · Lucha" / "Lucha".
  const org = chatSenderLabel(msg);
  if (org) return org;
  if (msg.senderType === "provider" && msg.senderUserId) {
    const [p] = await db.select({ name: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, msg.senderUserId)).limit(1);
    return p?.name ? `${p.name} (${t(lang, "word.provider")})` : t(lang, "chat.sender_provider");
  }
  if (msg.senderType === "customer") return t(lang, "chat.sender_customer");
  return t(lang, "chat.sender_hasi");
}

/** A template was already sent and the person has not replied since: don't send another. */
async function templatePending(waId: string, conversationId: string): Promise<boolean> {
  const r = await pool.query(
    `SELECT 1 FROM wa_messages m JOIN wa_contacts c ON c.wa_id = m.wa_id
     WHERE m.wa_id = $1 AND m.direction = 'out' AND m.msg_type = 'template' AND m.conversation_id = $2
       AND m.status <> 'failed' AND (c.last_inbound_at IS NULL OR m.created_at > c.last_inbound_at) LIMIT 1`,
    [waId, conversationId],
  );
  return (r.rowCount ?? 0) > 0;
}

let storage: ObjectStorageService | null = null;

/** One send at a time per person, so two quick messages can't both decide to send a template. */
const queues = new Map<string, Promise<void>>();
function inTurn(waId: string, fn: () => Promise<void>): Promise<void> {
  const prev = queues.get(waId) ?? Promise.resolve();
  const next = prev.then(fn, fn).finally(() => { if (queues.get(waId) === next) queues.delete(waId); });
  queues.set(waId, next);
  return next;
}

async function sendAttachment(target: Target, att: typeof jobMessageAttachmentsTable.$inferSelect, extra: { conversationId: string; jobMessageId: string }) {
  try {
    storage ??= new ObjectStorageService();
    const file = await storage.getObjectEntityFile(att.storageKey);
    const [bytes] = await file.download();
    if (att.mediaType.startsWith("image/")) {
      const mediaId = await uploadMedia(Buffer.from(bytes), att.mediaType, att.safeFileName ?? "photo.jpg");
      if (mediaId) { await sendImage(target.waId, { mediaId }, extra); return; }
    }
    // Video, voice notes and anything that could not be uploaded: tell them where to find it.
    await sendText(target.waId, t(target.language, "chat.attachment"), extra);
  } catch (err) {
    logger.warn({ err: String(err) }, "WhatsApp chat mirror: attachment not sent");
    await sendText(target.waId, t(target.language, "chat.attachment"), extra);
  }
}

/** The sender wrote a phone number or email: say once per 10 minutes that these are not passed on. */
export async function tellContactHidden(waId: string, conversationId: string): Promise<void> {
  if (!whatsappEnabled()) return;
  const r = await pool.query("SELECT language, state FROM wa_contacts WHERE wa_id = $1", [waId]);
  const row = r.rows[0] as { language: string; state: { data?: Record<string, unknown> } | null } | undefined;
  if (!row) return;
  const last = Number(row.state?.data?.["hiddenNoteAt"] ?? 0);
  if (Date.now() - last < 10 * 60_000) return;
  await pool.query(
    `UPDATE wa_contacts SET state = jsonb_set(coalesce(state, '{}'::jsonb), '{data}',
       (CASE jsonb_typeof(state->'data') WHEN 'object' THEN state->'data' ELSE '{}'::jsonb END) || jsonb_build_object('hiddenNoteAt', $2::bigint))
     WHERE wa_id = $1`, [waId, Date.now()]);
  await sendText(waId, t(asLang(row.language), "chat.masked"), { conversationId });
}

export async function mirrorJobMessage(conversationId: string, senderParticipantId: string, messageId: string): Promise<void> {
  if (!whatsappEnabled()) return;
  try {
    const [msg] = await db.select().from(jobMessagesTable).where(eq(jobMessagesTable.id, messageId)).limit(1);
    // Property access cards stay in the portal: their codes are fetched there, per view, while the grant lasts.
    if (!msg || msg.removedAt || msg.messageType === "internal_note" || msg.messageType === "property_access" || msg.senderType === "system") return;
    const [conv] = await db.select().from(jobConversationsTable).where(eq(jobConversationsTable.id, conversationId)).limit(1);
    if (!conv) return;
    const participants = await db.select().from(jobConversationParticipantsTable).where(and(
      eq(jobConversationParticipantsTable.conversationId, conversationId),
      sql`${jobConversationParticipantsTable.id} <> ${senderParticipantId}`,
      sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
      // Only the party whose side this conversation is: provider-side conversations also list the
      // customer, but customers read and write on the customer side (the relay crosses over).
      eq(jobConversationParticipantsTable.participantType, conv.conversationSide === "customer" ? "customer" : "provider"),
    ));
    if (participants.length === 0) return;
    const atts = await db.select().from(jobMessageAttachmentsTable).where(eq(jobMessageAttachmentsTable.messageId, msg.id));
    const ref = await jobRef(conv);
    const extra = { conversationId, jobMessageId: msg.id };

    for (const p of participants) {
      for (const target of await targetsFor(p)) {
        // Never echo a person's own WhatsApp message back to them.
        if (msg.clientMessageId === `wa:${target.waId}` || msg.clientMessageId?.startsWith(`wa:${target.waId}:`)) continue;
        await inTurn(target.waId, () => deliver(target));
      }
    }

    async function deliver(target: Target): Promise<void> {
        await claimForHasi(target.waId);
        await pool.query("UPDATE wa_contacts SET active_conversation_id = $2, updated_at = now() WHERE wa_id = $1", [target.waId, conversationId]);
        if (!windowOpen(target.lastInboundAt)) {
          if (!(await templatePending(target.waId, conversationId))) {
            await sendTemplate(target.waId, CHAT_TEMPLATE, templateLang(target.language, CHAT_TEMPLATE), [ref], { quickReplyPayloads: [`chat:open:${conversationId}`], extra: { conversationId } });
          }
          return;
        }
        const sender = await senderLabel(target.language, msg);
        const first = !target.lastOutboundAt;
        const body = msg.body?.trim();
        if (body) {
          await sendText(target.waId, t(target.language, "chat.relay", { ref: await relayRef(conv, target.language, ref), sender, body })
            + (first ? `\n\n${t(target.language, "chat.reply_hint")}` : ""), extra);
        }
        for (const a of atts) await sendAttachment(target, a, extra);
    }
  } catch (err) {
    logger.warn({ err: String(err), conversationId, messageId }, "WhatsApp chat mirror failed");
  }
}

/** After a "Read it" tap on the template: send the messages they missed in that conversation. */
export async function sendMissedMessages(waId: string, conversationId: string, since: Date | null): Promise<number> {
  const rows = await db.select().from(jobMessagesTable).where(and(
    eq(jobMessagesTable.conversationId, conversationId),
    sql`${jobMessagesTable.removedAt} IS NULL`,
    sql`${jobMessagesTable.messageType} NOT IN ('internal_note', 'property_access')`,
    sql`${jobMessagesTable.senderType} <> 'system'`,
    since ?sql`${jobMessagesTable.createdAt} > ${since}` : sql`TRUE`,
  )).orderBy(jobMessagesTable.createdAt).limit(10);
  const r = await pool.query("SELECT language FROM wa_contacts WHERE wa_id = $1", [waId]);
  const lang: Lang = asLang(r.rows[0]?.language);
  const [conv] = await db.select().from(jobConversationsTable).where(eq(jobConversationsTable.id, conversationId)).limit(1);
  if (!conv) return 0;
  const ref = await jobRef(conv);
  let n = 0;
  for (const msg of rows) {
    if (msg.clientMessageId?.startsWith(`wa:${waId}`)) continue;
    const sender = await senderLabel(lang, msg);
    if (msg.body?.trim()) { await sendText(waId, t(lang, "chat.relay", { ref: await relayRef(conv, lang, ref), sender, body: msg.body.trim() }), { conversationId, jobMessageId: msg.id }); n++; }
  }
  return n;
}
