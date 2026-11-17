/**
 * Lucha ↔ Hasi, the Provider conversation ("Provider · [Name]" in Lucha Portal; contract tag
 * "Provider conversation", events.md "communication"). It IS the case's existing Hasi Direct job chat
 * (job_conversations per visit): what Lucha sends is stored there like an organization-portal message
 * and reaches the provider in the provider portal and on WhatsApp through the existing chat mirror;
 * what Lucha reads is that chat without Hasi's internal notes and access cards, contact details hidden.
 *
 * Events: `message.created` for every visible message of the case's chats, whoever wrote it and from
 * wherever (portal, WhatsApp, admin pages, Lucha). Messages are written in several places (routes/chat.ts,
 * the WhatsApp bot through it, org-portal, system notices), so the 15 s case sync picks up every visible
 * message that has no event yet (run-once key `message.created:<id>`) instead of hooking each writer;
 * Lucha's own messages get theirs at once when sent. `message.delivery_changed` for Lucha's messages,
 * from the WhatsApp delivery receipts (wa_messages.status, kept by the status webhook), the provider
 * reading the portal chat, and the provider's next reply (acknowledged).
 */
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  db, pool, directAssignmentsTable, jobConversationParticipantsTable, jobConversationsTable, jobMessageAttachmentsTable, jobMessagesTable,
  orgAccountsTable, providerProfilesTable, type DirectCase,
} from "@workspace/db";
import { appendCaseEvent, shortLink } from "./orgCases";
import { masked } from "./customerPrivacy";
import { fanOutSse, openJobConversation, serializeMessage } from "./chatService";
import { directChatBody, keepHiddenOriginal } from "./chatRelay";
import { notifyChatMessage } from "./notify";
import { whatsappEnabled } from "./whatsapp/config";
import { providerLinkSql } from "./whatsapp/providerLink";
import { generateId } from "./tokens";
import { logger } from "./logger";

type Assignment = typeof directAssignmentsTable.$inferSelect;
type Row = typeof jobMessagesTable.$inferSelect;

export const MESSAGE_SUBJECTS = ["arrival", "completion", "evidence", "schedule", "other"] as const;
export type Delivery = "queued" | "sent" | "delivered" | "read" | "acknowledged" | "failed";
/** Order of the delivery states; a state is told to Lucha only when it moves forward. */
const RANK: Record<Delivery, number> = { queued: 0, sent: 1, failed: 1, delivered: 2, read: 3, acknowledged: 4 };

/** job_messages.org_meta of a message an organization sent through the API. */
export interface OrgMessageMeta {
  source: "org_api";
  caseId: string;
  kind: "staff" | "ai";
  /** What the provider sees as the sender: "Colin · Lucha", or "Lucha" for Lucha's AI. */
  label: string;
  displayName: string;
  luchaUserId?: string;
  proposalId?: string;
  subject?: string;
  /** The delivery state Lucha was last told (message.created / message.delivery_changed). */
  delivery?: Delivery;
}
export const orgMetaOf = (v: unknown): OrgMessageMeta | null =>
  v && typeof v === "object" && (v as { source?: unknown }).source === "org_api" ? (v as OrgMessageMeta) : null;

/** The provider is on the case and can be written to (the visit is accepted and not cancelled). */
export const PROVIDER_ON_CASE = ["accepted", "in_progress", "changes_requested", "completion_rejected", "provider_marked_complete", "admin_approved", "ready_for_invoice", "invoiced"];

/** What Lucha may read: never Hasi's internal notes or access cards, nothing removed. */
const VISIBLE_SQL = `m.message_type NOT IN ('internal_note', 'property_access') AND m.removed_at IS NULL`;
const visible = sql`${jobMessagesTable.messageType} NOT IN ('internal_note', 'property_access') AND ${jobMessagesTable.removedAt} IS NULL`;

/** The job chats of the case's visits (one per visit; several when the provider changed). */
export async function caseConversationIds(caseId: string): Promise<string[]> {
  const rows = await db.select({ id: jobConversationsTable.id }).from(jobConversationsTable)
    .innerJoin(directAssignmentsTable, eq(directAssignmentsTable.id, jobConversationsTable.directAssignmentId))
    .where(and(eq(directAssignmentsTable.caseId, caseId), eq(jobConversationsTable.jobType, "direct")));
  return rows.map((r) => r.id);
}

/**
 * Visible messages of the case, oldest first, after the message `afterId` (exclusive; by time, then
 * id). null when `afterId` is not a visible message of this case.
 */
export async function caseMessagesAfter(caseId: string, afterId: string | null, limit: number): Promise<Row[] | null> {
  const convs = await caseConversationIds(caseId);
  if (convs.length === 0) return afterId ? null : [];
  if (afterId) {
    const [m] = await db.select({ id: jobMessagesTable.id }).from(jobMessagesTable)
      .where(and(eq(jobMessagesTable.id, afterId), inArray(jobMessagesTable.conversationId, convs), visible)).limit(1);
    if (!m) return null;
  }
  // The cursor is compared in the database (microseconds), never through a JS Date (milliseconds).
  const after = afterId
    ? sql`(${jobMessagesTable.createdAt}, ${jobMessagesTable.id}) > (SELECT created_at, id FROM job_messages WHERE id = ${afterId})`
    : undefined;
  return db.select().from(jobMessagesTable)
    .where(and(inArray(jobMessagesTable.conversationId, convs), visible, after))
    .orderBy(asc(jobMessagesTable.createdAt), asc(jobMessagesTable.id)).limit(limit);
}

// ─── Delivery state ──────────────────────────────────────────────────────────

/**
 * queued → sent → delivered → read → acknowledged, or failed (plan §9). For a message to the provider:
 * acknowledged once the provider wrote after it; read when WhatsApp says read or the provider opened
 * the portal chat after it; delivered / sent / failed from the WhatsApp receipts of its copy; queued
 * while the WhatsApp copy waits (24-hour window closed: the provider must open the "new message"
 * template first); sent when it is in the portal only (no WhatsApp for this provider, or a Hasi
 * notice, which is never copied to WhatsApp). The provider's own messages: delivered.
 */
export async function deliveryStates(rows: Row[]): Promise<Map<string, Delivery>> {
  const out = new Map<string, Delivery>();
  const outbound = rows.filter((r) => r.senderType !== "provider");
  for (const r of rows) if (r.senderType === "provider") out.set(r.id, "delivered");
  if (outbound.length === 0) return out;
  const convIds = [...new Set(outbound.map((r) => r.conversationId))];
  const wa = await pool.query(
    "SELECT job_message_id AS id, status FROM wa_messages WHERE direction = 'out' AND job_message_id = ANY($1)",
    [outbound.map((r) => r.id)],
  );
  const statuses = new Map<string, string[]>();
  for (const x of wa.rows as { id: string; status: string }[]) statuses.set(x.id, [...(statuses.get(x.id) ?? []), x.status]);
  const conv = await pool.query(
    `SELECT c.id,
       (SELECT max(m.created_at) FROM job_messages m WHERE m.conversation_id = c.id AND m.sender_type = 'provider'
          AND ${VISIBLE_SQL}) AS replied_at,
       (SELECT max(p.last_read_at) FROM job_conversation_participants p WHERE p.conversation_id = c.id
          AND p.participant_type = 'provider' AND p.removed_at IS NULL) AS read_at,
       EXISTS (SELECT 1 FROM job_conversation_participants p JOIN wa_contacts ON wa_contacts.provider_id = p.user_id
          WHERE p.conversation_id = c.id AND p.participant_type = 'provider' AND p.removed_at IS NULL AND ${providerLinkSql()}) AS on_whatsapp
     FROM job_conversations c WHERE c.id = ANY($1)`,
    [convIds],
  );
  const byConv = new Map((conv.rows as { id: string; replied_at: Date | null; read_at: Date | null; on_whatsapp: boolean }[]).map((x) => [x.id, x]));
  const waOn = whatsappEnabled();
  for (const r of outbound) {
    const c = byConv.get(r.conversationId);
    const at = r.createdAt.getTime();
    const st = (statuses.get(r.id) ?? []).filter((s) => s !== "skipped");
    let d: Delivery;
    if (c?.replied_at && new Date(c.replied_at).getTime() > at) d = "acknowledged";
    else if (st.includes("read") || (c?.read_at && new Date(c.read_at).getTime() >= at)) d = "read";
    else if (st.includes("delivered")) d = "delivered";
    else if (st.includes("sent")) d = "sent";
    else if (st.length > 0 && st.every((s) => s === "failed")) d = "failed";
    else if (r.senderType !== "system" && waOn && c?.on_whatsapp) d = "queued";
    else d = "sent";
    out.set(r.id, d);
  }
  return out;
}

// ─── The contract's Message ──────────────────────────────────────────────────

const mediaKind = (mime: string) => (mime.startsWith("image/") ? "photo" : mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : "document");

export type MessageView = {
  messageId: string;
  author: { kind: "staff" | "ai" | "provider" | "hasi_system"; displayName: string; luchaUserId?: string };
  text: string;
  attachments: { url: string; mediaType: string }[];
  subject?: string;
  createdAt: string;
  delivery: Delivery;
};

/** Contract Message for each row (same order). Text masked; attachments as 20-minute links. */
export async function messageViews(rows: Row[]): Promise<MessageView[]> {
  if (rows.length === 0) return [];
  const providerIds = [...new Set(rows.filter((m) => m.senderType === "provider" && m.senderUserId).map((m) => m.senderUserId!))];
  const providerNames = new Map((providerIds.length ? await db.select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName })
    .from(providerProfilesTable).where(inArray(providerProfilesTable.id, providerIds)) : []).map((p) => [p.id, masked(p.displayName)]));
  const orgUserIds = [...new Set(rows.filter((m) => m.senderType === "org_user" && m.senderUserId && !orgMetaOf(m.orgMeta)).map((m) => m.senderUserId!))];
  const orgNames = new Map((orgUserIds.length ? await db.select({ id: orgAccountsTable.id, name: orgAccountsTable.name }).from(orgAccountsTable)
    .where(inArray(orgAccountsTable.id, orgUserIds)) : []).map((u) => [u.id, masked(u.name)]));
  const atts = await db.select().from(jobMessageAttachmentsTable).where(inArray(jobMessageAttachmentsTable.messageId, rows.map((m) => m.id)))
    .orderBy(asc(jobMessageAttachmentsTable.createdAt));
  const delivery = await deliveryStates(rows);
  return Promise.all(rows.map(async (m) => {
    const meta = orgMetaOf(m.orgMeta);
    const author: MessageView["author"] = meta
      ? { kind: meta.kind, displayName: meta.displayName, ...(meta.kind === "staff" && meta.luchaUserId ? { luchaUserId: meta.luchaUserId } : {}) }
      : m.senderType === "provider" ? { kind: "provider", displayName: providerNames.get(m.senderUserId ?? "") || "Provider" }
      : m.senderType === "org_user" ? { kind: "staff", displayName: orgNames.get(m.senderUserId ?? "") || "Lucha" }
      : { kind: "hasi_system", displayName: "Hasi" };
    const attachments = (await Promise.all(atts.filter((a) => a.messageId === m.id)
      .map(async (a) => ({ url: await shortLink(a.storageKey), mediaType: mediaKind(a.mediaType) }))))
      .filter((a): a is { url: string; mediaType: string } => Boolean(a.url));
    return {
      messageId: m.id, author, text: masked(m.body) ?? "", attachments,
      ...(meta?.subject ? { subject: meta.subject } : {}),
      createdAt: m.createdAt.toISOString(), delivery: delivery.get(m.id) ?? "sent",
    };
  }));
}

// ─── Events ──────────────────────────────────────────────────────────────────

const actorOf = (m: Row): { actorKind: "staff" | "provider" | "ai" | "system"; actorId: string | null } => {
  const meta = orgMetaOf(m.orgMeta);
  if (meta) return meta.kind === "ai" ? { actorKind: "ai", actorId: meta.proposalId ?? null } : { actorKind: "staff", actorId: meta.luchaUserId ?? null };
  if (m.senderType === "provider") return { actorKind: "provider", actorId: m.senderUserId };
  if (m.senderType === "org_user") return { actorKind: "staff", actorId: null };
  return { actorKind: "system", actorId: null };
};

/** message.created for these rows, in their order, once each. Returns the views of the ones recorded. */
async function recordCreated(caseId: string, rows: Row[]): Promise<MessageView[]> {
  const views = await messageViews(rows);
  const done: MessageView[] = [];
  for (const [i, m] of rows.entries()) {
    const v = views[i];
    const e = await appendCaseEvent(caseId, { type: "message.created", data: v, ...actorOf(m), uniqueKey: `message.created:${m.id}` });
    if (!e) continue;
    done.push(v);
    if (orgMetaOf(m.orgMeta)) {
      await db.execute(sql`UPDATE job_messages SET org_meta = jsonb_set(org_meta, '{delivery}', to_jsonb(${v.delivery}::text)) WHERE id = ${m.id}`);
    }
  }
  return done;
}

/**
 * The 15 s case sync: message.created for every visible message of the case's chats that has none yet
 * (any writer: portal, WhatsApp, admin, Hasi notices), then message.delivery_changed for Lucha's own
 * messages of the last 7 days whose delivery state moved forward. Returns how many events.
 */
export async function recordCaseMessageEvents(c: DirectCase): Promise<number> {
  const fresh = await pool.query(
    `SELECT m.id FROM job_messages m
       JOIN job_conversations jc ON jc.id = m.conversation_id
       JOIN direct_assignments da ON da.id = jc.direct_assignment_id
     WHERE da.case_id = $1 AND jc.job_type = 'direct' AND ${VISIBLE_SQL}
       AND NOT EXISTS (SELECT 1 FROM direct_case_events e WHERE e.unique_key = 'message.created:' || m.id)
     ORDER BY m.created_at, m.id LIMIT 100`,
    [c.id],
  );
  let count = 0;
  const ids = (fresh.rows as { id: string }[]).map((r) => r.id);
  if (ids.length > 0) {
    const rows = await db.select().from(jobMessagesTable).where(inArray(jobMessagesTable.id, ids));
    const order = new Map(ids.map((id, i) => [id, i]));
    rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    count += (await recordCreated(c.id, rows)).length;
  }

  // Delivery changes: only messages Lucha already has (their message.created is recorded).
  const convs = await caseConversationIds(c.id);
  if (convs.length === 0) return count;
  const mine = (await db.select().from(jobMessagesTable).where(and(
    inArray(jobMessagesTable.conversationId, convs), isNotNull(jobMessagesTable.orgMeta), visible,
    sql`${jobMessagesTable.createdAt} > now() - interval '7 days'`,
    sql`coalesce(${jobMessagesTable.orgMeta}->>'delivery', '') <> 'acknowledged'`,
    sql`EXISTS (SELECT 1 FROM direct_case_events e WHERE e.unique_key = 'message.created:' || ${jobMessagesTable.id})`,
  )).orderBy(asc(jobMessagesTable.createdAt), asc(jobMessagesTable.id))).filter((m) => orgMetaOf(m.orgMeta));
  if (mine.length === 0) return count;
  const now = await deliveryStates(mine);
  for (const m of mine) {
    const told = orgMetaOf(m.orgMeta)!.delivery ?? "queued";
    const d = now.get(m.id);
    if (!d || d === told) continue;
    const forward = RANK[d] > RANK[told] || (d === "failed" && (told === "queued" || told === "sent"));
    if (!forward) continue;
    const e = await appendCaseEvent(c.id, {
      type: "message.delivery_changed", data: { messageId: m.id, delivery: d }, ...actorOf(m), uniqueKey: `message.delivery:${m.id}:${d}`,
    });
    await db.execute(sql`UPDATE job_messages SET org_meta = jsonb_set(org_meta, '{delivery}', to_jsonb(${d}::text)) WHERE id = ${m.id}`);
    if (e) count++;
  }
  return count;
}

// ─── Sending ─────────────────────────────────────────────────────────────────

export type MessageAuthor = { kind: "staff"; luchaUserId: string; displayName: string } | { kind: "ai"; proposalId: string };

/** Lucha's messages to the provider of one case in the last hour (contract: 60 per case per hour). */
export async function recentOrgMessages(caseId: string): Promise<{ count: number; retryAfterSeconds: number }> {
  const convs = await caseConversationIds(caseId);
  if (convs.length === 0) return { count: 0, retryAfterSeconds: 0 };
  const r = await pool.query(
    `SELECT count(*)::int AS n, ceil(extract(epoch FROM (min(created_at) + interval '1 hour' - now())))::int AS wait
     FROM job_messages WHERE conversation_id = ANY($1) AND org_meta IS NOT NULL AND created_at > now() - interval '1 hour'`,
    [convs],
  );
  const row = r.rows[0] as { n: number; wait: number | null };
  return { count: row.n, retryAfterSeconds: Math.max(1, row.wait ?? 1) };
}

/**
 * Sends Lucha's message into the visit's job chat, exactly where an organization-portal message goes
 * (same masking: contact details hidden from the provider, the original kept for Hasi as an internal
 * note), then tells the provider like any chat message (portal notification and the WhatsApp copy,
 * labelled "<name> · Lucha"). Returns the contract Message, or "closed" when the visit's chat is
 * read-only.
 */
export async function sendCaseMessage(c: DirectCase, visit: Assignment, p: {
  text: string; subject?: string; author: MessageAuthor; files: { key: string; type: string }[];
}): Promise<MessageView | "closed"> {
  const providerId = visit.assignedProviderId!;
  const [existing] = await db.select().from(jobConversationsTable).where(and(
    eq(jobConversationsTable.directAssignmentId, visit.id), sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`)).limit(1);
  if (existing?.conversationStatus === "read_only") return "closed";
  const orgUsers = await db.select({ id: orgAccountsTable.id }).from(orgAccountsTable)
    .where(and(eq(orgAccountsTable.orgId, c.orgId), eq(orgAccountsTable.isActive, true)));
  // The same chat the provider got when accepting (opened here if it is somehow missing).
  const conversationId = await openJobConversation({
    jobType: "direct", directAssignmentId: visit.id, providerId, conversationType: "direct",
    providerUserId: providerId, orgAccountIds: orgUsers.map((u) => u.id), organizationId: c.orgId,
  });
  // The visit's provider is in the chat (an existing chat may predate a change of provider).
  await db.insert(jobConversationParticipantsTable).values({
    id: generateId(), conversationId, participantType: "provider", userId: providerId, guestAccessId: null, organizationId: null,
  }).onConflictDoNothing();
  const [conv] = await db.select().from(jobConversationsTable).where(eq(jobConversationsTable.id, conversationId)).limit(1);

  const displayName = p.author.kind === "staff" ? (masked(p.author.displayName) || "Lucha") : "Lucha";
  const meta: OrgMessageMeta = {
    source: "org_api", caseId: c.id, kind: p.author.kind, displayName,
    label: p.author.kind === "staff" ? `${displayName} · Lucha` : "Lucha",
    ...(p.author.kind === "staff" ? { luchaUserId: p.author.luchaUserId } : { proposalId: p.author.proposalId }),
    ...(p.subject ? { subject: p.subject } : {}),
  };
  // Hasi Direct: contact details are hidden from the provider (contact goes through Hasi).
  const guarded = directChatBody(conv, "org_user", p.text);
  const id = generateId();
  const [message] = await db.insert(jobMessagesTable).values({
    id, conversationId, senderType: "org_user", senderUserId: null, clientMessageId: null,
    messageType: "text", body: guarded.body || null, notificationLevel: "normal", orgMeta: meta,
  }).returning();
  const atts = p.files.map((f) => ({
    id: generateId(), messageId: id, storageKey: f.key, mediaType: f.type, originalFileName: null, safeFileName: null, fileSize: null,
  }));
  if (atts.length > 0) await db.insert(jobMessageAttachmentsTable).values(atts);
  if (guarded.original) await keepHiddenOriginal(conversationId, message, guarded.original);

  // Unread for the provider and Hasi (Lucha's own organization accounts wrote it).
  await db.execute(sql`
    UPDATE job_conversation_participants
    SET unread_count = unread_count + 1, unread_since = COALESCE(unread_since, NOW())
    WHERE conversation_id = ${conversationId} AND removed_at IS NULL AND participant_type <> 'org_user'
  `).catch(() => {});
  fanOutSse(conversationId, "message", serializeMessage(message, atts.map((a) => ({
    id: a.id, storageKey: a.storageKey, mediaType: a.mediaType, originalFileName: null, fileSize: null,
  }))));
  // Portal notification + the WhatsApp copy (lib/whatsapp/chatMirror), as for any chat message.
  notifyChatMessage(conversationId, "", id).catch((err) => logger.warn({ err, conversationId }, "org API message: notify failed"));

  const [recorded] = await recordCreated(c.id, [message]);
  return recorded ?? (await messageViews([message]))[0];
}
