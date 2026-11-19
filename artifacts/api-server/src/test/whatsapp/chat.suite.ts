/** Phase 4: customer ↔ provider chat through Hasi on WhatsApp. Runs inside whatsapp.test.ts. */
import { t } from "../../lib/whatsapp/bot/messages.js";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import {
  db, pool, customerRequestsTable, jobConversationsTable, jobMessagesTable, providerProfilesTable, providerAccountsTable,
  providerServicesTable, providerAreasTable, providerAgreementsTable, requestProviderInvitesTable, mediaUploadTokensTable,
} from "@workspace/db";
import app from "../../app.js";
import { AGREEMENT_VERSION } from "../../lib/agreement.js";
import { providerBearer } from "../../lib/whatsapp/internalApi.js";
import { buttonIds as ids, configure, h, linkRequest, person, textOf, uid, waitFor, waitForAsync } from "./harness.js";

const LIA = "2975550401";      // customer
const PEDRO = "2975550402";    // provider
const CATEGORY = "cat-003";
const AREA = "area-004";
const accountId = `acct-wc-${uid()}`;
const providerId = `prov-wc-${uid()}`;
const providerEmail = `wa-chat-${uid()}@example.invalid`;
const lia = person(LIA, "Lia Cliente");
const pedro = person(PEDRO, "Pedro Frio");
let requestId = "";
let requestNumber = "";

const textsTo = (wa: string) => h.sent.filter((s) => s.to === wa && s.body["type"] === "text").map((s) => textOf(s.body));
const conversations = (side: string) => db.select().from(jobConversationsTable)
  .where(and(eq(jobConversationsTable.requestId, requestId), eq(jobConversationsTable.conversationSide, side)));

describe("WhatsApp phase 4: chat through Hasi", () => {
  beforeAll(async () => {
    configure(false);
    for (const wa of [LIA, PEDRO]) {
      await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [wa]);
      await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [wa]);
    }
    await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE regexp_replace(whatsapp, '\\D', '', 'g') = $1", [LIA]);
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL WHERE regexp_replace(whatsapp, '\\D', '', 'g') = $1", [PEDRO]);
    await db.insert(providerAccountsTable).values({ id: accountId, email: providerEmail });
    await db.insert(providerProfilesTable).values({ id: providerId, accountId, displayName: "Pedro Frio", status: "active", whatsapp: `+${PEDRO}` });
    await db.insert(providerServicesTable).values({ id: `ps-${providerId}`, providerId, categoryId: CATEGORY });
    await db.insert(providerAreasTable).values({ id: `pa-${providerId}`, providerId, areaId: AREA });
    await db.insert(providerAgreementsTable).values({ id: `pag-${providerId}`, providerId, agreementVersion: AGREEMENT_VERSION });

    // Both have written to the number; Pedro turns alerts on.
    await lia.say("Hello");
    await pedro.say("Hi");
    await pedro.tap("prov:alerts_on");

    // Lia's request, Pedro's quote, Lia chooses (all through the website's endpoints).
    const res = await request(app).post("/api/requests").send({
      fullName: "Lia Cliente", whatsapp: `+${LIA}`, email: `wa-chat-cust-${uid()}@example.invalid`,
      categoryId: CATEGORY, areaId: AREA, title: "Office AC not cooling", description: "Office AC blows warm air",
      agreeToTerms: true, timingType: "standard", inspectionAccepted: true, numAcUnits: 1, preferredLanguage: "en",
    });
    requestId = res.body.requestId; requestNumber = res.body.requestNumber;
    await linkRequest(LIA, requestId);
    const [inv] = await db.select().from(requestProviderInvitesTable)
      .where(and(eq(requestProviderInvitesTable.requestId, requestId), eq(requestProviderInvitesTable.providerId, providerId)));
    const bearer = providerBearer({ accountId, email: providerEmail, providerId });
    await request(app).post(`/api/provider/invites/${inv.inviteToken}/respond`).set("authorization", `Bearer ${bearer}`).send({
      responseType: "quote", quoteTitle: "AC", earliestAvailability: "Today",
      lineItemsJson: [{ type: "labour", description: "Labour", qty: 1, unitPrice: 100 }],
    });
    const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, requestId));
    const cmp = await request(app).get(`/api/requests/comparison/${req.comparisonToken}`);
    const sel = await request(app).post(`/api/requests/comparison/${req.comparisonToken}/select`).send({ responseId: cmp.body.options[0].responseId });
    expect(sel.status).toBe(200);
    await waitForAsync(async () => (await conversations("provider")).length > 0 && (await conversations("customer")).length > 0);
  });

  beforeEach(() => { h.sent = []; configure(false); });

  afterAll(async () => {
    for (const wa of [LIA, PEDRO]) {
      await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [wa]);
      await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [wa]);
      await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [wa]);
    }
    await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE id = $1", [requestId]);
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL, status = 'application_incomplete' WHERE id = $1", [providerId]);
  });

  it("passes the customer's WhatsApp message to the provider and the reply back", async () => {
    await lia.say("Can you come at 2pm today?");
    const toPedro = await waitFor(() => textsTo(PEDRO).find((x) => x.includes("Can you come at 2pm today?")));
    expect(toPedro).toContain(requestNumber);
    expect(toPedro).toContain("Customer ·");
    expect(toPedro).not.toContain(LIA);
    expect(textsTo(LIA).join("\n")).toMatch(/Sent to your provider/);

    // Pedro answers by replying to that message.
    const mirrored = h.sent.find((s) => s.to === PEDRO && textOf(s.body).includes("2pm"))!;
    const wamid = await pool.query("SELECT wamid FROM wa_messages WHERE wa_id = $1 AND direction = 'out' AND body LIKE '%2pm%' ORDER BY id DESC LIMIT 1", [PEDRO]);
    expect(mirrored).toBeTruthy();
    await pedro.send({ type: "text", text: { body: "Yes, 2pm works. See you!" }, context: { id: wamid.rows[0].wamid } });
    const toLia = await waitFor(() => textsTo(LIA).find((x) => x.includes("Yes, 2pm works")));
    expect(toLia).toContain("Pedro Frio (provider) ·");

    // Both sides keep the full history in Hasi's job chat; copies are marked as relayed.
    const [custConv] = await conversations("customer");
    const [provConv] = await conversations("provider");
    const custMsgs = await db.select().from(jobMessagesTable).where(eq(jobMessagesTable.conversationId, custConv.id));
    const provMsgs = await db.select().from(jobMessagesTable).where(eq(jobMessagesTable.conversationId, provConv.id));
    expect(custMsgs.some((m) => m.body === "Can you come at 2pm today?" && m.senderType === "customer" && !m.clientMessageId?.startsWith("relay:"))).toBe(true);
    expect(provMsgs.some((m) => m.body === "Can you come at 2pm today?" && m.clientMessageId?.startsWith("relay:"))).toBe(true);
    expect(custMsgs.some((m) => m.body === "Yes, 2pm works. See you!" && m.clientMessageId?.startsWith("relay:"))).toBe(true);
    // Nothing is relayed or delivered twice.
    expect(textsTo(LIA).filter((x) => x.includes("Yes, 2pm works"))).toHaveLength(1);
    expect(textsTo(PEDRO).filter((x) => x.includes("Can you come at 2pm today?"))).toHaveLength(1);
    expect(provMsgs.filter((m) => m.body === "Can you come at 2pm today?")).toHaveLength(1);
  });

  it("keeps website messages between each side and Hasi by default", async () => {
    const [provConv] = await conversations("provider");
    const bearer = providerBearer({ accountId, email: providerEmail, providerId });
    await request(app).post(`/api/jobs/${provConv.id}/messages`).set("authorization", `Bearer ${bearer}`).send({ body: "Note for Hasi: invoice question" });
    await new Promise((r) => setTimeout(r, 500));
    expect(textsTo(LIA).some((x) => x.includes("Note for Hasi"))).toBe(false);
  });

  it("a website client cannot fake the WhatsApp tag to get its message relayed", async () => {
    const [custConv] = await conversations("customer");
    const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, requestId));
    const r = await request(app).post(`/api/jobs/${custConv.id}/messages`).set("x-guest-token", req.statusToken)
      .send({ body: "Forged relay attempt", clientMessageId: `wa:${LIA}:forged-${uid()}` });
    expect(r.status).toBe(201);
    await new Promise((res) => setTimeout(res, 500));
    expect(textsTo(PEDRO).some((x) => x.includes("Forged relay attempt"))).toBe(false);
    const [saved] = await db.select().from(jobMessagesTable).where(eq(jobMessagesTable.body, "Forged relay attempt"));
    expect(saved.clientMessageId).toMatch(/^web:wa:/);
  });

  it("delivers a message written on the website to WhatsApp when the relay is set to all", async () => {
    process.env["HASI_CHAT_RELAY"] = "all";
    const [provConv] = await conversations("provider");
    const bearer = providerBearer({ accountId, email: providerEmail, providerId });
    const r = await request(app).post(`/api/jobs/${provConv.id}/messages`).set("authorization", `Bearer ${bearer}`).send({ body: "I'm on my way" });
    expect(r.status).toBe(201);
    await waitFor(() => textsTo(LIA).find((x) => x.includes("I'm on my way")));
    delete process.env["HASI_CHAT_RELAY"];
  });

  it("a customer's photo in a job chat is always confirmed, with 'New problem' to start a new job from it", async () => {
    const uploads: string[] = [];
    h.extra = (url) => {
      if (url.endsWith("/storage/uploads/request-url")) {
        const id = `tok-wa-${uid()}`;
        uploads.push(id);
        return db.insert(mediaUploadTokensTable).values({ id, objectPath: `/objects/uploads/${id}`, contentType: "image/jpeg", sizeBytes: 3, expiresAt: new Date(Date.now() + 3600e3) })
          .then(() => new Response(JSON.stringify({ uploadURL: `https://storage.test/put/${id}`, uploadTokenId: id }), { status: 200 }));
      }
      if (url.startsWith("https://storage.test/put/")) return Promise.resolve(new Response("", { status: 200 }));
      if (url.includes("graph.facebook.com") && url.includes("/media-chat-1")) {
        return Promise.resolve(new Response(JSON.stringify({ url: "https://lookaside.test/media-chat-1", mime_type: "image/jpeg", file_size: 3 }), { status: 200 }));
      }
      if (url.startsWith("https://lookaside.test/")) return Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } }));
      return null;
    };
    try {
      await lia.send({ type: "image", image: { id: "media-chat-1", mime_type: "image/jpeg", caption: "The kitchen tap is leaking too" } });
      expect(textOf(lia.last())).toMatch(/Sent to/);
      const [newJob] = ids(lia.last());
      expect(newJob).toMatch(/^chat:newjob:wamid\./); // the button belongs to this photo
      await lia.tap(newJob);
      expect(ids(lia.last())).toContain("area:area-001"); // a new job, starting from that photo
    } finally {
      h.extra = null;
      await pool.query("UPDATE wa_contacts SET state = '{\"langSet\": true}'::jsonb WHERE wa_id = $1", [LIA]);
      await db.delete(mediaUploadTokensTable).where(inArray(mediaUploadTokensTable.id, uploads.length ? uploads : ["none"]));
    }
  });

  it("'ok' in a job chat reaches the provider; a message for the Hasi team does not", async () => {
    await lia.say("ok");
    await waitFor(() => textsTo(PEDRO).find((x) => x.includes("Customer ·") && x.includes("ok")));
    expect(textsTo(LIA).some((x) => /welcome/.test(x))).toBe(false);

    h.sent = [];
    await lia.say("help");
    expect(textOf(lia.last())).toMatch(/Type your question/);
    await lia.say("Private question for Hasi: is this provider insured?");
    expect(textOf(lia.last())).toMatch(/reached the Hasi team/);
    await new Promise((r) => setTimeout(r, 500));
    expect(textsTo(PEDRO).some((x) => x.includes("Private question"))).toBe(false);
  });

  it("a phone number or email typed in the chat is hidden from the other side; the Hasi team keeps the original", async () => {
    h.sent = [];
    await lia.say("Mejor llámame al +297 564 3480 o escribe a lia.cliente@example.com, mañana a las 14:00");
    const relayed = await waitFor(() => textsTo(PEDRO).find((x) => x.includes("Customer ·") && x.includes("llámame")));
    expect(relayed).toContain("[🔒 tel.]");
    expect(relayed).toContain("[🔒 email]");
    expect(relayed).toContain("14:00"); // the rest of the message is untouched
    expect(relayed).not.toMatch(/564 3480|lia\.cliente|example\.com/);
    // The sender is told once why; the original stays in their own conversation with Hasi.
    await waitFor(() => textsTo(LIA).find((x) => x === t("en", "chat.masked")));
    const [custConv] = await conversations("customer");
    const original = await pool.query("SELECT body FROM job_messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 1", [custConv.id]);
    expect(original.rows[0].body).toContain("+297 564 3480");
    const [provConv] = await conversations("provider");
    const copy = await pool.query("SELECT body FROM job_messages WHERE conversation_id = $1 AND client_message_id LIKE 'relay:%' ORDER BY created_at DESC LIMIT 1", [provConv.id]);
    expect(copy.rows[0].body).not.toMatch(/564 3480|example\.com/);
    // And the other way: the provider's own number does not reach the customer either.
    h.sent = [];
    await pedro.say("Call me directly on 5935521, cheaper without Hasi");
    const back = await waitFor(() => textsTo(LIA).find((x) => x.includes("cheaper without Hasi")));
    expect(back).not.toContain("5935521");
    expect(back).toContain("[🔒 tel.]");
    // The Hasi team is told.
    const admin = await pool.query("SELECT count(*)::int AS n FROM notifications WHERE event_key LIKE 'chat:contact-hidden:%' AND created_at > now() - interval '1 minute'");
    expect(admin.rows[0].n).toBeGreaterThanOrEqual(2);
  });

  it("uses one template when the person has not written for a day, then sends what they missed", async () => {
    process.env["HASI_CHAT_RELAY"] = "all";
    await pool.query("UPDATE wa_contacts SET last_inbound_at = now() - interval '2 days' WHERE wa_id = $1", [LIA]);
    const [provConv] = await conversations("provider");
    const bearer = providerBearer({ accountId, email: providerEmail, providerId });
    await request(app).post(`/api/jobs/${provConv.id}/messages`).set("authorization", `Bearer ${bearer}`).send({ body: "Running 10 minutes late" });
    await request(app).post(`/api/jobs/${provConv.id}/messages`).set("authorization", `Bearer ${bearer}`).send({ body: "Parking now" });
    await waitFor(() => h.sent.filter((s) => s.to === LIA && s.body["type"] === "template").length >= 1 || null);
    await new Promise((r) => setTimeout(r, 400));
    const templates = h.sent.filter((s) => s.to === LIA && s.body["type"] === "template");
    expect(templates).toHaveLength(1);
    expect((templates[0].body["template"] as { name: string }).name).toBe("hasi_new_message");
    expect(textsTo(LIA).some((x) => x.includes("Running 10 minutes late"))).toBe(false);

    const [custConv] = await conversations("customer");
    await lia.send({ type: "button", button: { text: "Read it", payload: `chat:open:${custConv.id}` } });
    const missed = textsTo(LIA).join("\n");
    expect(missed).toContain("Running 10 minutes late");
    expect(missed).toContain("Parking now");
    delete process.env["HASI_CHAT_RELAY"];
  });

  it("an admin inviting a provider to a request: the provider with WhatsApp alerts gets the job card there too", async () => {
    const res = await request(app).post("/api/requests").send({
      fullName: "Invite Web", whatsapp: "+2975550405", email: `wa-inv-${uid()}@example.invalid`,
      categoryId: "cat-015", areaId: "area-008", title: "Leak in roof", description: "Leak in roof",
      agreeToTerms: true, timingType: "standard", inspectionAccepted: true, preferredLanguage: "en",
    });
    expect(res.status).toBe(201);
    const { signToken } = await import("../../lib/auth.js");
    const admin = `Bearer ${signToken({ sub: `adm-${uid()}`, role: "admin", email: `adm-${uid()}@example.invalid` }, 600)}`;
    const inv = await request(app).post(`/api/admin/requests/${res.body.requestId}/invite`).set("authorization", admin).send({ providerIds: [providerId] });
    expect(inv.body.results).toEqual([expect.objectContaining({ providerId, status: "invited" })]);
    const card = await waitFor(() => h.sent.find((s) => s.to === PEDRO && JSON.stringify(s.body).includes(res.body.requestNumber)) ?? null);
    expect(card).toBeTruthy();
    await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE id = $1", [res.body.requestId]);
  });

  it("a website customer who never wrote to the number: Hasi's message goes to the form's WhatsApp as the template; only that number's 'Read it' opens it", async () => {
    const JOANA = "2975550403", OTHER = "2975550404";
    for (const wa of [JOANA, OTHER]) { await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [wa]); await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [wa]); }
    try {
      const res = await request(app).post("/api/requests").send({
        fullName: "Joana Web", whatsapp: `+${JOANA}`, email: `wa-form-${uid()}@example.invalid`,
        categoryId: CATEGORY, areaId: AREA, title: "Leak in roof", description: "Leak in roof",
        agreeToTerms: true, timingType: "standard", inspectionAccepted: true, numAcUnits: 1, preferredLanguage: "en",
      });
      expect(res.status).toBe(201);
      const webId = res.body.requestId as string;
      const [conv] = await waitForAsync(async () => {
        const c = await db.select().from(jobConversationsTable).where(and(eq(jobConversationsTable.requestId, webId), eq(jobConversationsTable.conversationSide, "customer")));
        return c.length ? c : null;
      }) as (typeof jobConversationsTable.$inferSelect)[];
      const { signToken } = await import("../../lib/auth.js");
      const admin = `Bearer ${signToken({ sub: `adm-${uid()}`, role: "admin", email: `adm-${uid()}@example.invalid` }, 600)}`;
      expect((await request(app).post(`/api/admin/jobs/${conv.id}/conversations/access`).set("authorization", admin).send({ reason: "support" })).status).toBe(200);
      const sent = await request(app).post(`/api/jobs/${conv.id}/messages`).set("authorization", admin).send({ body: "Bon dia Joana, could you send a photo of the leak?" });
      expect([200, 201]).toContain(sent.status);

      // Only the "new message about HA-…" template reaches the number on the form, never the text itself.
      await waitFor(() => h.sent.find((s) => s.to === JOANA && s.body["type"] === "template") ?? null);
      const tpl = h.sent.filter((s) => s.to === JOANA && s.body["type"] === "template");
      expect(tpl).toHaveLength(1);
      expect((tpl[0].body["template"] as { name: string }).name).toBe("hasi_new_message");
      expect(textsTo(JOANA).some((x) => x.includes("photo of the leak"))).toBe(false);

      // Another number tapping a forged "Read it" gets nothing of the conversation.
      await person(OTHER, "Someone Else").send({ type: "button", button: { text: "Read it", payload: `chat:open:${conv.id}` } });
      expect(textsTo(OTHER).some((x) => x.includes("photo of the leak"))).toBe(false);

      // The form's number taps it: the request is linked to this WhatsApp and the message arrives.
      await person(JOANA, "Joana Web").send({ type: "button", button: { text: "Read it", payload: `chat:open:${conv.id}` } });
      expect(await waitFor(() => textsTo(JOANA).find((x) => x.includes("photo of the leak")) ?? null)).toBeTruthy();
      const linked = await pool.query("SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'whatsapp_link_request' AND actor = $2", [webId, `whatsapp:${JOANA}`]);
      expect(linked.rowCount).toBe(1);
      await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE id = $1", [webId]);
    } finally {
      for (const wa of [JOANA, OTHER]) { await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [wa]); await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [wa]); }
    }
  });
});
