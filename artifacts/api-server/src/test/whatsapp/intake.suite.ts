/** Phases 0-1: webhook, front door, customer intake. Runs inside whatsapp.test.ts. */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import crypto from "node:crypto";
import request from "supertest";
import { eq, inArray, like } from "drizzle-orm";
import { db, pool, customerRequestsTable, waContactsTable, waMessagesTable, mediaUploadTokensTable } from "@workspace/db";
import app from "../../app.js";
import { resetWhatsappConfigCache } from "../../lib/whatsapp/config.js";
import { AT_LEARNER, SECRET, buttonIds, configure, h, inbound, lastTo, person, post, textOf } from "./harness.js";

const CUSTOMER = "2975550101";
const DUP = "2975550103";
const PHOTO = "2975550104";
const ALL = [CUSTOMER, AT_LEARNER, DUP, PHOTO];

async function cleanup() {
  await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = ANY($1)", [ALL]);
  await pool.query("DELETE FROM wa_router_menus WHERE wa_id = ANY($1)", [ALL]);
  await pool.query("DELETE FROM wa_router_held WHERE wa_id = ANY($1)", [ALL]);
  await db.delete(waMessagesTable).where(inArray(waMessagesTable.waId, ALL));
  await db.delete(waContactsTable).where(inArray(waContactsTable.waId, ALL));
  // Requests from earlier runs can't always be deleted (other rows point to them); closing them
  // stops Hasi from "knowing" the test numbers, so every run starts as a stranger.
  await pool.query(
    "UPDATE customer_requests SET status = 'cancelled' WHERE regexp_replace(whatsapp, '\\D', '', 'g') = ANY($1) AND status <> 'cancelled'",
    [ALL],
  );
}

describe("WhatsApp phases 0-1", () => {
  beforeAll(cleanup);
  beforeEach(() => { h.sent = []; h.atDeliveries = []; configure(true); });
  afterAll(async () => {
    await cleanup();
    await db.delete(customerRequestsTable).where(like(customerRequestsTable.email, "wa-intake-%@example.invalid")).catch(() => {});
  });

  describe("webhook", () => {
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

  describe("front door", () => {
    it("sends a known learner straight to Aruba Theory, re-signed", async () => {
      await person(AT_LEARNER).say("When is my exam?");
      expect(h.atDeliveries).toHaveLength(1);
      const d = h.atDeliveries[0];
      expect(d.signature).toBe("sha256=" + crypto.createHmac("sha256", SECRET).update(d.body).digest("hex"));
      expect(h.sent.filter((s) => s.to === AT_LEARNER)).toHaveLength(0);
    });

    it("handles a retried webhook only once", async () => {
      configure(false);
      const payload = inbound(DUP, { type: "text", text: { body: "Hello" } });
      await post(payload);
      const first = h.sent.length;
      await post(payload);
      expect(h.sent.length).toBe(first);
      const rows = await db.select().from(waMessagesTable).where(eq(waMessagesTable.waId, DUP));
      expect(rows.filter((r) => r.direction === "in")).toHaveLength(1);
    });
  });

  describe("customer intake", () => {
    it("takes a Spanish-speaking stranger from the menu to a real request", async () => {
      const p = person(CUSTOMER);
      await p.say("Hola, necesito ayuda con mi aire");
      expect(buttonIds(p.last())).toEqual(["route:aruba-theory", "route:hasi"]);

      await p.tap("route:hasi", "Home repairs");
      expect(textOf(p.last())).toContain("Hasi Aruba");
      expect(buttonIds(p.last())).toEqual(["menu:new", "menu:mine", "menu:help"]);
      expect(h.atDeliveries).toHaveLength(0);

      await p.tap("menu:new");
      expect(buttonIds(p.last())).toContain("cat:cat-003");
      await p.pick("cat:cat-003");
      expect(buttonIds(p.last())).toContain("area:area-001");
      await p.pick("area:area-001");
      expect(buttonIds(p.last())).toEqual(["ac:1", "ac:2", "ac:3plus"]);
      await p.tap("ac:2");
      expect(textOf(p.last())).toMatch(/problema|problem/i);

      await p.say("ok");
      expect(textOf(p.last())).toMatch(/detalle/);
      await p.say("El aire del cuarto gotea agua y no enfría");
      expect(buttonIds(p.last())).toEqual(["photos:done", "photos:skip"]);
      await p.tap("photos:skip");
      expect(buttonIds(p.last())).toEqual(["timing:urgent", "timing:week", "timing:flex"]);
      await p.tap("timing:week");
      expect(buttonIds(p.last())).toEqual(["insp:yes", "insp:no"]);
      await p.tap("insp:yes");
      expect(buttonIds(p.last())).toEqual(["name:profile"]);
      await p.tap("name:profile");
      await p.say("not-an-email");
      expect(textOf(p.last())).toMatch(/correo/);
      const email = `wa-intake-${crypto.randomUUID().slice(0, 8)}@example.invalid`;
      await p.say(email);
      const summary = textOf(p.last());
      expect(summary).toContain("Maria Test");
      expect(summary).toContain("/terms");
      expect(buttonIds(p.last())).toEqual(["confirm:send", "confirm:restart", "confirm:cancel"]);

      await p.tap("confirm:send");
      const done = textOf(p.last());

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

      await p.tap("confirm:send");
      const all = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.email, email));
      expect(all).toHaveLength(1);

      await p.tap("menu:mine");
      expect(textOf(p.last())).toContain(req.requestNumber);
    });

    it("keeps photos for the request using the website's upload tokens", async () => {
      configure(false);
      const p = person(PHOTO);
      const uploads: string[] = [];
      h.extra = (url) => {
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
        return null;
      };
      try {
        await p.say("Hi, I need help");
        await p.tap("menu:new");
        await p.pick("cat:cat-001");
        await p.pick("area:area-001");
        await p.say("Kitchen sink is leaking under the cabinet");
        await p.send({ type: "image", image: { id: "media-123", mime_type: "image/jpeg" } });
        expect(textOf(lastTo(PHOTO))).toMatch(/Received: 1|Recibid[oa]: 1/);
        const contact = await db.select().from(waContactsTable).where(eq(waContactsTable.waId, PHOTO));
        const data = (contact[0].state as { data?: { uploadTokenIds?: string[] } }).data;
        expect(data?.uploadTokenIds).toEqual(uploads);
      } finally {
        h.extra = null;
        await db.delete(mediaUploadTokensTable).where(inArray(mediaUploadTokensTable.id, uploads.length ? uploads : ["none"]));
      }
    });
  });
});
