/**
 * WhatsApp → job chat. A customer's or provider's free text, photo or voice note goes into the
 * right job conversation through POST /api/jobs/:conversationId/messages, exactly as if they had
 * typed it on the website (customers authenticate with their request's status link, providers
 * with a short provider session). Which conversation: the message they replied to, else the one
 * they last heard from, else their only open one, else they pick from a list.
 */
import {
  db, pool, jobConversationsTable, jobConversationParticipantsTable, customerRequestsTable, providerProfilesTable,
  providerAccountsTable, directAssignmentsTable,
} from "@workspace/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { logger } from "../../logger";
import { downloadMedia, sendList, sendText } from "../cloudApi";
import { normalizeWaId } from "../config";
import type { WaInboundMessage } from "../frontDoor";
import { callApi, providerBearer } from "../internalApi";
import { sendMissedMessages } from "../chatMirror";
import { saveState, type Contact } from "./contacts";
import { t } from "./messages";
import { publicUrl } from "./util";

type Conv = typeof jobConversationsTable.$inferSelect;
type Auth = { bearer?: string; guestToken?: string; side: "customer" | "provider"; link: string };

/** Open conversations this person may write in, newest first. */
async function openConversations(c: Contact): Promise<Conv[]> {
  const out: Conv[] = [];
  const local = c.waId.startsWith("297") ? c.waId.slice(3) : c.waId;
  const reqs = await pool.query(
    `SELECT id FROM customer_requests WHERE regexp_replace(whatsapp, '\\D', '', 'g') IN ($1, $2) AND status NOT IN ('cancelled')`,
    [c.waId, local],
  );
  const reqIds = reqs.rows.map((r: { id: string }) => r.id);
  if (reqIds.length) {
    out.push(...await db.select().from(jobConversationsTable).where(and(
      inArray(jobConversationsTable.requestId, reqIds),
      eq(jobConversationsTable.conversationSide, "customer"),
      eq(jobConversationsTable.conversationStatus, "active"),
    )));
  }
  if (c.providerId) {
    const parts = await db.select({ conversationId: jobConversationParticipantsTable.conversationId }).from(jobConversationParticipantsTable).where(and(
      eq(jobConversationParticipantsTable.participantType, "provider"),
      eq(jobConversationParticipantsTable.userId, c.providerId),
      sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
    ));
    const ids = parts.map((p) => p.conversationId);
    if (ids.length) {
      out.push(...await db.select().from(jobConversationsTable).where(and(
        inArray(jobConversationsTable.id, ids),
        eq(jobConversationsTable.conversationSide, "provider"),
        eq(jobConversationsTable.conversationStatus, "active"),
      )));
    }
  }
  return out.sort((a, b) => +b.createdAt - +a.createdAt);
}

async function authFor(c: Contact, conv: Conv): Promise<Auth | null> {
  const base = await publicUrl();
  if (conv.conversationSide === "customer" && conv.requestId) {
    const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, conv.requestId)).limit(1);
    if (!req || normalizeWaId(req.whatsapp) !== c.waId) return null;
    return { guestToken: req.statusToken, side: "customer", link: `${base}/status/${req.statusToken}` };
  }
  if (conv.conversationSide === "provider" && c.providerId) {
    const [p] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, c.providerId)).limit(1);
    if (!p?.accountId) return null;
    const [a] = await db.select().from(providerAccountsTable).where(eq(providerAccountsTable.id, p.accountId)).limit(1);
    if (!a) return null;
    return {
      bearer: providerBearer({ accountId: a.id, email: a.email, providerId: p.id }), side: "provider",
      link: `${base}${conv.requestId ? `/provider/jobs/${conv.requestId}` : `/provider/direct/${conv.directAssignmentId}`}`,
    };
  }
  return null;
}

async function refOf(conv: Conv): Promise<string> {
  if (conv.requestId) {
    const [r] = await db.select({ n: customerRequestsTable.requestNumber, title: customerRequestsTable.title }).from(customerRequestsTable).where(eq(customerRequestsTable.id, conv.requestId)).limit(1);
    if (r) return r.n;
  }
  if (conv.directAssignmentId) {
    const [d] = await db.select({ n: directAssignmentsTable.assignmentNumber }).from(directAssignmentsTable).where(eq(directAssignmentsTable.id, conv.directAssignmentId)).limit(1);
    if (d) return d.n;
  }
  return "Hasi";
}

/** Who will read it: Hasi, or the other party when a provider is chosen and the relay is on. */
async function recipientLabel(c: Contact, conv: Conv): Promise<string> {
  if (!conv.requestId || (process.env["HASI_CHAT_RELAY"] ?? "on").toLowerCase() === "off") return t(c.language, "chat.who_hasi");
  const r = await pool.query("SELECT 1 FROM jobs WHERE request_id = $1 AND status <> 'cancelled' LIMIT 1", [conv.requestId]);
  if (!r.rowCount) return t(c.language, "chat.who_hasi");
  return t(c.language, conv.conversationSide === "customer" ? "chat.who_provider" : "chat.who_customer");
}

const CHAT_MEDIA = new Set(["image", "audio", "video"]);

async function post(c: Contact, conv: Conv, m: WaInboundMessage, text: string): Promise<boolean> {
  const auth = await authFor(c, conv);
  if (!auth) return false;
  const opts = { bearer: auth.bearer, guestToken: auth.guestToken };
  const uploadTokenIds: string[] = [];
  const media = m.type === "image" ? m.image : m.type === "video" ? m.video : m.type === "audio" ? m.audio : undefined;
  if (media?.id) {
    const file = await downloadMedia(media.id);
    if (file) {
      const slot = await callApi<{ uploadURL?: string; uploadTokenId?: string }>("POST", `/jobs/${encodeURIComponent(conv.id)}/messages/attachments/upload-url`,
        { ...opts, body: { contentType: file.mimeType, size: file.bytes.length, name: `whatsapp-${m.id.slice(-8)}` } });
      if (slot.ok && slot.data.uploadURL && slot.data.uploadTokenId) {
        const { whatsappFetch } = await import("../cloudApi");
        const put = await whatsappFetch()(slot.data.uploadURL, { method: "PUT", headers: { "content-type": file.mimeType }, body: new Uint8Array(file.bytes) });
        if (put.ok) uploadTokenIds.push(slot.data.uploadTokenId);
      }
    }
  }
  const body = text || (m.type === "image" ? m.image?.caption : m.type === "video" ? m.video?.caption : "") || "";
  if (!body && uploadTokenIds.length === 0) {
    await sendText(c.waId, t(c.language, "chat.failed", { reason: "file", link: auth.link }));
    return true;
  }
  const res = await callApi<{ error?: string }>("POST", `/jobs/${encodeURIComponent(conv.id)}/messages`, {
    ...opts,
    body: { ...(body ? { body } : {}), ...(uploadTokenIds.length ? { uploadTokenIds } : {}), clientMessageId: `wa:${c.waId}:${m.id}` },
  });
  if (!res.ok) {
    logger.warn({ status: res.status, error: res.data.error }, "WhatsApp → chat post failed");
    await sendText(c.waId, t(c.language, "chat.failed", { reason: res.data.error ?? `HTTP ${res.status}`, link: auth.link }));
    return true;
  }
  // Tell them once per conversation where their message went.
  const prior = await pool.query("SELECT 1 FROM wa_messages WHERE wa_id = $1 AND direction = 'in' AND conversation_id = $2 LIMIT 1", [c.waId, conv.id]);
  await pool.query("UPDATE wa_messages SET conversation_id = $2 WHERE wamid = $1", [m.id, conv.id]);
  await pool.query("UPDATE wa_contacts SET active_conversation_id = $2, updated_at = now() WHERE wa_id = $1", [c.waId, conv.id]);
  if (!prior.rowCount) await sendText(c.waId, t(c.language, "chat.sent", { who: await recipientLabel(c, conv), ref: await refOf(conv) }));
  return true;
}

/** Handle chat taps and free text/media for people with an open job conversation. */
export async function handleChat(c: Contact, m: WaInboundMessage, text: string, rid: string): Promise<boolean> {
  const open = await openConversations(c);

  // "Read it" on the new-message template: send what they missed.
  let mm = /^chat:open:([A-Za-z0-9_-]+)$/.exec(rid);
  if (mm) {
    const conv = open.find((x) => x.id === mm![1]);
    if (!conv) { await sendText(c.waId, t(c.language, "chat.closed")); return true; }
    const last = await pool.query(
      `SELECT max(created_at) AS at FROM wa_messages WHERE wa_id = $1 AND direction = 'out' AND conversation_id = $2 AND msg_type <> 'template' AND status <> 'skipped'`,
      [c.waId, conv.id],
    );
    await pool.query("UPDATE wa_contacts SET active_conversation_id = $2 WHERE wa_id = $1", [c.waId, conv.id]);
    await sendMissedMessages(c.waId, conv.id, last.rows[0]?.at ? new Date(last.rows[0].at) : null);
    return true;
  }

  // Picked a job from "Which job?": post the message that was waiting.
  mm = /^chat:pick:([A-Za-z0-9_-]+)$/.exec(rid);
  if (mm) {
    const conv = open.find((x) => x.id === mm![1]);
    const pending = (c.state.data?.["pendingChat"] ?? null) as { text?: string; msg?: WaInboundMessage } | null;
    await saveState(c.waId, { langSet: c.state.langSet });
    c.state = { langSet: c.state.langSet };
    if (!conv) { await sendText(c.waId, t(c.language, "chat.closed")); return true; }
    if (pending?.msg) return post(c, conv, pending.msg, pending.text ?? "");
    await pool.query("UPDATE wa_contacts SET active_conversation_id = $2 WHERE wa_id = $1", [c.waId, conv.id]);
    return true;
  }

  if (rid || (!text && !CHAT_MEDIA.has(m.type))) return false;
  if (open.length === 0) return false;

  // 1. Reply to a message we mirrored.
  let conv: Conv | undefined;
  if (m.context?.id) {
    const r = await pool.query("SELECT conversation_id FROM wa_messages WHERE wamid = $1 AND wa_id = $2", [m.context.id, c.waId]);
    conv = open.find((x) => x.id === r.rows[0]?.conversation_id);
  }
  // 2. The conversation they last heard from or wrote in. 3. Their only open conversation.
  conv ??= open.find((x) => x.id === c.activeConversationId);
  if (!conv && open.length === 1) conv = open[0];
  if (conv) return post(c, conv, m, text);

  // 4. Ask which job.
  const rows = await Promise.all(open.slice(0, 10).map(async (x) => ({
    id: `chat:pick:${x.id}`, title: await refOf(x),
    description: x.conversationSide === "provider" ? t(c.language, "chat.who_customer") : t(c.language, "chat.who_provider"),
  })));
  const state = { ...c.state, data: { ...(c.state.data ?? {}), pendingChat: { text, msg: m } } };
  c.state = state;
  await saveState(c.waId, state);
  await sendList(c.waId, t(c.language, "chat.which_job"), t(c.language, "intake.list_button"), [{ rows }], { header: "Hasi Aruba" });
  return true;
}
