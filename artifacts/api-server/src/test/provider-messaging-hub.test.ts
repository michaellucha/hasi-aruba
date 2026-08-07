/**
 * Integration tests: provider messaging hub
 *
 * Assertions:
 * 1. GET /api/provider/conversations — only returns conversations where the
 *    authenticated provider is a participant (ownership boundary).
 * 2. GET /api/provider/conversations — search, unread_only, and cursor
 *    pagination all work correctly.
 * 3. GET /api/provider/conversations/unread-count — returns correct total.
 * 4. GET /api/provider/conversations/:conversationId — deep-link lookup:
 *    returns 200 when provider participates, 404 for another provider's conv.
 * 5. GET /api/jobs/:convId/messages?markRead=true — clears provider unreadCount.
 * 6. GET /api/provider/conversations/unread-count — returns 0 after read.
 */

import { describe, it, expect, afterAll, beforeAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  customerRequestsTable,
  serviceCategoriesTable,
  arubaAreasTable,
  providerAccountsTable,
  providerProfilesTable,
  jobConversationsTable,
  jobConversationParticipantsTable,
  jobMessagesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";

// ─── helpers ──────────────────────────────────────────────────────────────────

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function providerJwt(sub: string, providerId: string) {
  return signToken({ sub, role: "provider", email: `${sub}@test.invalid`, providerId }, 300);
}

// ─── fixtures ─────────────────────────────────────────────────────────────────

const tag = uid();

// Provider A — the one we test as
const PROVIDER_A_ACCOUNT_ID = `test-prov-hub-acc-a-${tag}`;
const PROVIDER_A_ID = `test-prov-hub-a-${tag}`;

// Provider B — a different provider whose conversations must stay invisible
const PROVIDER_B_ACCOUNT_ID = `test-prov-hub-acc-b-${tag}`;
const PROVIDER_B_ID = `test-prov-hub-b-${tag}`;

let categoryId: string;
let areaId: string;

// Requests
let reqIdA: string;   // backs conv A (provider A participant)
let reqIdB: string;   // backs conv B (provider B only — not provider A)
let reqIdC: string;   // backs conv C (provider A, used for pagination/cursor testing)

// Conversations
let convIdA: string;  // provider A is a participant, has unread
let convIdB: string;  // provider B only — must NOT appear in provider A's list
let convIdC: string;  // provider A is a participant, no unread (cursor test)

// Participant rows
let partIdA: string;
let partIdC: string;

// Messages
let msgIdA: string;

// ─── setup ────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  const [cat] = await db.select({ id: serviceCategoriesTable.id }).from(serviceCategoriesTable).limit(1);
  const [area] = await db.select({ id: arubaAreasTable.id }).from(arubaAreasTable).limit(1);
  expect(cat, "Need at least one seeded category").toBeTruthy();
  expect(area, "Need at least one seeded area").toBeTruthy();
  categoryId = cat.id;
  areaId = area.id;

  // Create provider accounts (minimal rows needed for JWT validation)
  await db.insert(providerAccountsTable).values({
    id: PROVIDER_A_ACCOUNT_ID,
    email: `prov-hub-a-${tag}@test.invalid`,
    passwordHash: "x",
  }).onConflictDoNothing();

  await db.insert(providerProfilesTable).values({
    id: PROVIDER_A_ID,
    accountId: PROVIDER_A_ACCOUNT_ID,
    displayName: `Provider Hub A ${tag}`,
    whatsapp: `+1-000-${tag.slice(0, 6)}`,
  }).onConflictDoNothing();

  await db.insert(providerAccountsTable).values({
    id: PROVIDER_B_ACCOUNT_ID,
    email: `prov-hub-b-${tag}@test.invalid`,
    passwordHash: "x",
  }).onConflictDoNothing();

  await db.insert(providerProfilesTable).values({
    id: PROVIDER_B_ID,
    accountId: PROVIDER_B_ACCOUNT_ID,
    displayName: `Provider Hub B ${tag}`,
    whatsapp: `+1-000-${tag.slice(0, 4)}b1`,
  }).onConflictDoNothing();

  // Requests
  reqIdA = `test-req-phub-a-${tag}`;
  reqIdB = `test-req-phub-b-${tag}`;
  reqIdC = `test-req-phub-c-${tag}`;
  convIdA = `test-conv-phub-a-${tag}`;
  convIdB = `test-conv-phub-b-${tag}`;
  convIdC = `test-conv-phub-c-${tag}`;
  partIdA = `test-part-phub-a-${tag}`;
  partIdC = `test-part-phub-c-${tag}`;
  msgIdA = `test-msg-phub-a-${tag}`;

  for (const [id, num, title, email] of [
    [reqIdA, `HA-PHUBA-${tag}`, `Provider hub test A ${tag}`, `phub-cust-a-${tag}@test.invalid`],
    [reqIdB, `HA-PHUBB-${tag}`, `Provider hub test B ${tag}`, `phub-cust-b-${tag}@test.invalid`],
    [reqIdC, `HA-PHUBC-${tag}`, `Provider hub test C ${tag}`, `phub-cust-c-${tag}@test.invalid`],
  ] as [string, string, string, string][]) {
    await db.insert(customerRequestsTable).values({
      id,
      requestNumber: num,
      fullName: `Hub Test Customer ${tag}`,
      email,
      whatsapp: `+1-00-${tag.slice(0, 6)}`,
      categoryId,
      areaId,
      title,
      description: "provider messaging hub test",
      status: "options_available",
      statusToken: `st-${id}`,
      preferredLanguage: "en",
    });
  }

  // Conversation A — provider A is a participant, 5 unread messages
  await db.insert(jobConversationsTable).values({
    id: convIdA,
    jobType: "marketplace",
    requestId: reqIdA,
    providerId: PROVIDER_A_ID,
    conversationSide: "provider",
    conversationStatus: "active",
  });

  await db.insert(jobConversationParticipantsTable).values({
    id: partIdA,
    conversationId: convIdA,
    participantType: "provider",
    userId: PROVIDER_A_ID,
    unreadCount: 5,
    unreadSince: new Date(),
  });

  await db.insert(jobMessagesTable).values({
    id: msgIdA,
    conversationId: convIdA,
    senderType: "customer",
    body: "Test message for provider hub read-marking",
    messageType: "text",
  });

  // Conversation B — provider B only (provider A must NOT see this)
  await db.insert(jobConversationsTable).values({
    id: convIdB,
    jobType: "marketplace",
    requestId: reqIdB,
    providerId: PROVIDER_B_ID,
    conversationSide: "provider",
    conversationStatus: "active",
  });

  await db.insert(jobConversationParticipantsTable).values({
    id: `test-part-phub-b-${tag}`,
    conversationId: convIdB,
    participantType: "provider",
    userId: PROVIDER_B_ID,
    unreadCount: 0,
  });

  // Conversation C — provider A is a participant, no unread (for cursor + unread_only test)
  await db.insert(jobConversationsTable).values({
    id: convIdC,
    jobType: "marketplace",
    requestId: reqIdC,
    providerId: PROVIDER_A_ID,
    conversationSide: "provider",
    conversationStatus: "active",
    // Created earlier than A to appear after A in the list
    createdAt: new Date(Date.now() - 60_000),
  });

  await db.insert(jobConversationParticipantsTable).values({
    id: partIdC,
    conversationId: convIdC,
    participantType: "provider",
    userId: PROVIDER_A_ID,
    unreadCount: 0,
  });
});

// ─── cleanup ──────────────────────────────────────────────────────────────────

afterAll(async () => {
  const allConvs = [convIdA, convIdB, convIdC];
  const allReqs = [reqIdA, reqIdB, reqIdC];

  await db.delete(jobMessagesTable).where(eq(jobMessagesTable.conversationId, convIdA));
  await db.delete(jobConversationParticipantsTable)
    .where(inArray(jobConversationParticipantsTable.conversationId, allConvs));
  await db.delete(jobConversationsTable)
    .where(inArray(jobConversationsTable.id, allConvs));
  await db.delete(customerRequestsTable)
    .where(inArray(customerRequestsTable.id, allReqs));
  await db.delete(providerProfilesTable)
    .where(inArray(providerProfilesTable.id, [PROVIDER_A_ID, PROVIDER_B_ID]));
  await db.delete(providerAccountsTable)
    .where(inArray(providerAccountsTable.id, [PROVIDER_A_ACCOUNT_ID, PROVIDER_B_ACCOUNT_ID]));
  await pool.end();
});

// ─── Auth guards ──────────────────────────────────────────────────────────────

describe("Auth guards", () => {
  it("GET /api/provider/conversations — 401 without JWT", async () => {
    const res = await request(app).get("/api/provider/conversations");
    expect(res.status).toBe(401);
  });

  it("GET /api/provider/conversations/unread-count — 401 without JWT", async () => {
    const res = await request(app).get("/api/provider/conversations/unread-count");
    expect(res.status).toBe(401);
  });
});

// ─── Ownership boundary ───────────────────────────────────────────────────────

describe("GET /api/provider/conversations — ownership boundary", () => {
  it("returns conversations where provider A is a participant", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);
    const res = await request(app)
      .get("/api/provider/conversations")
      .set("Authorization", `Bearer ${jwt}`);

    expect(res.status).toBe(200);
    const { conversations } = res.body as { conversations: Record<string, unknown>[] };

    const convA = conversations.find((c) => c.id === convIdA);
    expect(convA, "Provider A should see convIdA").toBeTruthy();
    expect(convA!.providerUnreadCount).toBe(5);
    expect((convA!.latestMessage as Record<string, unknown>)?.body).toBe(
      "Test message for provider hub read-marking",
    );
  });

  it("does NOT return conversations belonging to provider B", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);
    const res = await request(app)
      .get("/api/provider/conversations")
      .set("Authorization", `Bearer ${jwt}`);

    expect(res.status).toBe(200);
    const { conversations } = res.body as { conversations: Record<string, unknown>[] };

    const convB = conversations.find((c) => c.id === convIdB);
    expect(convB, "Provider A must NOT see provider B's conversation").toBeUndefined();
  });

  it("provider B sees their own conversation but not provider A's", async () => {
    const jwt = providerJwt(PROVIDER_B_ACCOUNT_ID, PROVIDER_B_ID);
    const res = await request(app)
      .get("/api/provider/conversations")
      .set("Authorization", `Bearer ${jwt}`);

    expect(res.status).toBe(200);
    const { conversations } = res.body as { conversations: Record<string, unknown>[] };

    expect(conversations.find((c) => c.id === convIdB)).toBeTruthy();
    expect(conversations.find((c) => c.id === convIdA)).toBeUndefined();
  });
});

// ─── Search and filter ────────────────────────────────────────────────────────

describe("GET /api/provider/conversations — search and filters", () => {
  it("search by request number narrows results", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);
    const res = await request(app)
      .get(`/api/provider/conversations?search=PHUBA-${tag}`)
      .set("Authorization", `Bearer ${jwt}`);

    expect(res.status).toBe(200);
    const { conversations } = res.body as { conversations: Record<string, unknown>[] };

    expect(conversations.find((c) => c.id === convIdA)).toBeTruthy();
    // convC has a different request number (PHUBC), should not appear
    expect(conversations.find((c) => c.id === convIdC)).toBeUndefined();
  });

  it("unread_only=true excludes conversations with zero unread", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);
    const res = await request(app)
      .get("/api/provider/conversations?unread_only=true")
      .set("Authorization", `Bearer ${jwt}`);

    expect(res.status).toBe(200);
    const { conversations } = res.body as { conversations: Record<string, unknown>[] };

    // convA has unread=5 → should appear
    expect(conversations.find((c) => c.id === convIdA)).toBeTruthy();
    // convC has unread=0 → must not appear
    expect(conversations.find((c) => c.id === convIdC)).toBeUndefined();
  });

  it("cursor pagination: limit=1 returns hasMore=true and a valid nextCursor", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);
    const res = await request(app)
      .get("/api/provider/conversations?limit=1")
      .set("Authorization", `Bearer ${jwt}`);

    expect(res.status).toBe(200);
    const body = res.body as { conversations: Record<string, unknown>[]; hasMore: boolean; nextCursor: string | null };

    // Provider A has at least 2 conversations (A and C)
    expect(body.conversations.length).toBe(1);
    expect(body.hasMore).toBe(true);
    expect(typeof body.nextCursor).toBe("string");
  });

  it("cursor pagination: second page returns the older conversation", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);

    // Page 1
    const page1 = await request(app)
      .get("/api/provider/conversations?limit=1")
      .set("Authorization", `Bearer ${jwt}`);
    expect(page1.status).toBe(200);
    const { nextCursor } = page1.body as { nextCursor: string };

    // Page 2 using the cursor
    const page2 = await request(app)
      .get(`/api/provider/conversations?limit=1&cursor=${encodeURIComponent(nextCursor)}`)
      .set("Authorization", `Bearer ${jwt}`);
    expect(page2.status).toBe(200);
    const { conversations: page2Convs } = page2.body as { conversations: Record<string, unknown>[] };

    // The older conversation (C, created 60s before A) should appear on page 2
    expect(page2Convs.find((c) => c.id === convIdC)).toBeTruthy();
  });
});

// ─── Unread count ─────────────────────────────────────────────────────────────

describe("GET /api/provider/conversations/unread-count", () => {
  it("returns at least 5 (provider A has 5 unread in test conversation A)", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);
    const res = await request(app)
      .get("/api/provider/conversations/unread-count")
      .set("Authorization", `Bearer ${jwt}`);

    expect(res.status).toBe(200);
    expect(Number(res.body.unreadCount)).toBeGreaterThanOrEqual(5);
  });
});

// ─── Single-conversation deep-link lookup ─────────────────────────────────────

describe("GET /api/provider/conversations/:conversationId — deep-link", () => {
  it("returns 200 with conversation metadata when provider is a participant", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);
    const res = await request(app)
      .get(`/api/provider/conversations/${convIdA}`)
      .set("Authorization", `Bearer ${jwt}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(convIdA);
    expect(res.body.providerUnreadCount).toBe(5);
  });

  it("returns 404 when provider is NOT a participant (provider B's conversation)", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);
    const res = await request(app)
      .get(`/api/provider/conversations/${convIdB}`)
      .set("Authorization", `Bearer ${jwt}`);

    expect(res.status).toBe(404);
  });

  it("returns 404 for a non-existent conversation ID", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);
    const res = await request(app)
      .get("/api/provider/conversations/does-not-exist-ever")
      .set("Authorization", `Bearer ${jwt}`);

    expect(res.status).toBe(404);
  });
});

// ─── Internal note filtering ──────────────────────────────────────────────────

describe("GET /api/provider/conversations — internal notes are never exposed", () => {
  it("does not return an internal_note as the latest message preview", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);

    // Insert an internal_note AFTER the regular message in convA
    const internalNoteId = `test-msg-phub-note-${tag}`;
    await db.insert(jobMessagesTable).values({
      id: internalNoteId,
      conversationId: convIdA,
      senderType: "admin",
      body: "INTERNAL: do not expose this to the provider",
      messageType: "internal_note",
      // createdAt defaults to NOW() which is after msgIdA
    });

    try {
      const res = await request(app)
        .get("/api/provider/conversations")
        .set("Authorization", `Bearer ${jwt}`);

      expect(res.status).toBe(200);
      const { conversations } = res.body as { conversations: Record<string, unknown>[] };
      const convA = conversations.find((c) => c.id === convIdA);
      expect(convA, "convA should still appear in list").toBeTruthy();

      // The preview body must never be the internal note text
      const latest = convA!.latestMessage as Record<string, unknown> | null;
      if (latest?.body !== null) {
        expect(latest?.body).not.toContain("INTERNAL:");
      }
    } finally {
      // Clean up the internal note row
      await db.delete(jobMessagesTable).where(eq(jobMessagesTable.id, internalNoteId));
    }
  });

  it("deep-link endpoint does not return internal_note as latest message", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);

    const internalNoteId = `test-msg-phub-note2-${tag}`;
    await db.insert(jobMessagesTable).values({
      id: internalNoteId,
      conversationId: convIdA,
      senderType: "admin",
      body: "INTERNAL: deep-link leak check",
      messageType: "internal_note",
    });

    try {
      const res = await request(app)
        .get(`/api/provider/conversations/${convIdA}`)
        .set("Authorization", `Bearer ${jwt}`);

      expect(res.status).toBe(200);
      const latest = res.body.latestMessage as Record<string, unknown> | null;
      if (latest?.body !== null) {
        expect(latest?.body).not.toContain("INTERNAL:");
      }
    } finally {
      await db.delete(jobMessagesTable).where(eq(jobMessagesTable.id, internalNoteId));
    }
  });
});

// ─── Mark read ────────────────────────────────────────────────────────────────

describe("GET /api/jobs/:convId/messages?markRead=true — clears provider unread", () => {
  it("marks messages read and clears unreadCount in the participant row", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);
    const res = await request(app)
      .get(`/api/jobs/${convIdA}/messages?markRead=true`)
      .set("Authorization", `Bearer ${jwt}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.messages)).toBe(true);

    const [part] = await db
      .select({ unreadCount: jobConversationParticipantsTable.unreadCount })
      .from(jobConversationParticipantsTable)
      .where(eq(jobConversationParticipantsTable.id, partIdA));

    expect(part.unreadCount).toBe(0);
  });
});

describe("GET /api/provider/conversations/unread-count — after read", () => {
  it("returns 0 for provider A after all test conversations are read", async () => {
    const jwt = providerJwt(PROVIDER_A_ACCOUNT_ID, PROVIDER_A_ID);
    const res = await request(app)
      .get("/api/provider/conversations/unread-count")
      .set("Authorization", `Bearer ${jwt}`);

    expect(res.status).toBe(200);
    // Both of provider A's test participant rows are now 0 unread
    expect(Number(res.body.unreadCount)).toBe(0);
  });
});
