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
import { downloadMedia, sendButtons, sendList, sendText } from "../cloudApi";
import { normalizeWaId } from "../config";
import type { WaInboundMessage } from "../frontDoor";
import { callApi, providerBearer } from "../internalApi";
import { sendMissedMessages } from "../chatMirror";
import { ownedRequestIds, ownsRequest, saveState, type Contact } from "./contacts";
import { logAudit } from "../../audit";
import { t } from "./messages";
import { masked } from "../../customerPrivacy";
import { langParam, publicUrl } from "./util";

type Conv = typeof jobConversationsTable.$inferSelect;
type Auth = { bearer?: string; guestToken?: string; side: "customer" | "provider"; link: string };

/** Open conversations this person may write in, newest first. */
async function openConversations(c: Contact): Promise<Conv[]> {
  const out: Conv[] = [];
  const reqIds = await ownedRequestIds(c.waId);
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
    if (!req || !(await ownsRequest(c.waId, req.id))) return null;
    return { guestToken: req.statusToken, side: "customer", link: `${base}/status/${req.statusToken}${langParam(c.language)}` };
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

/**
 * A job's chat in a "Which job?" list, so the person can tell the jobs apart:
 * Hasi Direct "Safir 4 · AC leaking", Hasi Public "Noord · Kitchen tap drips" (not "the customer").
 */
async function directLabel(conv: Conv): Promise<string | null> {
  const { jobLabel } = await import("./direct");
  if (conv.directAssignmentId) {
    const r = await pool.query("SELECT property_name, title FROM direct_assignments WHERE id = $1", [conv.directAssignmentId]);
    const row = r.rows[0] as { property_name: string | null; title: string | null } | undefined;
    return row ? jobLabel(row.property_name, row.title) || null : null;
  }
  if (conv.requestId) {
    const r = await pool.query(
      "SELECT r.title, a.name AS area FROM customer_requests r LEFT JOIN aruba_areas a ON a.id = r.area_id WHERE r.id = $1", [conv.requestId]);
    const row = r.rows[0] as { title: string | null; area: string | null } | undefined;
    // The title is the customer's own words: phone numbers and emails in it stay hidden.
    return row ? jobLabel(row.area, row.title ? masked(row.title) : null) || null : null;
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
  if (!conv.requestId || (process.env["HASI_CHAT_RELAY"] ?? "whatsapp").toLowerCase() === "off") return t(c.language, "chat.who_hasi");
  const r = await pool.query("SELECT 1 FROM jobs WHERE request_id = $1 AND status <> 'cancelled' LIMIT 1", [conv.requestId]);
  if (!r.rowCount) return t(c.language, "chat.who_hasi");
  return t(c.language, conv.conversationSide === "customer" ? "chat.who_provider" : "chat.who_customer");
}

const CHAT_MEDIA = new Set(["image", "audio", "video"]);

/** A second question right after an acknowledged one is part of the same burst. */
const QUESTION_NOTE_MS = 2 * 60_000;

async function post(c: Contact, conv: Conv, m: WaInboundMessage, text: string, hasiOnly = false): Promise<boolean> {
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
    body: { ...(body ? { body } : {}), ...(uploadTokenIds.length ? { uploadTokenIds } : {}), clientMessageId: `${hasiOnly ? "wa-hasi" : "wa"}:${c.waId}:${m.id}` },
  });
  if (!res.ok) {
    logger.warn({ status: res.status, error: res.data.error }, "WhatsApp → chat post failed");
    await sendText(c.waId, t(c.language, "chat.failed", { reason: res.data.error ?? `HTTP ${res.status}`, link: auth.link }));
    return true;
  }
  // Tell them where their message went: the first time, and again after 10 quiet minutes
  // (not after every line of a back-and-forth).
  const prior = await pool.query(
    "SELECT 1 FROM wa_messages WHERE wa_id = $1 AND direction = 'in' AND conversation_id = $2 AND created_at > now() - interval '10 minutes' LIMIT 1",
    [c.waId, conv.id]);
  await pool.query("UPDATE wa_messages SET conversation_id = $2 WHERE wamid = $1", [m.id, conv.id]);
  await pool.query("UPDATE wa_contacts SET active_conversation_id = $2, updated_at = now() WHERE wa_id = $1", [c.waId, conv.id]);
  const sentText = async () => {
    const who = hasiOnly ? t(c.language, "chat.who_hasi") : await recipientLabel(c, conv);
    const ref = await refOf(conv);
    // To the Hasi team: say that the answer comes back here. Otherwise "Sent to …" ("a el" → "al" in Spanish).
    if (who === t(c.language, "chat.who_hasi")) return t(c.language, "chat.sent_hasi", { ref });
    return t(c.language, "chat.sent", { who, ref }).replace(/\ba el\b/g, "al");
  };
  if (auth.side === "customer" && !hasiOnly && media?.id) {
    // A photo or voice message from a customer: always confirm, and offer "New problem" in case
    // they meant a new job (older customers often just send a voice message about something new).
    // Keep the last few, so an older "New problem" button starts from its own photo or voice message.
    const kept = { ...((c.state.data?.["chatMsgs"] as Record<string, WaInboundMessage> | undefined) ?? {}), [m.id]: m };
    const chatMsgs = Object.fromEntries(Object.entries(kept).slice(-5));
    c.state = { ...c.state, data: { ...(c.state.data ?? {}), chatMsgs } };
    await saveState(c.waId, c.state);
    await sendButtons(c.waId, await sentText(), [{ id: `chat:newjob:${m.id}`, title: t(c.language, "chat.btn_newjob") }]);
  } else {
    // A customer's question is never met with silence, whatever its wording: when the bot says
    // nothing else, the short "sent" note comes back (at most every 2 minutes for questions).
    const isQuestion = auth.side === "customer" && /\?\s*$|^\s*¿/.test(body);
    const justAnswered = Date.now() - Number(c.state.data?.["whereAt"] ?? 0) < 10_000; // the status answer just went out
    const questionDue = isQuestion && !justAnswered && Date.now() - Number(c.state.data?.["questionNoteAt"] ?? 0) > QUESTION_NOTE_MS;
    if (!prior.rowCount || hasiOnly || questionDue) {
      await sendText(c.waId, await sentText());
      if (isQuestion) {
        c.state = { ...c.state, data: { ...(c.state.data ?? {}), questionNoteAt: Date.now() } };
        await saveState(c.waId, c.state);
      }
    }
  }
  return true;
}

/**
 * "Read it" from a number Hasi reached only because it is on a website request form: the request is linked to this
 * WhatsApp (as with the status page's link code) when the number is the form's and Hasi sent it this conversation's
 * template. Anyone else gets nothing new.
 */
async function linkFromFormNumber(c: Contact, conversationId: string): Promise<Conv | undefined> {
  const [conv] = await db.select().from(jobConversationsTable).where(and(
    eq(jobConversationsTable.id, conversationId),
    eq(jobConversationsTable.conversationSide, "customer"),
    eq(jobConversationsTable.conversationStatus, "active"),
  )).limit(1);
  if (!conv?.requestId) return undefined;
  const [req] = await db.select({ id: customerRequestsTable.id, number: customerRequestsTable.requestNumber, whatsapp: customerRequestsTable.whatsapp })
    .from(customerRequestsTable).where(eq(customerRequestsTable.id, conv.requestId)).limit(1);
  if (!req?.whatsapp || normalizeWaId(req.whatsapp) !== c.waId) return undefined;
  const sent = await pool.query(
    "SELECT 1 FROM wa_messages WHERE wa_id = $1 AND direction = 'out' AND msg_type = 'template' AND conversation_id = $2 AND status <> 'failed' LIMIT 1",
    [c.waId, conv.id],
  );
  if (!sent.rowCount) return undefined;
  await logAudit({
    actor: `whatsapp:${c.waId}`, actorRole: "customer", action: "whatsapp_link_request", entityType: "request", entityId: req.id,
    description: `Request ${req.number} linked to a WhatsApp number (…${c.waId.slice(-4)}) by tapping Read it on Hasi's message to the number on the request form`,
  });
  return conv;
}

/** Handle chat taps and free text/media for people with an open job conversation. */
export async function handleChat(c: Contact, m: WaInboundMessage, text: string, rid: string, opts: { hasiOnly?: boolean } = {}): Promise<boolean> {
  const open = await openConversations(c);

  // "Read it" on the new-message template: send what they missed.
  let mm = /^chat:open:([A-Za-z0-9_-]+)$/.exec(rid);
  if (mm) {
    let conv = open.find((x) => x.id === mm![1]);
    // A website customer reached on the number from their request form (chatMirror formNumberTarget): tapping
    // "Read it" on that template links the request to this WhatsApp, like the link code on the status page.
    if (!conv) conv = await linkFromFormNumber(c, mm[1]);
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
    type Pending = { text?: string; msg?: WaInboundMessage; hasiOnly?: boolean };
    const raw = c.state.data?.["pendingChat"] as Pending | Pending[] | undefined;
    const pending: Pending[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
    if (mm[1] === "none") {
      // Keep asking for the next texts too, until they pick a job or reply to a chat message.
      c.state = { langSet: c.state.langSet, data: { askJobAt: Date.now() } };
      await saveState(c.waId, c.state);
      await sendText(c.waId, t(c.language, "chat.not_sent"));
      return true;
    }
    await saveState(c.waId, { langSet: c.state.langSet });
    c.state = { langSet: c.state.langSet };
    if (!conv) { await sendText(c.waId, t(c.language, "chat.closed")); return true; }
    // Every text that waited for the answer goes in, in order.
    if (pending.length) {
      for (const p of pending) if (p.msg) await post(c, conv, p.msg, p.text ?? "", !!p.hasiOnly);
      return true;
    }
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
  // Right after a bot step (a quote, an inspection, a visit time…), stray text is not sent to a job
  // chat on its own: the person confirms which job it is for (or that it isn't for one).
  const justEnded = Date.now() - Number(c.state.data?.["flowEndedAt"] ?? 0) < 3 * 60_000;
  // After "Which job?" was asked (answered "Not for a job" or not answered), keep asking for up to
  // 2 hours until they pick a job or reply to a chat message.
  const stillAsking = Date.now() - Number(c.state.data?.["askJobAt"] ?? 0) < 2 * 3600_000;
  if (conv && stillAsking) {
    c.state = { langSet: c.state.langSet };
    await saveState(c.waId, c.state);
  }
  if (!conv && !justEnded && !stillAsking && !opts.hasiOnly) {
    // 2. The conversation they were talking in during the last 30 minutes.
    const active = open.find((x) => x.id === c.activeConversationId);
    if (active) {
      const recent = await pool.query(
        "SELECT 1 FROM wa_messages WHERE wa_id = $1 AND conversation_id = $2 AND created_at > now() - interval '30 minutes' LIMIT 1",
        [c.waId, active.id]);
      if (recent.rowCount) conv = active;
    }
    // 3. Their only open conversation.
    if (!conv && open.length === 1) conv = open[0];
  }
  if (!conv && opts.hasiOnly && open.length === 1) conv = open[0];
  if (conv) return post(c, conv, m, text, opts.hasiOnly);

  // 4. Ask which job (or none).
  const rows = await Promise.all(open.slice(0, 9).map(async (x) => ({
    id: `chat:pick:${x.id}`, title: await refOf(x),
    description: (await directLabel(x))
      ?? (x.conversationSide === "provider" ? t(c.language, "chat.who_customer") : t(c.language, "chat.who_provider")),
  })));
  rows.push({ id: "chat:pick:none", title: t(c.language, "chat.not_for_job"), description: "" });
  // Keep every text sent while the question is open (up to 5), not only the last one.
  const before = c.state.data?.["pendingChat"] as unknown;
  const queue = (Array.isArray(before) ? before : before ? [before] : []).slice(-4);
  const state = { ...c.state, data: { ...(c.state.data ?? {}), askJobAt: Date.now(), pendingChat: [...queue, { text, msg: m, hasiOnly: !!opts.hasiOnly }] } };
  c.state = state;
  await saveState(c.waId, state);
  await sendList(c.waId, t(c.language, "chat.which_job"), t(c.language, "intake.list_button"), [{ rows }], { header: "Hasi Aruba" });
  return true;
}
