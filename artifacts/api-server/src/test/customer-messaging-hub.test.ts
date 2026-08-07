/**
 * Integration tests: customer messaging hub
 *
 * Assertions:
 * 1. GET /api/customer/conversations — only returns conversations owned by the
 *    authenticated customer (ownership boundary).
 * 2. GET /api/customer/conversations — search and cursor pagination work.
 * 3. GET /api/customer/conversations/unread-count — returns correct total.
 * 4. GET /api/customer/conversations/:conversationId — deep-link 200 when the
 *    customer owns the conversation, 404 for another customer's conversation.
 * 5. Chat auth fix: logged-in customer (JWT) can send a message via
 *    POST /api/jobs/:convId/messages (authorizeConversation JWT path).
 * 6. GET /api/jobs/:convId/messages?markRead=true — clears customer unreadCount.
 * 7. GET /api/customer/conversations/unread-count — returns 0 after read.
 * 8. Internal notes never leak into list preview or deep-link preview.
 */

import { describe, it, expect, afterAll, beforeAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  customerAccountsTable,
  customerRequestsTable,
  serviceCategoriesTable,
  arubaAreasTable,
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

function customerJwt(customerId: string, email: string) {
  return signToken({ sub: customerId, role: "customer", email }, 300);
}

// ─── fixtures ─────────────────────────────────────────────────────────────────

const tag = uid();

// Customer A — the one we test as
const CUST_A_ID = `test-cust-chub-a-${tag}`;

// Customer B — a different customer whose conversations must stay invisible
const CUST_B_ID = `test-cust-chub-b-${tag}`;

let categoryId: string;
let areaId: string;

// Requests (customer participants store requestId in userId)
let reqIdA: string;  // belongs to customer A, has unread + a message
let reqIdB: string;  // belongs to customer B — must NOT appear in A's list
let reqIdC: string;  // belongs to customer A, no unread (cursor test)

// Conversations
let convIdA: string;  // customer A, 3 unread messages
let convIdB: string;  // customer B only
let convIdC: string;  // customer A, 0 unread (older, for cursor test)

// Participant rows
let partIdA: string;
let partIdC: string;

// Messages
let msgIdA: string;        // regular message
let msgIdInternal: string; // internal_note — must NOT appear in preview

// ─── setup ────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  const [cat] = await db.select({ id: serviceCategoriesTable.id }).from(serviceCategoriesTable).limit(1);
  const [area] = await db.select({ id: arubaAreasTable.id }).from(arubaAreasTable).limit(1);
  expect(cat, "Need at least one seeded category").toBeTruthy();
  expect(area, "Need at least one seeded area").toBeTruthy();
  categoryId = cat.id;
  areaId = area.id;

  // Customer accounts
  await db.insert(customerAccountsTable).values([
    { id: CUST_A_ID, email: `chub-a-${tag}@test.invalid`, passwordHash: "x", name: `Hub Cust A ${tag}` },
    { id: CUST_B_ID, email: `chub-b-${tag}@test.invalid`, passwordHash: "x", name: `Hub Cust B ${tag}` },
  ]).onConflictDoNothing();

  // IDs
  reqIdA   = `test-req-chuba-${tag}`;
  reqIdB   = `test-req-chubb-${tag}`;
  reqIdC   = `test-req-chubc-${tag}`;
  convIdA  = `test-conv-chuba-${tag}`;
  convIdB  = `test-conv-chubb-${tag}`;
  convIdC  = `test-conv-chubc-${tag}`;
  partIdA  = `test-part-chuba-${tag}`;
  partIdC  = `test-part-chubc-${tag}`;
  msgIdA   = `test-msg-chuba-${tag}`;
  msgIdInternal = `test-msg-chubint-${tag}`;

  // Requests — customer A owns A and C, customer B owns B
  await db.insert(customerRequestsTable).values([
    {
      id: reqIdA,
      requestNumber: `HA-CHUBA-${tag}`,
      fullName: `Hub Cust A ${tag}`,
      email: `chub-a-${tag}@test.invalid`,
      whatsapp: `+1-00-${tag.slice(0, 6)}`,
      categoryId,
      areaId,
      title: `Customer hub test A ${tag}`,
      description: "customer messaging hub test",
      status: "in_progress",
      statusToken: `st-chuba-${tag}`,
      preferredLanguage: "en",
      customerId: CUST_A_ID,
    },
    {
      id: reqIdB,
      requestNumber: `HA-CHUBB-${tag}`,
      fullName: `Hub Cust B ${tag}`,
      email: `chub-b-${tag}@test.invalid`,
      whatsapp: `+1-00-${tag.slice(0, 4)}b0`,
      categoryId,
      areaId,
      title: `Customer hub test B ${tag}`,
      description: "customer messaging hub test B",
      status: "received",
      statusToken: `st-chubb-${tag}`,
      preferredLanguage: "en",
      customerId: CUST_B_ID,
    },
    {
      id: reqIdC,
      requestNumber: `HA-CHUBC-${tag}`,
      fullName: `Hub Cust A ${tag}`,
      email: `chub-a-${tag}@test.invalid`,
      whatsapp: `+1-00-${tag.slice(0, 4)}c0`,
      categoryId,
      areaId,
      title: `Customer hub test C ${tag}`,
      description: "customer messaging hub test C (older)",
      status: "received",
      statusToken: `st-chubc-${tag}`,
      preferredLanguage: "en",
      customerId: CUST_A_ID,
    },
  ]);

  // Conversation A — customer A participant, 3 unread
  await db.insert(jobConversationsTable).values({
    id: convIdA,
    jobType: "marketplace",
    requestId: reqIdA,
    conversationSide: "customer",
    conversationStatus: "active",
  });
  await db.insert(jobConversationParticipantsTable).values({
    id: partIdA,
    conversationId: convIdA,
    participantType: "customer",
    userId: reqIdA,  // customer participant userId = requestId
    unreadCount: 3,
    unreadSince: new Date(),
  });
  // A regular message
  await db.insert(jobMessagesTable).values({
    id: msgIdA,
    conversationId: convIdA,
    senderType: "admin",
    body: "Visible preview message for customer hub test",
    messageType: "text",
  });
  // An internal note — must NOT appear as the latest_message preview
  await db.insert(jobMessagesTable).values({
    id: msgIdInternal,
    conversationId: convIdA,
    senderType: "admin",
    body: "INTERNAL NOTE — must not leak",
    messageType: "internal_note",
    // Insert after the real message so it would appear first if not filtered
    createdAt: new Date(Date.now() + 5_000),
  });

  // Conversation B — customer B only (customer A must NOT see this)
  await db.insert(jobConversationsTable).values({
    id: convIdB,
    jobType: "marketplace",
    requestId: reqIdB,
    conversationSide: "customer",
    conversationStatus: "active",
  });
  await db.insert(jobConversationParticipantsTable).values({
    id: `test-part-chubb-${tag}`,
    conversationId: convIdB,
    participantType: "customer",
    userId: reqIdB,
    unreadCount: 0,
  });

  // Conversation C — customer A, older (for cursor test)
  await db.insert(jobConversationsTable).values({
    id: convIdC,
    jobType: "marketplace",
    requestId: reqIdC,
    conversationSide: "customer",
    conversationStatus: "active",
    createdAt: new Date(Date.now() - 60_000),
  });
  await db.insert(jobConversationParticipantsTable).values({
    id: partIdC,
    conversationId: convIdC,
    participantType: "customer",
    userId: reqIdC,
    unreadCount: 0,
  });
});

// ─── cleanup ──────────────────────────────────────────────────────────────────

afterAll(async () => {
  const allConvs = [convIdA, convIdB, convIdC];
  const allReqs  = [reqIdA, reqIdB, reqIdC];

  await db.delete(jobMessagesTable).where(inArray(jobMessagesTable.conversationId, allConvs));
  await db.delete(jobConversationParticipantsTable)
    .where(inArray(jobConversationParticipantsTable.conversationId, allConvs));
  await db.delete(jobConversationsTable)
    .where(inArray(jobConversationsTable.id, allConvs));
  await db.delete(customerRequestsTable)
    .where(inArray(customerRequestsTable.id, allReqs));
  await db.delete(customerAccountsTable)
    .where(inArray(customerAccountsTable.id, [CUST_A_ID, CUST_B_ID]));
  await pool.end();
});

// ─── Auth guards ──────────────────────────────────────────────────────────────

describe("Auth guards", () => {
  it("GET /api/customer/conversations — 401 without token", async () => {
    const res = await request(app).get("/api/customer/conversations");
    expect(res.status).toBe(401);
  });

  it("GET /api/customer/conversations/unread-count — 401 without token", async () => {
    const res = await request(app).get("/api/customer/conversations/unread-count");
    expect(res.status).toBe(401);
  });

  it("GET /api/customer/conversations/:id — 401 without token", async () => {
    const res = await request(app).get(`/api/customer/conversations/${convIdA}`);
    expect(res.status).toBe(401);
  });
});

// ─── Ownership boundary ───────────────────────────────────────────────────────

describe("Ownership boundary", () => {
  it("Customer A sees only their own conversations (A and C, not B)", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    const res = await request(app)
      .get("/api/customer/conversations")
      .set("Authorization", `Bearer ${jwt}`);
    expect(res.status).toBe(200);

    const ids = res.body.conversations.map((c: { id: string }) => c.id);
    expect(ids).toContain(convIdA);
    expect(ids).toContain(convIdC);
    expect(ids).not.toContain(convIdB);
  });

  it("Customer A cannot deep-link to Customer B's conversation — 404", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    const res = await request(app)
      .get(`/api/customer/conversations/${convIdB}`)
      .set("Authorization", `Bearer ${jwt}`);
    expect(res.status).toBe(404);
  });
});

// ─── Internal note filtering ──────────────────────────────────────────────────

describe("Internal note filtering", () => {
  it("List preview never shows an internal_note as latest message", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    const res = await request(app)
      .get("/api/customer/conversations")
      .set("Authorization", `Bearer ${jwt}`);
    expect(res.status).toBe(200);

    const convA = res.body.conversations.find((c: { id: string }) => c.id === convIdA);
    expect(convA).toBeTruthy();
    // The internal note body must not appear as the preview
    expect(convA.latestMessage?.body).not.toBe("INTERNAL NOTE — must not leak");
    // The actual visible message should be shown
    expect(convA.latestMessage?.body).toBe("Visible preview message for customer hub test");
  });

  it("Deep-link preview also excludes internal_note", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    const res = await request(app)
      .get(`/api/customer/conversations/${convIdA}`)
      .set("Authorization", `Bearer ${jwt}`);
    expect(res.status).toBe(200);
    expect(res.body.latestMessage?.body).not.toBe("INTERNAL NOTE — must not leak");
    expect(res.body.latestMessage?.body).toBe("Visible preview message for customer hub test");
  });
});

// ─── Unread count ─────────────────────────────────────────────────────────────

describe("Unread count", () => {
  it("Returns 3 before mark-read", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    const res = await request(app)
      .get("/api/customer/conversations/unread-count")
      .set("Authorization", `Bearer ${jwt}`);
    expect(res.status).toBe(200);
    expect(res.body.unreadCount).toBe(3);
  });
});

// ─── Cursor pagination ────────────────────────────────────────────────────────

describe("Cursor pagination", () => {
  it("Returns all conversations on first page (no cursor)", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    const res = await request(app)
      .get("/api/customer/conversations?limit=100")
      .set("Authorization", `Bearer ${jwt}`);
    expect(res.status).toBe(200);
    const ids = res.body.conversations.map((c: { id: string }) => c.id);
    expect(ids).toContain(convIdA);
    expect(ids).toContain(convIdC);
  });

  it("Cursor excludes conversations already loaded", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    // Fetch only the newest conversation (limit=1)
    const first = await request(app)
      .get("/api/customer/conversations?limit=1")
      .set("Authorization", `Bearer ${jwt}`);
    expect(first.status).toBe(200);
    expect(first.body.hasMore).toBe(true);
    expect(first.body.nextCursor).toBeTruthy();

    // Use the cursor — should get the next older conversation(s)
    const second = await request(app)
      .get(`/api/customer/conversations?limit=100&cursor=${encodeURIComponent(first.body.nextCursor)}`)
      .set("Authorization", `Bearer ${jwt}`);
    expect(second.status).toBe(200);

    const firstIds = first.body.conversations.map((c: { id: string }) => c.id);
    const secondIds = second.body.conversations.map((c: { id: string }) => c.id);
    // No overlap between pages
    for (const id of firstIds) {
      expect(secondIds).not.toContain(id);
    }
  });
});

// ─── Search ───────────────────────────────────────────────────────────────────

describe("Search", () => {
  it("Search by request number returns matching conversation", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    const num = `HA-CHUBA-${tag}`;
    const res = await request(app)
      .get(`/api/customer/conversations?search=${encodeURIComponent(num)}`)
      .set("Authorization", `Bearer ${jwt}`);
    expect(res.status).toBe(200);
    const ids = res.body.conversations.map((c: { id: string }) => c.id);
    expect(ids).toContain(convIdA);
    expect(ids).not.toContain(convIdC);
  });
});

// ─── Deep-link ────────────────────────────────────────────────────────────────

describe("Deep-link", () => {
  it("Returns 200 with conversation metadata for owned conversation", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    const res = await request(app)
      .get(`/api/customer/conversations/${convIdA}`)
      .set("Authorization", `Bearer ${jwt}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(convIdA);
    expect(res.body.requestNumber).toMatch(/CHUBA/);
    expect(res.body.customerUnreadCount).toBe(3);
  });
});

// ─── JWT customer chat auth ───────────────────────────────────────────────────

describe("JWT customer chat auth (authorizeConversation)", () => {
  it("Logged-in customer can post a message to their own conversation", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    const res = await request(app)
      .post(`/api/jobs/${convIdA}/messages`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ body: "Hello from JWT customer!", messageType: "text" });
    // Should succeed (201) — not 403
    expect(res.status).toBe(201);
  });

  it("Logged-in customer cannot post to another customer's conversation", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    const res = await request(app)
      .post(`/api/jobs/${convIdB}/messages`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ body: "Should be rejected", messageType: "text" });
    expect(res.status).toBe(403);
  });
});

// ─── Mark-read + unread-count after ──────────────────────────────────────────

describe("Mark-read flow", () => {
  it("GET messages with markRead=true resets unreadCount to 0", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    const res = await request(app)
      .get(`/api/jobs/${convIdA}/messages?markRead=true`)
      .set("Authorization", `Bearer ${jwt}`);
    expect(res.status).toBe(200);
  });

  it("Unread count returns 0 after mark-read", async () => {
    const jwt = customerJwt(CUST_A_ID, `chub-a-${tag}@test.invalid`);
    const res = await request(app)
      .get("/api/customer/conversations/unread-count")
      .set("Authorization", `Bearer ${jwt}`);
    expect(res.status).toBe(200);
    expect(res.body.unreadCount).toBe(0);
  });
});
