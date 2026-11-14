/**
 * WhatsApp channel, phases 0-1: front door + customer intake.
 *
 * Plays whole conversations against the real API on a random port and the test database.
 * Meta's Graph API and Aruba Theory are faked; nothing leaves the machine.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import crypto from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { eq, inArray, like } from "drizzle-orm";
import { db, pool, customerRequestsTable, waContactsTable, waMessagesTable, mediaUploadTokensTable } from "@workspace/db";
import app from "../app.js";
import { ensureWhatsappTables } from "../lib/whatsapp/migrate.js";
import { resetWhatsappConfigCache } from "../lib/whatsapp/config.js";
import { setWhatsappFetch } from "../lib/whatsapp/cloudApi.js";
import { setInternalApiBase } from "../lib/whatsapp/internalApi.js";
import { deliverNow, resetFrontDoor } from "../lib/whatsapp/service.js";

const SECRET = "wa-test-secret";
const PNID = "100200300";
const AT_URL = "https://at.test/api/whatsapp/webhook";
const realFetch = globalThis.fetch;

// Test numbers only (2975550xxx), never real people.
const CUSTOMER = "2975550101";
const LEARNER = "2975550102";
const DUP = "2975550103";
const ALL = [CUSTOMER, LEARNER, DUP, "2975550104"];

type Sent = { to: string; body: Record<string, unknown> };
let sent: Sent[] = [];
let atDeliveries: Array<{ body: string; signature: string | null }> = [];
let server: Server;
let base = "";
let seq = 0;

function fakeFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (url.startsWith(base)) return realFetch(input, init);
  if (url.includes("graph.facebook.com") && url.endsWith("/messages")) {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    if (body["status"] === "read") return Promise.resolve(new Response("{}", { status: 200 }));
    sent.push({ to: String(body["to"]), body });
    return Promise.resolve(new Response(JSON.stringify({ messages: [{ id: `wamid.out.${++seq}` }] }), { status: 200 }));
  }
  if (url.startsWith("https://at.test/claim")) {
    const wa = new URL(url).searchParams.get("wa_id");
    return Promise.resolve(new Response(JSON.stringify({ claimed: wa === LEARNER }), { status: 200 }));
  }
  if (url.startsWith(AT_URL)) {
    const h = new Headers(init.headers);
    atDeliveries.push({ body: String(init.body), signature: h.get("x-hub-signature-256") });
    return Promise.resolve(new Response("ok", { status: 200 }));
  }
  return Promise.resolve(new Response("not faked", { status: 599 }));
}

function signed(payload: object): { raw: string; sig: string } {
  const raw = JSON.stringify(payload);
  return { raw, sig: "sha256=" + crypto.createHmac("sha256", SECRET).update(raw).digest("hex") };
}

function inbound(from: string, msg: Record<string, unknown>, name = "Maria Test") {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { phone_number_id: PNID },
      contacts: [{ wa_id: from, profile: { name } }],
      messages: [{ from, id: `wamid.in.${++seq}.${crypto.randomUUID().slice(0, 6)}`, timestamp: "1", ...msg }],
    } }] }],
  };
}

async function post(payload: object) {
  const { raw, sig } = signed(payload);
  const res = await request(app).post("/api/whatsapp/webhook").set("content-type", "application/json").set("x-hub-signature-256", sig).send(raw);
  await deliverNow();
  return res;
}
const say = (from: string, body: string) => post(inbound(from, { type: "text", text: { body } }));
const tap = (from: string, id: string, title = "x") => post(inbound(from, { type: "interactive", interactive: { type: "button_reply", button_reply: { id, title } } }));
const pick = (from: string, id: string, title = "x") => post(inbound(from, { type: "interactive", interactive: { type: "list_reply", list_reply: { id, title } } }));

function lastTo(waId: string): Record<string, unknown> {
  const mine = sent.filter((s) => s.to === waId);
  expect(mine.length, `no message sent to ${waId}`).toBeGreaterThan(0);
  return mine[mine.length - 1].body;
}
function textOf(b: Record<string, unknown>): string {
  if (b["type"] === "text") return String((b["text"] as { body: string }).body);
  const i = b["interactive"] as { body: { text: string } } | undefined;
  return i?.body?.text ?? "";
}
function buttonIds(b: Record<string, unknown>): string[] {
  const i = b["interactive"] as { type: string; action: { buttons?: Array<{ reply: { id: string } }>; sections?: Array<{ rows: Array<{ id: string }> }> } };
  if (!i) return [];
  if (i.type === "button") return i.action.buttons!.map((x) => x.reply.id);
  return i.action.sections!.flatMap((s) => s.rows.map((r) => r.id));
}

function configure(withAt: boolean) {
  process.env["WHATSAPP_ACCESS_TOKEN"] = "test-token";
  process.env["WHATSAPP_PHONE_NUMBER_ID"] = PNID;
  process.env["WHATSAPP_APP_SECRET"] = SECRET;
  process.env["WHATSAPP_VERIFY_TOKEN"] = "verify-me";
  process.env["WHATSAPP_FRONT_DOOR_SERVICES"] = withAt
    ? JSON.stringify([{ id: "aruba-theory", label: "Driving theory exam", webhookUrl: AT_URL, claimUrl: "https://at.test/claim", contains: ["ArubaTheory PRO"] }])
    : "";
  resetWhatsappConfigCache();
  resetFrontDoor();
}

async function cleanup() {
  await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = ANY($1)", [ALL]);
  await pool.query("DELETE FROM wa_router_menus WHERE wa_id = ANY($1)", [ALL]);
  await pool.query("DELETE FROM wa_router_held WHERE wa_id = ANY($1)", [ALL]);
  await pool.query("DELETE FROM wa_router_outbox WHERE delivered_at IS NULL");
  await db.delete(waMessagesTable).where(inArray(waMessagesTable.waId, ALL));
  await db.delete(waContactsTable).where(inArray(waContactsTable.waId, ALL));
  // Requests from earlier runs can't always be deleted (other rows point to them); closing them
  // stops Hasi from "knowing" the test numbers, so every run starts as a stranger.
  await pool.query(
    "UPDATE customer_requests SET status = 'cancelled' WHERE regexp_replace(whatsapp, '\\D', '', 'g') = ANY($1) AND status <> 'cancelled'",
    [ALL],
  );
}

beforeAll(async () => {
  await ensureWhatsappTables();
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  setInternalApiBase(base);
  setWhatsappFetch(fakeFetch as typeof fetch);
  await cleanup();
});

beforeEach(() => { sent = []; atDeliveries = []; configure(true); });

afterAll(async () => {
  await cleanup();
  await db.delete(customerRequestsTable).where(like(customerRequestsTable.email, "wa-intake-%@example.invalid")).catch(() => {});
  setWhatsappFetch(null);
  setInternalApiBase(null);
  for (const k of ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_FRONT_DOOR_SERVICES"]) delete process.env[k];
  resetWhatsappConfigCache();
  await new Promise((r) => server.close(r));
  await pool.end();
});

describe("WhatsApp webhook", () => {
  it("answers Meta's handshake only with the right token", async () => {
    const ok = await request(app).get("/api/whatsapp/webhook").query({ "hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "42" });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe("42");
    const bad = await request(app).get("/api/whatsapp/webhook").query({ "hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "42" });
    expect(bad.status).toBe(403);
  });

  it("refuses unsigned or wrongly signed messages", async () => {
    const raw = JSON.stringify(inbound(DUP, { type: "text", text: { body: "hi" } }));
    const res = await request(app).post("/api/whatsapp/webhook").set("content-type", "application/json").set("x-hub-signature-256", "sha256=" + "0".repeat(64)).send(raw);
    expect(res.status).toBe(401);
  });

  it("is switched off without settings", async () => {
    delete process.env["WHATSAPP_ACCESS_TOKEN"];
    resetWhatsappConfigCache();
    const res = await request(app).get("/api/whatsapp/webhook").query({ "hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "1" });
    expect(res.status).toBe(503);
  });
});

describe("Front door on the shared number", () => {
  it("sends a known learner straight to Aruba Theory, re-signed", async () => {
    await say(LEARNER, "When is my exam?");
    expect(atDeliveries).toHaveLength(1);
    const d = atDeliveries[0];
    expect(d.signature).toBe("sha256=" + crypto.createHmac("sha256", SECRET).update(d.body).digest("hex"));
    expect(sent.filter((s) => s.to === LEARNER)).toHaveLength(0);
  });

  it("handles a retried webhook only once", async () => {
    configure(false);
    const payload = inbound(DUP, { type: "text", text: { body: "Hello" } });
    await post(payload);
    const first = sent.length;
    await post(payload);
    expect(sent.length).toBe(first);
    const rows = await db.select().from(waMessagesTable).where(eq(waMessagesTable.waId, DUP));
    expect(rows.filter((r) => r.direction === "in")).toHaveLength(1);
  });
});

describe("Customer intake", () => {
  it("takes a Spanish-speaking stranger from the menu to a real request", async () => {
    // 1. Unknown number: the front door asks which service, and holds the message.
    await say(CUSTOMER, "Hola, necesito ayuda con mi aire");
    expect(buttonIds(lastTo(CUSTOMER))).toEqual(["route:aruba-theory", "route:hasi"]);

    // 2. "Home repairs": the held message reaches Hasi, which answers in Spanish.
    await tap(CUSTOMER, "route:hasi", "Home repairs");
    expect(textOf(lastTo(CUSTOMER))).toContain("Hasi Aruba");
    expect(buttonIds(lastTo(CUSTOMER))).toEqual(["menu:new", "menu:mine", "menu:help"]);
    expect(atDeliveries).toHaveLength(0);

    await tap(CUSTOMER, "menu:new");
    expect(buttonIds(lastTo(CUSTOMER))).toContain("cat:cat-003");
    await pick(CUSTOMER, "cat:cat-003");
    expect(buttonIds(lastTo(CUSTOMER))).toContain("area:area-001");
    await pick(CUSTOMER, "area:area-001");
    expect(buttonIds(lastTo(CUSTOMER))).toEqual(["ac:1", "ac:2", "ac:3plus"]);
    await tap(CUSTOMER, "ac:2");
    expect(textOf(lastTo(CUSTOMER))).toMatch(/Describe/);

    await say(CUSTOMER, "ok");
    expect(textOf(lastTo(CUSTOMER))).toMatch(/detalle/);
    await say(CUSTOMER, "El aire del cuarto gotea agua y no enfría");
    expect(buttonIds(lastTo(CUSTOMER))).toEqual(["photos:done", "photos:skip"]);
    await tap(CUSTOMER, "photos:skip");
    expect(buttonIds(lastTo(CUSTOMER))).toEqual(["timing:urgent", "timing:week", "timing:flex"]);
    await tap(CUSTOMER, "timing:week");
    expect(buttonIds(lastTo(CUSTOMER))).toEqual(["insp:yes", "insp:no"]);
    await tap(CUSTOMER, "insp:yes");
    expect(buttonIds(lastTo(CUSTOMER))).toEqual(["name:profile"]);
    await tap(CUSTOMER, "name:profile");
    await say(CUSTOMER, "not-an-email");
    expect(textOf(lastTo(CUSTOMER))).toMatch(/correo/);
    const email = `wa-intake-${crypto.randomUUID().slice(0, 8)}@example.invalid`;
    await say(CUSTOMER, email);
    const summary = textOf(lastTo(CUSTOMER));
    expect(summary).toContain("Maria Test");
    expect(summary).toContain("/terms");
    expect(buttonIds(lastTo(CUSTOMER))).toEqual(["confirm:send", "confirm:restart", "confirm:cancel"]);

    await tap(CUSTOMER, "confirm:send");
    const done = textOf(lastTo(CUSTOMER));
    expect(done).toMatch(/HA-|Solicitud/);

    const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.email, email)).limit(1);
    expect(req).toBeTruthy();
    expect(req.whatsapp).toBe(`+${CUSTOMER}`);
    expect(req.categoryId).toBe("cat-003");
    expect(req.areaId).toBe("area-001");
    expect(req.numAcUnits).toBe(2);
    expect(req.preferredLanguage).toBe("es");
    expect(req.inspectionAccepted).toBe(true);
    expect(req.fullName).toBe("Maria Test");
    expect(done).toContain(req.requestNumber);

    // A second tap on "Send" must not create a second request.
    await tap(CUSTOMER, "confirm:send");
    const all = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.email, email));
    expect(all).toHaveLength(1);

    // "My requests" now lists it.
    await tap(CUSTOMER, "menu:mine");
    expect(textOf(lastTo(CUSTOMER))).toContain(req.requestNumber);
  });

  it("keeps photos for the request using the website's upload tokens", async () => {
    configure(false);
    const who = "2975550104";
    const uploads: string[] = [];
    setWhatsappFetch(((input: string | URL | Request, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/storage/uploads/request-url")) {
        const id = `tok-wa-${crypto.randomUUID().slice(0, 8)}`;
        uploads.push(id);
        return db.insert(mediaUploadTokensTable).values({ id, objectPath: `/objects/uploads/${id}`, contentType: "image/jpeg", sizeBytes: 3, expiresAt: new Date(Date.now() + 3600e3) })
          .then(() => new Response(JSON.stringify({ uploadURL: `https://storage.test/put/${id}`, uploadTokenId: id }), { status: 200 }));
      }
      if (url.startsWith("https://storage.test/put/")) return Promise.resolve(new Response("", { status: 200 }));
      if (url.includes("graph.facebook.com") && url.includes("/media-123")) {
        return Promise.resolve(new Response(JSON.stringify({ url: "https://lookaside.test/media-123", mime_type: "image/jpeg", file_size: 3 }), { status: 200 }));
      }
      if (url.startsWith("https://lookaside.test/")) return Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } }));
      return fakeFetch(input, init);
    }) as typeof fetch);
    try {
      await say(who, "Hi, I need help");
      await tap(who, "menu:new");
      await pick(who, "cat:cat-001");
      await pick(who, "area:area-001");
      await say(who, "Kitchen sink is leaking under the cabinet");
      await post(inbound(who, { type: "image", image: { id: "media-123", mime_type: "image/jpeg" } }));
      expect(textOf(lastTo(who))).toMatch(/\(1\)/);
      const contact = await db.select().from(waContactsTable).where(eq(waContactsTable.waId, who));
      const data = (contact[0].state as { data?: { uploadTokenIds?: string[] } }).data;
      expect(data?.uploadTokenIds).toEqual(uploads);
    } finally {
      setWhatsappFetch(fakeFetch as typeof fetch);
      await db.delete(mediaUploadTokensTable).where(inArray(mediaUploadTokensTable.id, uploads.length ? uploads : ["none"]));
    }
  });
});
