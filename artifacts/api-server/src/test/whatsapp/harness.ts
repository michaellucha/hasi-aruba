/**
 * Shared harness for the WhatsApp tests. All WhatsApp suites run in ONE test file
 * (whatsapp.test.ts) because they share the front door's delivery queue in the database:
 * two files in parallel would deliver each other's messages.
 *
 * The real API runs on a random port against the test database; Meta's Graph API, Aruba
 * Theory and object storage are faked. Nothing leaves the machine. Test numbers are 2975550xxx.
 */
import { expect } from "vitest";
import crypto from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import app from "../../app.js";
import { ensureWhatsappTables } from "../../lib/whatsapp/migrate.js";
import { resetWhatsappConfigCache } from "../../lib/whatsapp/config.js";
import { setWhatsappFetch } from "../../lib/whatsapp/cloudApi.js";
import { setInternalApiBase } from "../../lib/whatsapp/internalApi.js";
import { deliverNow, resetFrontDoor } from "../../lib/whatsapp/service.js";

export const SECRET = "wa-test-secret";
export const PNID = "100200300";
export const AT_URL = "https://at.test/api/whatsapp/webhook";
export const AT_LEARNER = "2975550102";
const realFetch = globalThis.fetch;

export type Sent = { to: string; body: Record<string, unknown> };
export const h = {
  sent: [] as Sent[],
  atDeliveries: [] as Array<{ body: string; signature: string | null }>,
  uploads: [] as string[],
  base: "",
  server: null as Server | null,
  seq: 0,
  /** Extra fakes a suite can add (return null to fall through). */
  extra: null as null | ((url: string, init: RequestInit) => Promise<Response> | null),
};

export function fakeFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const extra = h.extra?.(url, init);
  if (extra) return extra;
  if (url.startsWith(h.base)) return realFetch(input, init);
  if (url.includes("graph.facebook.com") && url.endsWith("/messages")) {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    if (body["status"] === "read") return Promise.resolve(new Response("{}", { status: 200 }));
    h.sent.push({ to: String(body["to"]), body });
    return Promise.resolve(new Response(JSON.stringify({ messages: [{ id: `wamid.out.${++h.seq}.${crypto.randomUUID().slice(0, 6)}` }] }), { status: 200 }));
  }
  if (url.includes("graph.facebook.com") && url.endsWith("/media")) {
    h.uploads.push(url);
    return Promise.resolve(new Response(JSON.stringify({ id: `media-up-${++h.seq}` }), { status: 200 }));
  }
  if (url.startsWith("https://at.test/claim")) {
    const wa = new URL(url).searchParams.get("wa_id");
    return Promise.resolve(new Response(JSON.stringify({ claimed: wa === AT_LEARNER }), { status: 200 }));
  }
  if (url.startsWith(AT_URL)) {
    const hd = new Headers(init.headers);
    h.atDeliveries.push({ body: String(init.body), signature: hd.get("x-hub-signature-256") });
    return Promise.resolve(new Response("ok", { status: 200 }));
  }
  return Promise.resolve(new Response("not faked", { status: 599 }));
}

export function configure(withAt: boolean) {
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

export async function startHarness() {
  await ensureWhatsappTables();
  h.server = app.listen(0);
  await new Promise((r) => h.server!.once("listening", r));
  h.base = `http://127.0.0.1:${(h.server.address() as AddressInfo).port}`;
  setInternalApiBase(h.base);
  setWhatsappFetch(fakeFetch as typeof fetch);
  configure(true);
}

export async function stopHarness() {
  setWhatsappFetch(null);
  setInternalApiBase(null);
  for (const k of ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_FRONT_DOOR_SERVICES"]) delete process.env[k];
  resetWhatsappConfigCache();
  if (h.server) await new Promise((r) => h.server!.close(r));
}

export function inbound(from: string, msg: Record<string, unknown>, name = "Maria Test") {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { phone_number_id: PNID },
      contacts: [{ wa_id: from, profile: { name } }],
      messages: [{ from, id: `wamid.in.${++h.seq}.${crypto.randomUUID().slice(0, 6)}`, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }],
    } }] }],
  };
}

export function sign(raw: string) { return "sha256=" + crypto.createHmac("sha256", SECRET).update(raw).digest("hex"); }

export async function post(payload: object) {
  const raw = JSON.stringify(payload);
  const res = await request(app).post("/api/whatsapp/webhook").set("content-type", "application/json").set("x-hub-signature-256", sign(raw)).send(raw);
  await deliverNow();
  return res;
}

export function person(from: string, name = "Maria Test") {
  return {
    say: (body: string) => post(inbound(from, { type: "text", text: { body } }, name)),
    tap: (id: string, title = "x") => post(inbound(from, { type: "interactive", interactive: { type: "button_reply", button_reply: { id, title } } }, name)),
    pick: (id: string, title = "x") => post(inbound(from, { type: "interactive", interactive: { type: "list_reply", list_reply: { id, title } } }, name)),
    send: (msg: Record<string, unknown>) => post(inbound(from, msg, name)),
    last: () => lastTo(from),
  };
}

export function lastTo(waId: string): Record<string, unknown> {
  const mine = h.sent.filter((s) => s.to === waId);
  expect(mine.length, `no message sent to ${waId}`).toBeGreaterThan(0);
  return mine[mine.length - 1].body;
}

export function textOf(b: Record<string, unknown>): string {
  if (b["type"] === "text") return String((b["text"] as { body: string }).body);
  const i = b["interactive"] as { body?: { text: string } } | undefined;
  return i?.body?.text ?? "";
}

export function buttonIds(b: Record<string, unknown>): string[] {
  const i = b["interactive"] as { type: string; action: { buttons?: Array<{ reply: { id: string } }>; sections?: Array<{ rows: Array<{ id: string }> }> } } | undefined;
  if (!i) return [];
  if (i.type === "button") return i.action.buttons!.map((x) => x.reply.id);
  return i.action.sections!.flatMap((s) => s.rows.map((r) => r.id));
}

export async function waitFor<T>(fn: () => T | undefined | null | false, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 50));
  }
}

export const uid = () => crypto.randomUUID().slice(0, 8);

export async function waitForAsync<T>(fn: () => Promise<T | undefined | null | false>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 50));
  }
}

/**
 * Link a request to a WhatsApp number the way the status-page button does, so tests of website
 * requests can follow them on WhatsApp (website numbers are never trusted on their own).
 */
export async function linkRequest(waId: string, requestId: string) {
  const { db: d, auditLogsTable } = await import("@workspace/db");
  await d.insert(auditLogsTable).values({
    id: `audit-link-${crypto.randomUUID()}`, actor: `whatsapp:${waId}`, actorRole: "customer",
    action: "whatsapp_link_request", entityType: "request", entityId: requestId, description: "test link",
  });
}