/**
 * Customer ↔ provider relay for marketplace jobs.
 *
 * Hasi keeps two conversations per job: customer ↔ Hasi and provider ↔ Hasi. Once the customer
 * has chosen a provider (the same moment contact details are already shared today), a message
 * the customer or the provider writes is copied into the other side's conversation, so they can
 * talk to each other through Hasi on the website or WhatsApp. Hasi admins still see both sides.
 *
 * Copies carry client_message_id "relay:<original id>" so they are never relayed back.
 * Switch off with HASI_CHAT_RELAY=off.
 */
import {
  db, jobConversationsTable, jobConversationParticipantsTable, jobMessagesTable, jobMessageAttachmentsTable, jobsTable,
} from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { generateId } from "./tokens";
import { logger } from "./logger";
import { fanOutSse, serializeMessage } from "./chatService";
import { notifyAdmin, notifyChatMessage } from "./notify";
import { maskContact } from "./customerPrivacy";

const ACTIVE_JOB = sql`${jobsTable.status} NOT IN ('cancelled')`;

/**
 * HASI_CHAT_RELAY: "whatsapp" (default) relays only messages written on WhatsApp, so the website
 * chat stays private between each side and Hasi as before; "all" relays website messages too;
 * "off" relays nothing. Messages sent to "the Hasi team" (client_message_id wa-hasi:…) never relay.
 */
export function relayMode(): "off" | "whatsapp" | "all" {
  const v = (process.env["HASI_CHAT_RELAY"] ?? "whatsapp").toLowerCase();
  return v === "off" ? "off" : v === "all" ? "all" : "whatsapp";
}
export function relayEnabled(): boolean { return relayMode() !== "off"; }

/** Tell the sender (on WhatsApp) that contact details are not passed on, and let the Hasi team know. */
async function contactHidden(conversationId: string, messageId: string, clientMessageId: string | null): Promise<void> {
  await notifyAdmin({
    eventKey: `chat:contact-hidden:${messageId}`,
    title: "Contact details hidden in a chat",
    body: "Someone wrote a phone number or email address in a job chat. It was hidden from the other side; Hasi can read the original in the conversation.",
    linkPath: `/admin/conversations/${conversationId}`,
  });
  const wa = /^wa:(\d+):/.exec(clientMessageId ?? "");
  if (wa) {
    const { tellContactHidden } = await import("./whatsapp/chatMirror");
    await tellContactHidden(wa[1], conversationId);
  }
}

/**
 * Hasi Direct jobs use ONE chat shared by the provider, the organization (e.g. Lucha) and Hasi,
 * so the relay above (which masks the copy) never runs there. Contact goes through Hasi
 * (Michael, 16 Nov 2026): a phone number, email address or WhatsApp link that the provider or an
 * organization user types is hidden in the stored message itself. The original is kept for Hasi
 * as an admin-only internal note (keepHiddenOriginal). Call before saving the message.
 */
export function directChatBody(
  conv: { conversationType: string | null; directAssignmentId: string | null },
  senderType: string, body: string | null | undefined, messageType?: string | null,
): { body: string | null | undefined; original: string | null } {
  if (!body || messageType === "internal_note") return { body, original: null };
  if (!conv.directAssignmentId || conv.conversationType !== "direct") return { body, original: null };
  if (senderType !== "provider" && senderType !== "org_user") return { body, original: null };
  const m = maskContact(body);
  return m.hidden ? { body: m.text, original: body } : { body, original: null };
}

/** After saving a Direct message whose contact details were hidden: the original for Hasi only, and the usual notices. */
export async function keepHiddenOriginal(
  conversationId: string,
  msg: { id: string; senderType: string; senderUserId: string | null; clientMessageId: string | null },
  original: string,
): Promise<void> {
  try {
    await db.insert(jobMessagesTable).values({
      id: generateId(), conversationId, senderType: msg.senderType, senderUserId: msg.senderUserId, senderGuestAccessId: null,
      clientMessageId: `hidden:${msg.id}`, messageType: "internal_note",
      body: `Contact details were hidden from the others in this chat. Original message: ${original}`,
    }).onConflictDoNothing();
    await contactHidden(conversationId, msg.id, msg.clientMessageId);
  } catch (err) {
    logger.warn({ err, conversationId, messageId: msg.id }, "keeping a hidden original failed");
  }
}

export async function relayAcrossSides(conversationId: string, messageId: string): Promise<void> {
  if (!relayEnabled()) return;
  try {
    const [msg] = await db.select().from(jobMessagesTable).where(eq(jobMessagesTable.id, messageId)).limit(1);
    if (!msg || msg.removedAt) return;
    if (msg.senderType !== "customer" && msg.senderType !== "provider") return;
    if (msg.messageType === "internal_note" || msg.clientMessageId?.startsWith("relay:")) return;
    if (msg.clientMessageId?.startsWith("wa-hasi:")) return; // written to "the Hasi team" only
    if (relayMode() === "whatsapp" && !msg.clientMessageId?.startsWith("wa:")) return;

    const [conv] = await db.select().from(jobConversationsTable).where(eq(jobConversationsTable.id, conversationId)).limit(1);
    if (!conv?.requestId || conv.conversationType !== "marketplace" || conv.conversationStatus !== "active") return;

    // Only after a provider is chosen for this request.
    const [job] = await db.select().from(jobsTable).where(and(eq(jobsTable.requestId, conv.requestId), ACTIVE_JOB)).limit(1);
    if (!job) return;

    const targetSide = conv.conversationSide === "customer" ? "provider" : "customer";
    // From the provider side, only the chosen provider's messages are relayed.
    if (conv.conversationSide === "provider" && conv.providerId && conv.providerId !== job.providerId) return;

    const candidates = await db.select().from(jobConversationsTable).where(and(
      eq(jobConversationsTable.requestId, conv.requestId),
      eq(jobConversationsTable.conversationSide, targetSide),
      eq(jobConversationsTable.conversationStatus, "active"),
    ));
    let target: typeof candidates[number] | undefined = candidates[0];
    if (targetSide === "provider") {
      target = candidates.find((c) => c.providerId === job.providerId) ?? (await (async () => {
        for (const c of candidates) {
          const [p] = await db.select({ id: jobConversationParticipantsTable.id }).from(jobConversationParticipantsTable).where(and(
            eq(jobConversationParticipantsTable.conversationId, c.id),
            eq(jobConversationParticipantsTable.participantType, "provider"),
            eq(jobConversationParticipantsTable.userId, job.providerId),
            sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
          )).limit(1);
          if (p) return c;
        }
        return undefined;
      })());
    }
    if (!target) return;

    // The other side never gets a phone number, email address or WhatsApp link, also not when the
    // sender types one: the copy has them hidden. The original stays on the sender's side, where
    // the Hasi team reads it.
    const safe = maskContact(msg.body);
    const copyId = generateId();
    const inserted = await db.insert(jobMessagesTable).values({
      id: copyId,
      conversationId: target.id,
      senderType: msg.senderType,
      senderUserId: msg.senderUserId,
      senderGuestAccessId: null,
      clientMessageId: `relay:${msg.id}`,
      messageType: msg.messageType,
      body: msg.body === null ? null : safe.text,
    }).onConflictDoNothing().returning({ id: jobMessagesTable.id });
    if (inserted.length === 0) return; // already relayed
    if (safe.hidden) await contactHidden(conv.id, msg.id, msg.clientMessageId).catch(() => {});

    const atts = await db.select().from(jobMessageAttachmentsTable).where(eq(jobMessageAttachmentsTable.messageId, msg.id));
    const copies = atts.map((a) => ({ ...a, id: generateId(), messageId: copyId, createdAt: new Date(), originalFileName: a.originalFileName ? maskContact(a.originalFileName).text : a.originalFileName }));
    if (copies.length) await db.insert(jobMessageAttachmentsTable).values(copies);

    await db.execute(sql`
      UPDATE job_conversation_participants
      SET unread_count = unread_count + 1, unread_since = COALESCE(unread_since, NOW())
      WHERE conversation_id = ${target.id} AND removed_at IS NULL
    `);
    const [saved] = await db.select().from(jobMessagesTable).where(eq(jobMessagesTable.id, copyId)).limit(1);
    if (saved) {
      fanOutSse(target.id, "message", serializeMessage(saved, copies.map((a) => ({
        id: a.id, storageKey: a.storageKey, mediaType: a.mediaType, originalFileName: a.originalFileName, fileSize: a.fileSize,
      }))));
    }
    // Everyone in the target conversation is notified (the sender is not a participant there).
    await notifyChatMessage(target.id, "", copyId);
  } catch (err) {
    logger.warn({ err, conversationId, messageId }, "chat relay failed");
  }
}
