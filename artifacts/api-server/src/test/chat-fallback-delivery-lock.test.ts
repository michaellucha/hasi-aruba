import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@workspace/db";
import {
  arubaAreasTable,
  customerRequestsTable,
  jobConversationParticipantsTable,
  jobConversationsTable,
  serviceCategoriesTable,
} from "@workspace/db/schema";
import { eq, inArray } from "drizzle-orm";
import {
  deliverChatFallbackGroup,
  groupChatFallbackEntries,
  type ResolvedChatFallbackEntry,
} from "../lib/backgroundJobs.js";

const tag = Math.random().toString(36).slice(2, 10);
const requestIds = [`test-fallback-req-a-${tag}`, `test-fallback-req-b-${tag}`];
const conversationIds = [`test-fallback-conv-a-${tag}`, `test-fallback-conv-b-${tag}`];
const participantIds = [`test-fallback-part-a-${tag}`, `test-fallback-part-b-${tag}`];
const recipientEmail = `fallback-${tag}@test.invalid`;
const initialUnreadSince = new Date(Date.now() - 60 * 60 * 1000);

function resolvedEntry(index: number, unreadSince = initialUnreadSince): ResolvedChatFallbackEntry {
  return {
    participantId: participantIds[index],
    conversationId: conversationIds[index],
    unreadSince,
    recipientEmail,
    lang: "en",
    jobRef: `HA-FALLBACK-${index + 1}-${tag}`,
    viewUrl: `https://hasiaruba.com/status/fallback-${index + 1}-${tag}`,
  };
}

beforeAll(async () => {
  const [category] = await db.select({ id: serviceCategoriesTable.id }).from(serviceCategoriesTable).limit(1);
  const [area] = await db.select({ id: arubaAreasTable.id }).from(arubaAreasTable).limit(1);
  expect(category).toBeTruthy();
  expect(area).toBeTruthy();

  await db.insert(customerRequestsTable).values(requestIds.map((id, index) => ({
    id,
    requestNumber: `HA-FALLBACK-${index + 1}-${tag}`,
    fullName: "Fallback Test",
    email: recipientEmail,
    whatsapp: `+297-555-${tag.slice(0, 4)}${index}`,
    categoryId: category.id,
    areaId: area.id,
    title: `Fallback scheduler test ${index + 1}`,
    description: "Tests recipient-scoped fallback delivery locking",
    status: "received",
    statusToken: `fallback-token-${index + 1}-${tag}`,
    preferredLanguage: "en",
  })));
  await db.insert(jobConversationsTable).values(requestIds.map((requestId, index) => ({
    id: conversationIds[index],
    jobType: "marketplace",
    requestId,
    conversationSide: "customer",
    conversationStatus: "active",
  })));
  await db.insert(jobConversationParticipantsTable).values(participantIds.map((id, index) => ({
    id,
    conversationId: conversationIds[index],
    participantType: "customer",
    userId: requestIds[index],
    unreadCount: 1,
    unreadSince: initialUnreadSince,
  })));
});

afterAll(async () => {
  await db.delete(customerRequestsTable).where(inArray(customerRequestsTable.id, requestIds));
});

describe("chat fallback delivery locking", () => {
  it("turns overlapping A+B and B scheduler runs into one recipient email", async () => {
    let releaseSender!: () => void;
    let senderStarted!: () => void;
    const senderGate = new Promise<void>((resolve) => { releaseSender = resolve; });
    const started = new Promise<void>((resolve) => { senderStarted = resolve; });
    const sender = vi.fn(async () => {
      senderStarted();
      await senderGate;
      return {
        status: "sent" as const,
        outboxId: "test-outbox",
        resendMessageId: "test-resend",
        senderAddress: "test@hasiaruba.com",
        errorMessage: null,
      };
    });

    const groupAB = groupChatFallbackEntries([resolvedEntry(0), resolvedEntry(1)])[0];
    const groupB = groupChatFallbackEntries([resolvedEntry(1)])[0];
    const thresholdAgo = new Date(Date.now() - 12 * 60 * 1000);

    const firstRun = deliverChatFallbackGroup(groupAB, thresholdAgo, sender);
    await started;
    const overlappingRun = deliverChatFallbackGroup(groupB, thresholdAgo, sender);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(sender).toHaveBeenCalledTimes(1);

    releaseSender();
    const results = await Promise.all([firstRun, overlappingRun]);
    expect(results.sort()).toEqual(["sent", "skipped"]);
    expect(sender).toHaveBeenCalledTimes(1);

    const participants = await db
      .select({
        id: jobConversationParticipantsTable.id,
        lastFallbackEmailAt: jobConversationParticipantsTable.lastFallbackEmailAt,
      })
      .from(jobConversationParticipantsTable)
      .where(inArray(jobConversationParticipantsTable.id, participantIds));
    expect(participants).toHaveLength(2);
    expect(participants.every((participant) => participant.lastFallbackEmailAt !== null)).toBe(true);
  });

  it("allows one new fallback after the conversation is read and becomes unread again", async () => {
    const newUnreadSince = new Date(Date.now() + 1000);
    await db
      .update(jobConversationParticipantsTable)
      .set({ unreadCount: 0, unreadSince: null })
      .where(eq(jobConversationParticipantsTable.id, participantIds[0]));
    await db
      .update(jobConversationParticipantsTable)
      .set({ unreadCount: 1, unreadSince: newUnreadSince })
      .where(eq(jobConversationParticipantsTable.id, participantIds[0]));

    const sender = vi.fn(async () => ({
      status: "sent" as const,
      outboxId: "test-outbox-new-episode",
      resendMessageId: "test-resend-new-episode",
      senderAddress: "test@hasiaruba.com",
      errorMessage: null,
    }));
    const group = groupChatFallbackEntries([resolvedEntry(0, newUnreadSince)])[0];
    const result = await deliverChatFallbackGroup(
      group,
      new Date(newUnreadSince.getTime() + 12 * 60 * 1000),
      sender,
    );

    expect(result).toBe("sent");
    expect(sender).toHaveBeenCalledTimes(1);
  });
});