/** Phases 0-1: webhook, front door, customer intake. Runs inside whatsapp.test.ts. */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import crypto from "node:crypto";
import request from "supertest";
import { desc, eq, inArray, like } from "drizzle-orm";
import { db, pool, customerRequestsTable, waContactsTable, waMessagesTable, mediaUploadTokensTable } from "@workspace/db";
import app from "../../app.js";
import { resetWhatsappConfigCache } from "../../lib/whatsapp/config.js";
import { setAssistForTests } from "../../lib/whatsapp/bot/assist.js";
import { AT_LEARNER, SECRET, buttonIds, configure, h, inbound, lastTo, person, post, textOf } from "./harness.js";

const CUSTOMER = "2975550101";
const DUP = "2975550103";
const PHOTO = "2975550104";
const VOICE = "2975550105";
const ALL = [CUSTOMER, AT_LEARNER, DUP, PHOTO, VOICE];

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

  describe("customer intake (4 steps: problem, place, urgent, send)", () => {
    beforeAll(() => {
      // Hasi Assist without OpenAI: words about AC → AC, leaks → plumbing; voice → fixed text.
      setAssistForTests({
        classify: async (d) => (/aire|airco|\bac\b/i.test(d) ? "cat-003" : /sink|tap|leak|ducha|awa/i.test(d) ? "cat-001" : null),
        transcribe: async () => "Mi airco ta kore awa den kamber",
      });
    });
    afterAll(() => setAssistForTests({ classify: null, transcribe: null }));

    async function latestRequest(wa: string) {
      const [req] = await db.select().from(customerRequestsTable)
        .where(eq(customerRequestsTable.whatsapp, `+${wa}`)).orderBy(desc(customerRequestsTable.createdAt)).limit(1);
      return req;
    }

    it("a Spanish stranger's own words become the job: no menu, no category, no email", async () => {
      const p = person(CUSTOMER);
      await p.say("Hola, necesito ayuda con mi aire");
      expect(buttonIds(p.last())).toEqual(["route:aruba-theory", "route:hasi"]);

      await p.tap("route:hasi", "Home repairs");
      // Their waiting message is the problem: straight to the place question, in Spanish.
      expect(buttonIds(p.last())).toContain("area:area-001");
      expect(textOf(p.last())).toMatch(/parte de Aruba/);
      expect(h.atDeliveries).toHaveLength(0);

      await p.pick("area:area-001");
      expect(buttonIds(p.last())).toEqual(["urg:yes", "urg:no"]);
      await p.tap("urg:no");
      const summary = textOf(p.last());
      expect(summary).toContain("Aire acondicionado"); // guessed by Hasi Assist
      expect(summary).toContain("/terms");
      expect(buttonIds(p.last())).toEqual(["confirm:send", "confirm:change"]);

      // Change the problem from the summary, then straight back to the summary.
      await p.tap("confirm:change");
      expect(buttonIds(p.last())).toEqual(["chg:problem", "chg:area", "chg:type"]);
      await p.tap("chg:problem");
      await p.say("El aire del cuarto gotea agua y no enfría");
      expect(textOf(p.last())).toContain("gotea agua");
      expect(buttonIds(p.last())).toEqual(["confirm:send", "confirm:change"]);

      await p.tap("confirm:send");
      const done = textOf(p.last());
      const req = await latestRequest(CUSTOMER);
      expect(req).toBeTruthy();
      expect(req.categoryId).toBe("cat-003");
      expect(req.areaId).toBe("area-001");
      expect(req.numAcUnits).toBe(1);
      expect(req.preferredLanguage).toBe("es");
      expect(req.inspectionAccepted).toBe(true);
      expect(req.fullName).toBe("Maria Test");
      expect(req.email).toBe("");
      expect(req.description).toContain("gotea agua");
      expect(done).toContain(req.requestNumber);

      await p.tap("confirm:send");
      const all = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.requestNumber, req.requestNumber));
      expect(all).toHaveLength(1);

      await p.tap("menu:mine");
      expect(textOf(p.last())).toContain(req.requestNumber);
    });

    it("Papiamento with a voice message: language first, then the voice message is the problem", async () => {
      configure(false);
      h.extra = (url) => {
        if (url.includes("graph.facebook.com") && url.includes("/voice-1")) {
          return Promise.resolve(new Response(JSON.stringify({ url: "https://lookaside.test/voice-1", mime_type: "audio/ogg; codecs=opus", file_size: 4 }), { status: 200 }));
        }
        if (url.startsWith("https://lookaside.test/voice-1")) return Promise.resolve(new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "audio/ogg" } }));
        return null;
      };
      try {
        const p = person(VOICE, "Shon Pedro");
        await p.send({ type: "audio", audio: { id: "voice-1", mime_type: "audio/ogg; codecs=opus", voice: true } });
        expect(buttonIds(p.last())).toEqual(["lang:pap", "lang:en", "lang:es"]);
        await p.tap("lang:pap");
        expect(buttonIds(p.last())).toContain("area:area-001"); // the voice message became the problem
        await p.pick("area:area-001");
        await p.say("si");
        const summary = textOf(p.last());
        expect(summary).toContain("🎤 Mi airco ta kore awa");
        await p.say("manda");
        const req = await latestRequest(VOICE);
        expect(req.isUrgent).toBe(true);
        expect(req.preferredLanguage).toBe("en"); // the website has no Papiamento
        expect(req.fullName).toBe("Shon Pedro");
        const [contact] = await db.select().from(waContactsTable).where(eq(waContactsTable.waId, VOICE));
        expect(contact.language).toBe("pap");
      } finally {
        h.extra = null;
      }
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
        // A photo first, without words: it is kept and we ask for the words once.
        await p.send({ type: "image", image: { id: "media-123", mime_type: "image/jpeg" } });
        await p.tap("lang:en");
        expect(textOf(lastTo(PHOTO))).toMatch(/Photo received/);
        await p.say("Kitchen sink is leaking under the cabinet");
        expect(buttonIds(lastTo(PHOTO))).toContain("area:area-001");
        await p.send({ type: "image", image: { id: "media-123", mime_type: "image/jpeg" } });
        expect(textOf(lastTo(PHOTO))).toMatch(/Photo received/);
        const contact = await db.select().from(waContactsTable).where(eq(waContactsTable.waId, PHOTO));
        const data = (contact[0].state as { data?: { uploadTokenIds?: string[]; description?: string } }).data;
        expect(data?.uploadTokenIds).toEqual(uploads);
        expect(uploads).toHaveLength(2);
        expect(data?.description).toContain("sink");
      } finally {
        h.extra = null;
        await db.delete(mediaUploadTokensTable).where(inArray(mediaUploadTokensTable.id, uploads.length ? uploads : ["none"]));
      }
    });
  });
});
