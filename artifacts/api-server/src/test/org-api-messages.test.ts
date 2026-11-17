/**
 * Lucha ↔ Hasi server API, Provider conversation (contract hasi-lucha-v1 1.0.0-draft.7, slice A):
 * POST /cases/{caseId}/messages as Lucha staff and as Lucha's AI into the visit's job chat (provider
 * portal + the WhatsApp copy through the existing chat mirror, labelled "<name> · Lucha"), the refusals
 * (403 / 404 / 409 / 422 / 429), masking both ways, message.created once and in order for every writer,
 * message.delivery_changed from WhatsApp receipts / portal read / reply, and the GET backfill (no
 * internal notes, no access cards). WhatsApp runs against a fake Graph API: nothing leaves the machine.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  aiCoordinationProposalsTable, directAssignmentsTable, directCaseEventsTable, directCasesTable, directClientOrganizationsTable, directClientOrgPropertiesTable,
  directClientOrgProvidersTable, jobMessagesTable, luchaPropertiesTable, orgAccountsTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { issueOrgKey, signOrgRequest } from "../lib/orgApi.js";
import { syncCase } from "../lib/orgCaseSync.js";
import { signToken } from "../lib/auth.js";
import { setCasePhotoFetcherForTests } from "../lib/orgCases.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { setWhatsappFetch } from "../lib/whatsapp/cloudApi.js";
import { resetWhatsappConfigCache } from "../lib/whatsapp/config.js";
import { handleHasiPayload } from "../lib/whatsapp/bot/index.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `oam-org-${tag}`, OTHER = `oam-other-${tag}`, HOME = `oam-home-${tag}`, HOME2 = `oam-home2-${tag}`;
const EXT = `7c3d5e91-${tag}`, EXT2 = `2b8f9a60-${tag}`, PROV = `oam-prov-${tag}`;
const PROV_EMAIL = `${PROV}@test.invalid`, PROV_WA = "2975550188";
const ORG_USER = `oam-user-${tag}`;
const CODE = `KB-${tag}`, SECRET_NOTE = `INTERNAL-${tag}`;
const STAFF_PHONE = "+297 555 0123", STAFF_MAIL = `pam-${tag}@lucha.test`;
const MEDIA_HOST = "media.lucha.test";
let apiKey = "", sign = { id: "", secret: "" }, otherKey = "", otherSign = { id: "", secret: "" };
let n = 0, waSeq = 0;
const bodies: string[] = [];
const sent: { to: string; body: Record<string, any> }[] = [];
const WA_ENV = ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_FRONT_DOOR_SERVICES", "LUCHA_MEDIA_HOSTS"];
const savedEnv: Record<string, string | undefined> = {};

type Method = "get" | "post" | "put";
async function call(method: Method, path: string, body?: unknown, who: "lucha" | "other" = "lucha") {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const s = who === "lucha" ? sign : otherSign;
  const idem = method === "get" ? undefined : `m-${tag}-${++n}`;
  const h = signOrgRequest({ secret: s.secret, keyId: s.id, method, pathWithQuery: path, idempotencyKey: idem, body: raw });
  let r = request(app)[method](path).set("Authorization", `Bearer ${who === "lucha" ? apiKey : otherKey}`).set(h);
  if (raw) r = r.set("Content-Type", "application/json").send(raw);
  const res = await r;
  bodies.push(JSON.stringify(res.body ?? null));
  return res;
}

const pam = { kind: "staff", luchaUserId: "u-pam", displayName: "Pam" };
const STAFF = [
  { luchaUserId: "u-pam", name: "Pam", phone: "+2975550131", role: "property_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
  { luchaUserId: "u-otto", name: "Otto", phone: "+2975550132", role: "property_manager", homes: [EXT2], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
];

/** Meta's Graph API, faked: every send is recorded and gets a wamid. */
async function fakeGraph(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (url.includes("graph.facebook.com") && url.endsWith("/messages")) {
    const body = JSON.parse(String(init.body)) as Record<string, any>;
    if (body.status === "read") return new Response("{}", { status: 200 });
    sent.push({ to: String(body.to), body });
    return new Response(JSON.stringify({ messages: [{ id: `wamid.oam.${tag}.${++waSeq}` }] }), { status: 200 });
  }
  if (url.includes("graph.facebook.com") && url.endsWith("/media")) return new Response(JSON.stringify({ id: `media-${tag}` }), { status: 200 });
  return new Response("not faked", { status: 599 });
}
const waText = (b: Record<string, any>) => (b.type === "text" ? String(b.text.body) : JSON.stringify(b));

async function newCase(over: Record<string, unknown> = {}) {
  const r = await call("post", "/api/v1/org/cases", {
    luchaCaseId: `wo-${tag}-${++n}`, luchaPropertyId: EXT, propertyName: "x", title: "AC not cooling", description: "Bedroom AC blows warm air",
    trade: "ac", area: "noord", urgency: "priority", reportedAt: "2026-11-16T09:00:00-04:00", preferredProviderId: PROV,
    createdBy: { luchaUserId: "u-pam", displayName: "Pam" }, ...over,
  });
  expect(r.status).toBe(201);
  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, r.body.caseId));
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, c.id));
  return { c, a };
}
const accept = (id: string) => db.update(directAssignmentsTable).set({ status: "accepted", assignedProviderId: PROV }).where(eq(directAssignmentsTable.id, id));
const fresh = async (id: string) => (await db.select().from(directCasesTable).where(eq(directCasesTable.id, id)))[0];
const events = async (caseId: string) => db.select().from(directCaseEventsTable).where(eq(directCaseEventsTable.caseId, caseId)).orderBy(directCaseEventsTable.sequence);
const ofType = async (caseId: string, type: string) => (await events(caseId)).filter((e) => e.type === type);
const msgRow = async (id: string) => (await db.select().from(jobMessagesTable).where(eq(jobMessagesTable.id, id)))[0];
const convOf = async (visitId: string) => (await pool.query("SELECT id FROM job_conversations WHERE direct_assignment_id = $1", [visitId])).rows[0]?.id as string;
const waRows = async (jobMessageId: string) => (await pool.query("SELECT wamid, status, msg_type FROM wa_messages WHERE job_message_id = $1", [jobMessageId])).rows as { wamid: string; status: string; msg_type: string }[];
const provider = () => ({ authorization: `Bearer ${signToken({ sub: PROV, role: "provider", email: PROV_EMAIL, providerId: PROV }, 300)}` });
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 50));
  }
}
const receipt = (wamid: string, status: string) => handleHasiPayload({ entry: [{ changes: [{ value: { statuses: [{ id: wamid, status }] } }] }] } as never);

describe("org API: Provider conversation", () => {
  beforeAll(async () => {
    for (const k of WA_ENV) savedEnv[k] = process.env[k];
    Object.assign(process.env, {
      WHATSAPP_ACCESS_TOKEN: "test-token", WHATSAPP_PHONE_NUMBER_ID: "100200399", WHATSAPP_APP_SECRET: "oam-secret",
      WHATSAPP_VERIFY_TOKEN: "verify-me", WHATSAPP_FRONT_DOOR_SERVICES: "", LUCHA_MEDIA_HOSTS: MEDIA_HOST,
    });
    resetWhatsappConfigCache();
    setWhatsappFetch(fakeGraph as typeof fetch);

    await db.insert(directClientOrganizationsTable).values([
      { id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid` },
      { id: OTHER, name: "Other Test", financeEmail: `${OTHER}@test.invalid` },
    ]);
    await db.insert(luchaPropertiesTable).values([
      { id: HOME, name: "Safir 4", address: "Safir 4", createdBy: "test" },
      { id: HOME2, name: "Gold Coast 12", address: "Gold Coast 12", createdBy: "test" },
    ]);
    await db.insert(directClientOrgPropertiesTable).values([
      { id: `oam-rel1-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true, externalPropertyId: EXT },
      { id: `oam-rel2-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME2, enabled: true, externalPropertyId: EXT2 },
    ]);
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL WHERE regexp_replace(whatsapp, '\\D', '', 'g') = $1", [PROV_WA]);
    await db.insert(providerProfilesTable).values({ id: PROV, displayName: "Cool Air", email: PROV_EMAIL, whatsapp: "+297 555 0188", status: "active", hasDirectApproved: true });
    await db.insert(directClientOrgProvidersTable).values({ id: `oam-op-${tag}`, clientOrgId: ORG, providerId: PROV, enabled: true });
    await db.insert(orgAccountsTable).values({ id: ORG_USER, orgId: ORG, email: `${ORG_USER}@test.invalid`, name: "Lisa Front Desk", passwordHash: "x" } as never);
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [PROV_WA]);
    await pool.query("INSERT INTO wa_contacts (wa_id, provider_id, language, last_inbound_at) VALUES ($1, $2, 'en', now())", [PROV_WA, PROV]);
    apiKey = (await issueOrgKey(ORG, "api_key", "test")).secret;
    const s = await issueOrgKey(ORG, "lucha_signing", "test"); sign = { id: s.id, secret: s.secret };
    otherKey = (await issueOrgKey(OTHER, "api_key", "test")).secret;
    const os = await issueOrgKey(OTHER, "lucha_signing", "test"); otherSign = { id: os.id, secret: os.secret };
    expect((await call("put", "/api/v1/org/staff", { version: 1, staff: STAFF })).status).toBe(200);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    setCasePhotoFetcherForTests();
    setWhatsappFetch(null);
    for (const k of WA_ENV) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
    resetWhatsappConfigCache();
    const orgs = [ORG, OTHER];
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(inArray(directAssignmentsTable.clientOrgId, orgs))).map((r) => r.id);
    const cases = (await db.select({ id: directCasesTable.id }).from(directCasesTable).where(inArray(directCasesTable.orgId, orgs))).map((r) => r.id);
    const convs = jobs.length ? (await pool.query("SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs])).rows.map((r) => r.id as string) : [];
    const msgs = convs.length ? (await pool.query("SELECT id FROM job_messages WHERE conversation_id = ANY($1)", [convs])).rows.map((r) => r.id as string) : [];
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [[...jobs, ...cases, ...convs, ...msgs].map((j) => `%${j}%`)]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE recipient_id = ANY($1)", [[PROV, ORG_USER]]).catch(() => {});
    await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [PROV_WA]).catch(() => {});
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [PROV_WA]).catch(() => {});
    await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [PROV_WA]).catch(() => {});
    await pool.query("DELETE FROM direct_case_staff_actions WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    if (jobs.length) {
      await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
      for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_assignment_invites"]) {
        await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      }
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    await pool.query("DELETE FROM ai_coordination_proposals WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    for (const t of ["direct_cases", "org_staff_members", "org_idempotency_keys", "org_request_signatures", "org_api_keys"]) {
      await pool.query(`DELETE FROM ${t} WHERE org_id = ANY($1)`, [orgs]).catch(() => {});
    }
    await db.delete(orgAccountsTable).where(eq(orgAccountsTable.id, ORG_USER)).catch(() => {});
    await db.delete(directClientOrgProvidersTable).where(eq(directClientOrgProvidersTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(inArray(directClientOrgPropertiesTable.clientOrgId, orgs)).catch(() => {});
    await db.delete(luchaPropertiesTable).where(inArray(luchaPropertiesTable.id, [HOME, HOME2])).catch(() => {});
    await db.delete(providerProfilesTable).where(eq(providerProfilesTable.id, PROV)).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, orgs)).catch(() => {});
  });

  it("staff message: in the visit's job chat as '<name> · Lucha', contact details hidden from the provider (portal and WhatsApp), original kept for Hasi", async () => {
    const { c, a } = await newCase();
    await accept(a.id);
    sent.length = 0;
    const r = await call("post", `/api/v1/org/cases/${c.id}/messages`, {
      text: `Guests leave at 10. If the gate is stuck call me on ${STAFF_PHONE} or ${STAFF_MAIL}`, subject: "arrival", author: pam,
    });
    expect(r.status).toBe(201);
    const m = r.body;
    expect(m).toMatchObject({ author: { kind: "staff", displayName: "Pam", luchaUserId: "u-pam" }, subject: "arrival", attachments: [] });
    expect(["queued", "sent"]).toContain(m.delivery);
    expect(m.text).toContain("Guests leave at 10.");
    expect(m.text).toContain("[🔒 tel.]");
    expect(m.text).not.toContain("555 0123");
    expect(m.text).not.toContain(STAFF_MAIL);

    // Stored in the visit's chat like an organization message; the original only in Hasi's internal note.
    const row = await msgRow(m.messageId);
    expect(row).toMatchObject({ senderType: "org_user", messageType: "text", conversationId: await convOf(a.id) });
    expect(row.orgMeta).toMatchObject({ source: "org_api", caseId: c.id, kind: "staff", label: "Pam · Lucha", luchaUserId: "u-pam", subject: "arrival" });
    expect(row.body).not.toContain("555 0123");
    const note = (await pool.query("SELECT body, message_type FROM job_messages WHERE client_message_id = $1", [`hidden:${m.messageId}`])).rows[0];
    expect(note.message_type).toBe("internal_note");
    expect(note.body).toContain(STAFF_PHONE);

    // The provider sees it in the portal chat with the label, without the contact details.
    const seen = await request(app).get(`/api/jobs/${row.conversationId}/messages`).set(provider());
    expect(seen.status).toBe(200);
    const mine = (seen.body.messages ?? seen.body).find((x: any) => x.id === m.messageId);
    expect(mine).toMatchObject({ senderType: "org_user", senderLabel: "Pam · Lucha" });
    expect(JSON.stringify(seen.body)).not.toMatch(/555 ?0123|lucha\.test|internal_note|u-pam/);

    // …and on WhatsApp through the existing chat mirror (fake Graph API), labelled, masked.
    const wa = await waitFor(async () => sent.find((s) => s.to === PROV_WA && waText(s.body).includes("Guests leave at 10")));
    expect(waText(wa.body)).toContain("Pam · Lucha");
    expect(waText(wa.body)).not.toMatch(/555 ?0123|lucha\.test/);
    const logged = await waitFor(async () => (await waRows(m.messageId)).find((x) => x.status === "sent"));
    expect(logged.wamid).toBeTruthy();
    // A portal notification for the provider, as for any chat message.
    await waitFor(async () => (await pool.query("SELECT 1 FROM notifications WHERE recipient_id = $1 AND event_key LIKE $2", [PROV, `chat_msg:${m.messageId}:%`])).rowCount === 1);

    // message.created once (sync after it does not repeat it).
    await syncCase(await fresh(c.id));
    await syncCase(await fresh(c.id));
    const created = await ofType(c.id, "message.created");
    expect(created.map((e) => (e.data as any).messageId)).toEqual([m.messageId]);
    expect(created[0]).toMatchObject({ actorKind: "staff", actorId: "u-pam" });
    expect((created[0].data as any).text).not.toContain("555 0123");
  });

  it("Lucha's AI writes as 'Lucha' (author kind ai, proposalId kept for Hasi), only through a proposal a person approved", async () => {
    const { c, a } = await newCase();
    await accept(a.id);
    await db.update(directClientOrganizationsTable).set({ aiCoordinationMode: "supervised" }).where(eq(directClientOrganizationsTable.id, ORG));
    sent.length = 0;
    const body = { text: "Please send a photo of the outdoor unit when you arrive.", subject: "evidence", author: { kind: "ai", proposalId: `prp-${tag}` } };
    // No such proposal for this case: refused, nothing sent (supervised mode cannot be bypassed).
    const none = await call("post", `/api/v1/org/cases/${c.id}/messages`, body);
    expect([none.status, none.body.error]).toEqual([403, "forbidden"]);
    await db.insert(aiCoordinationProposalsTable).values({
      id: `oam-acp-${tag}`, orgId: ORG, caseId: c.id, proposalId: `prp-${tag}`, action: "message_provider",
      params: { text: body.text }, status: "applied", decision: "approve", decidedByLuchaUserId: "u-pam", decidedByName: "Pam",
    });
    const r = await call("post", `/api/v1/org/cases/${c.id}/messages`, body);
    expect(r.status).toBe(201);
    expect(r.body.author).toEqual({ kind: "ai", displayName: "Lucha" });
    expect(r.body.subject).toBe("evidence");
    expect((await msgRow(r.body.messageId)).orgMeta).toMatchObject({ kind: "ai", label: "Lucha", proposalId: `prp-${tag}` });
    const wa = await waitFor(async () => sent.find((s) => s.to === PROV_WA && waText(s.body).includes("outdoor unit")));
    expect(waText(wa.body)).toContain("*Lucha ·");
    const [e] = await ofType(c.id, "message.created");
    expect(e).toMatchObject({ actorKind: "ai", actorId: `prp-${tag}` });
  });

  it("refusals: staff not listed or home out of scope 403, other organization 404, no provider yet 409, bad body 400, documents and foreign links 422", async () => {
    const { c, a } = await newCase();
    const send = (body: Record<string, unknown>, who: "lucha" | "other" = "lucha") => call("post", `/api/v1/org/cases/${c.id}/messages`, { text: "Hello", author: pam, ...body }, who);
    // Draft visit (offered to nobody yet): no provider to write to.
    const none = await send({});
    expect([none.status, none.body.error]).toEqual([409, "conflict"]);
    await accept(a.id);
    expect((await send({ author: { kind: "staff", luchaUserId: "u-ghost", displayName: "Ghost" } })).status).toBe(403);
    const otto = await send({ author: { kind: "staff", luchaUserId: "u-otto", displayName: "Otto" } });
    expect([otto.status, otto.body.error]).toEqual([403, "forbidden"]);
    expect((await send({}, "other")).status).toBe(404);
    expect((await send({ author: { kind: "robot" } })).status).toBe(400);
    expect((await send({ subject: "gossip" })).status).toBe(400);
    expect((await send({ text: "x".repeat(4001) })).status).toBe(400);
    expect((await send({ text: "  " })).status).toBe(400);
    expect((await send({ attachments: [{ url: `https://${MEDIA_HOST}/a.pdf`, mediaType: "document" }] })).body.error).toBe("rule");
    const foreign = await send({ attachments: [{ url: "https://evil.example/a.jpg", mediaType: "photo" }] });
    expect([foreign.status, foreign.body.error]).toEqual([422, "rule"]);
    // Nothing was sent by any refused call.
    expect(await ofType(c.id, "message.created")).toHaveLength(0);
    // A cancelled case: closed.
    expect((await call("post", `/api/v1/org/cases/${c.id}/cancel`, { reason: "Owner fixed it", actor: { luchaUserId: "u-pam", displayName: "Pam" } })).status).toBe(200);
    const closed = await send({});
    expect([closed.status, closed.body.error]).toEqual([409, "case_closed"]);
  });

  it("rate limit: 60 Lucha messages per case per hour, then 429 with Retry-After", async () => {
    const { c, a } = await newCase();
    await accept(a.id);
    expect((await call("post", `/api/v1/org/cases/${c.id}/messages`, { text: "First", author: pam })).status).toBe(201);
    const conv = await convOf(a.id);
    await db.insert(jobMessagesTable).values(Array.from({ length: 59 }, (_, i) => ({
      id: `oam-rl-${tag}-${i}`, conversationId: conv, senderType: "org_user", body: `m${i}`, orgMeta: { source: "org_api", caseId: c.id, kind: "ai", label: "Lucha", displayName: "Lucha" },
    })));
    const r = await call("post", `/api/v1/org/cases/${c.id}/messages`, { text: "One too many", author: pam });
    expect([r.status, r.body.error]).toEqual([429, "rate_limited"]);
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("attachments: Lucha's photo is copied at once and shown to Lucha as a short link", async () => {
    const { c, a } = await newCase();
    await accept(a.id);
    setCasePhotoFetcherForTests(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg", "content-length": "3" } }));
    const save = vi.spyOn(ObjectStorageService.prototype, "saveBufferAsPrivateObject").mockImplementation(async (_b, sub) => `/objects/${sub}`);
    vi.spyOn(ObjectStorageService.prototype, "getSignedDownloadURL").mockResolvedValue("https://storage.example/signed-photo");
    vi.spyOn(ObjectStorageService.prototype, "getObjectEntityFile").mockRejectedValue(new Error("no storage in tests"));
    const r = await call("post", `/api/v1/org/cases/${c.id}/messages`, {
      text: "This is the unit", attachments: [{ url: `https://${MEDIA_HOST}/signed/unit.jpg?sig=1`, mediaType: "photo" }], author: pam,
    });
    expect(r.status).toBe(201);
    expect(save).toHaveBeenCalledTimes(1);
    expect(String(save.mock.calls[0][1])).toMatch(new RegExp(`^org-messages/${c.id}/[0-9a-f]+\\.jpg$`));
    expect(r.body.attachments).toEqual([{ url: "https://storage.example/signed-photo", mediaType: "photo" }]);
    const att = (await pool.query("SELECT storage_key, media_type FROM job_message_attachments WHERE message_id = $1", [r.body.messageId])).rows[0];
    expect(att).toMatchObject({ media_type: "image/jpeg" });
    expect(att.storage_key).toMatch(/^\/objects\/org-messages\//);
    // A download that fails is retryable (503, not stored for the Idempotency-Key).
    setCasePhotoFetcherForTests(async () => { throw new Error("network down"); });
    const down = await call("post", `/api/v1/org/cases/${c.id}/messages`, { text: "x", attachments: [{ url: `https://${MEDIA_HOST}/b.jpg` }], author: pam });
    expect([down.status, down.body.error]).toEqual([503, "unavailable"]);
    vi.restoreAllMocks();
    setCasePhotoFetcherForTests();
  });

  it("provider replies (portal, WhatsApp or older unmasked rows) reach Lucha masked, as message.created once each, in order; delivery follows receipts, reading and the reply", async () => {
    const { c, a } = await newCase();
    await accept(a.id);
    const r = await call("post", `/api/v1/org/cases/${c.id}/messages`, { text: "When can you come?", subject: "schedule", author: pam });
    const mine = r.body.messageId as string;
    const conv = await convOf(a.id);
    const { wamid } = await waitFor(async () => (await waRows(mine)).find((x) => x.status === "sent"));
    await syncCase(await fresh(c.id));
    expect((await msgRow(mine)).orgMeta).toMatchObject({ delivery: "sent" });

    // WhatsApp receipts through the existing status webhook handler.
    await receipt(wamid, "delivered");
    await syncCase(await fresh(c.id));
    await receipt(wamid, "read");
    await syncCase(await fresh(c.id));
    await syncCase(await fresh(c.id));

    // The provider answers in the portal chat (masked by the chat itself) …
    const reply = await request(app).post(`/api/jobs/${conv}/messages`).set(provider()).send({ body: `Tomorrow 9am. Call me on 564-3480 or ${PROV_EMAIL}` });
    expect(reply.status).toBe(201);
    // … and an older path stored a raw number: Lucha still never sees it.
    await db.insert(jobMessagesTable).values({ id: `oam-raw-${tag}`, conversationId: conv, senderType: "provider", senderUserId: PROV, body: "Or WhatsApp me at wa.me/2975550188 / +297 555 0188" });
    // Hasi's internal note and an access card: never shown to Lucha.
    await db.insert(jobMessagesTable).values([
      { id: `oam-note-${tag}`, conversationId: conv, senderType: "admin", messageType: "internal_note", body: SECRET_NOTE },
      { id: `oam-card-${tag}`, conversationId: conv, senderType: "admin", messageType: "property_access", body: JSON.stringify({ grantId: "g", accessInstructions: CODE }) },
    ]);
    await syncCase(await fresh(c.id));
    await syncCase(await fresh(c.id));

    const evs = await events(c.id);
    const created = evs.filter((e) => e.type === "message.created");
    expect(created.map((e) => (e.data as any).messageId)).toEqual([mine, reply.body.id, `oam-raw-${tag}`]);
    expect(created.map((e) => (e.data as any).author.kind)).toEqual(["staff", "provider", "provider"]);
    expect((created[1].data as any)).toMatchObject({ author: { kind: "provider", displayName: "Cool Air" }, delivery: "delivered" });
    // "sent" too when the WhatsApp copy left after message.created was recorded (queued at that moment).
    const changes = evs.filter((e) => e.type === "message.delivery_changed").map((e) => (e.data as any).delivery);
    expect(changes.filter((d) => d !== "sent")).toEqual(["delivered", "read", "acknowledged"]);
    expect(changes.length).toBeLessThanOrEqual(4);
    // Sequence order: each change after the message it is about; sequences strictly increasing.
    const seqs = evs.map((e) => e.sequence);
    expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
    expect(evs.findIndex((e) => e.type === "message.delivery_changed")).toBeGreaterThan(evs.findIndex((e) => e.type === "message.created"));
    const lucha = JSON.stringify(evs.map((e) => e.data));
    expect(lucha).not.toMatch(/564-?3480|5550188|555 0188|wa\.me|oam-prov-.*@test\.invalid/);
    expect(lucha).not.toContain(SECRET_NOTE);
    expect(lucha).not.toContain(CODE);

    // Backfill: the same conversation, oldest first, masked, without notes or access cards; paged by `after`.
    const all = await call("get", `/api/v1/org/cases/${c.id}/messages`);
    expect(all.status).toBe(200);
    const ids = all.body.messages.map((x: any) => x.messageId);
    expect(ids).toEqual([mine, reply.body.id, `oam-raw-${tag}`]);
    expect(all.body.messages[0]).toMatchObject({ author: { kind: "staff", displayName: "Pam", luchaUserId: "u-pam" }, subject: "schedule", delivery: "acknowledged" });
    const text = JSON.stringify(all.body);
    expect(text).toContain("Tomorrow 9am.");
    expect(text).not.toMatch(/564-?3480|5550188|555 0188|wa\.me/);
    expect(text).not.toContain(PROV_EMAIL);
    expect(text).not.toContain(SECRET_NOTE);
    expect(text).not.toContain(CODE);
    expect(text).not.toContain("Contact details were hidden");
    const page = await call("get", `/api/v1/org/cases/${c.id}/messages?after=${encodeURIComponent(mine)}`);
    expect(page.body.messages.map((x: any) => x.messageId)).toEqual([reply.body.id, `oam-raw-${tag}`]);
    expect((await call("get", `/api/v1/org/cases/${c.id}/messages?after=${encodeURIComponent(`oam-note-${tag}`)}`)).status).toBe(400);
    expect((await call("get", `/api/v1/org/cases/${c.id}/messages`, undefined, "other")).status).toBe(404);
  });

  it("WhatsApp window closed: the provider gets the 'new message' template, the message stays queued until the provider reads it", async () => {
    const { c, a } = await newCase();
    await accept(a.id);
    await pool.query("UPDATE wa_contacts SET last_inbound_at = now() - interval '30 hours' WHERE wa_id = $1", [PROV_WA]);
    sent.length = 0;
    const r = await call("post", `/api/v1/org/cases/${c.id}/messages`, { text: "Are you still coming today?", subject: "arrival", author: pam });
    expect(r.status).toBe(201);
    expect(r.body.delivery).toBe("queued");
    await waitFor(async () => sent.find((s) => s.to === PROV_WA && s.body.type === "template"));
    expect(sent.some((s) => s.to === PROV_WA && waText(s.body).includes("still coming"))).toBe(false);
    await syncCase(await fresh(c.id));
    expect(await ofType(c.id, "message.delivery_changed")).toHaveLength(0);
    // The provider opens the chat in the portal: read.
    await pool.query("UPDATE job_conversation_participants SET last_read_at = now() WHERE conversation_id = $1 AND participant_type = 'provider'", [await convOf(a.id)]);
    await syncCase(await fresh(c.id));
    expect((await ofType(c.id, "message.delivery_changed")).map((e) => e.data)).toEqual([{ messageId: r.body.messageId, delivery: "read" }]);
    await pool.query("UPDATE wa_contacts SET last_inbound_at = now() WHERE wa_id = $1", [PROV_WA]);
  });

  it("the coordinator context shows the same Message (label, subject, delivery)", async () => {
    const { c, a } = await newCase();
    await accept(a.id);
    const r = await call("post", `/api/v1/org/cases/${c.id}/messages`, { text: "Please confirm the time.", subject: "schedule", author: pam });
    const ctx = await call("get", `/api/v1/org/cases/${c.id}/context`);
    expect(ctx.status).toBe(200);
    expect(ctx.body.messages).toEqual([expect.objectContaining({ messageId: r.body.messageId, author: { kind: "staff", displayName: "Pam", luchaUserId: "u-pam" }, subject: "schedule" })]);
  });

  it("no response to Lucha carries the provider's phone or email, an access code, an internal note or the original of a hidden message", () => {
    const all = bodies.join("\n");
    expect(all).not.toContain(PROV_EMAIL);
    expect(all).not.toMatch(/5550188|555 0188|564-?3480/);
    expect(all).not.toContain(CODE);
    expect(all).not.toContain(SECRET_NOTE);
    expect(all).not.toContain(STAFF_MAIL);
    expect(all).not.toContain("Contact details were hidden");
  });
});
