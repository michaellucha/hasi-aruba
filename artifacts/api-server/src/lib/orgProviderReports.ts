/**
 * A provider's problem report or question on a Lucha case reaches Lucha, not only Hasi admins (autonomy
 * round, Michael 17 Nov 2026, audit C1; no money).
 *
 * "Report a problem" and "Ask a question" (provider portal, and the WhatsApp Problem button through the same
 * endpoint) on a visit that belongs to a case are posted into the case's Provider conversation (the visit's
 * Hasi Direct job chat) as the provider's own message, contact details hidden as for any Direct chat
 * message. Lucha receives it as `message.created` (its AI coordinator reads it) and answers in the same
 * conversation, which reaches the provider in the portal and on WhatsApp. Also:
 *  - a problem: `problem.reported` {visitId, text} (events.md "other");
 *  - a question: a `question` staff action for Lucha's person on the home (reminded and escalated as any
 *    decision), resolved by itself as soon as someone from the organization answers in that conversation.
 * Hasi admins keep a notice-only bell. A visit without a case, or of an organization without hands-off, is
 * unchanged (the admin bell).
 */
import { and, eq, sql } from "drizzle-orm";
import {
  db, directCasesTable, directClientOrganizationsTable, jobConversationParticipantsTable, jobConversationsTable, jobMessagesTable, orgAccountsTable,
} from "@workspace/db";
import { appendCaseEvent } from "./orgCases";
import { masked } from "./customerPrivacy";
import { fanOutSse, openJobConversation, serializeMessage } from "./chatService";
import { directChatBody, keepHiddenOriginal } from "./chatRelay";
import { notifyChatMessage } from "./notify";
import { generateId } from "./tokens";
import { logger } from "./logger";

export type ProviderReportKind = "problem" | "question";

/**
 * Posts the provider's report into the case conversation. Returns the organization's name, or null when
 * the visit has no case (the caller keeps the admin flow) or the conversation is closed.
 */
export async function postProviderReportToCase(
  a: { id: string; caseId: string | null; clientOrgId: string | null; assignedProviderId: string | null },
  providerId: string, kind: ProviderReportKind, text: string,
): Promise<{ orgName: string; messageId: string } | null> {
  if (!a.caseId || !a.clientOrgId) return null;
  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, a.caseId)).limit(1);
  if (!c) return null;
  // Hands-off organizations only (autonomy round #9): otherwise the Hasi admin handles it, as before.
  const { handsOffOn } = await import("./orgHandsOff");
  if (!(await handsOffOn(c.orgId))) return null;
  const [org] = await db.select({ name: directClientOrganizationsTable.name }).from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, c.orgId)).limit(1);
  const [existing] = await db.select().from(jobConversationsTable).where(and(
    eq(jobConversationsTable.directAssignmentId, a.id), sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`)).limit(1);
  if (existing?.conversationStatus === "read_only") return null;
  const orgUsers = await db.select({ id: orgAccountsTable.id }).from(orgAccountsTable)
    .where(and(eq(orgAccountsTable.orgId, c.orgId), eq(orgAccountsTable.isActive, true)));
  const conversationId = await openJobConversation({
    jobType: "direct", directAssignmentId: a.id, providerId, conversationType: "direct",
    providerUserId: providerId, orgAccountIds: orgUsers.map((u) => u.id), organizationId: c.orgId,
  });
  await db.insert(jobConversationParticipantsTable).values({
    id: generateId(), conversationId, participantType: "provider", userId: providerId, guestAccessId: null, organizationId: null,
  }).onConflictDoNothing();
  const [conv] = await db.select().from(jobConversationsTable).where(eq(jobConversationsTable.id, conversationId)).limit(1);

  const label = kind === "problem" ? "Problem reported" : "Question";
  const guarded = directChatBody(conv, "provider", `${label}: ${text.trim()}`);
  const id = generateId();
  const [message] = await db.insert(jobMessagesTable).values({
    id, conversationId, senderType: "provider", senderUserId: providerId, clientMessageId: null,
    messageType: "text", body: guarded.body || null, notificationLevel: "normal",
  }).returning();
  if (guarded.original) await keepHiddenOriginal(conversationId, message, guarded.original);
  await db.execute(sql`
    UPDATE job_conversation_participants
    SET unread_count = unread_count + 1, unread_since = COALESCE(unread_since, NOW())
    WHERE conversation_id = ${conversationId} AND removed_at IS NULL AND participant_type <> 'provider'
  `).catch(() => {});
  fanOutSse(conversationId, "message", serializeMessage(message, []));
  notifyChatMessage(conversationId, "", id).catch((err) => logger.warn({ err, conversationId }, "provider report: notify failed"));

  const shown = (masked(text.trim()) ?? "").slice(0, 2000);
  if (kind === "problem") {
    await appendCaseEvent(c.id, {
      type: "problem.reported", data: { visitId: a.id, text: shown, messageId: id },
      actorKind: "provider", actorId: providerId, uniqueKey: `problem.reported:${id}`,
    });
  } else {
    const { requireStaffAction } = await import("./orgStaffActions");
    await requireStaffAction(c, {
      kind: "question", subjectKey: `provider_question:${id}`, visitId: a.id, refId: id,
      data: { text: `The provider asks: ${shown.slice(0, 500)} Answer in the Provider conversation.`, question: shown.slice(0, 500), source: "provider", messageId: id },
    });
  }
  // message.created now rather than at the next case sync.
  try {
    const { recordCaseMessageEvents } = await import("./orgCaseMessages");
    await recordCaseMessageEvents(c);
  } catch (err) {
    logger.warn({ err, caseId: c.id }, "provider report: message event deferred to the case sync");
  }
  return { orgName: org?.name ?? "the organization", messageId: id };
}

/** A provider's question is answered once someone from the organization wrote in that visit's conversation after it. */
export async function providerQuestionAnswered(visitId: string, after: Date): Promise<boolean> {
  const r = await db.execute(sql`
    SELECT 1 FROM job_messages m JOIN job_conversations jc ON jc.id = m.conversation_id
     WHERE jc.direct_assignment_id = ${visitId} AND m.sender_type = 'org_user' AND m.removed_at IS NULL AND m.created_at > ${after.toISOString()}::timestamptz
     LIMIT 1`);
  return r.rows.length > 0;
}
