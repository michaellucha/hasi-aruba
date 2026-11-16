/** Phase 3: quotes reach the customer on WhatsApp and the customer chooses one. Runs inside whatsapp.test.ts. */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import {
  db, pool, customerRequestsTable, jobsTable, providerProfilesTable, providerAccountsTable, providerServicesTable,
  providerAreasTable, providerAgreementsTable, requestProviderInvitesTable,
} from "@workspace/db";
import app from "../../app.js";
import { AGREEMENT_VERSION } from "../../lib/agreement.js";
import { providerBearer } from "../../lib/whatsapp/internalApi.js";
import { buttonIds, configure, h, person, textOf, uid, waitFor } from "./harness.js";

const CUSTOMER_WA = "2975550301";
const CATEGORY = "cat-003";
const AREA = "area-003";
const accountId = `acct-wq-${uid()}`;
const providerId = `prov-wq-${uid()}`;
const providerEmail = `wa-quotes-${uid()}@example.invalid`;
const ana = person(CUSTOMER_WA, "Ana Cliente");
const requestIds: string[] = [];

describe("WhatsApp phase 3: quotes to the customer", () => {
  beforeAll(async () => {
    configure(false);
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [CUSTOMER_WA]);
    await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [CUSTOMER_WA]);
    await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE regexp_replace(whatsapp, '\\D', '', 'g') = $1", [CUSTOMER_WA]);
    await db.insert(providerAccountsTable).values({ id: accountId, email: providerEmail });
    await db.insert(providerProfilesTable).values({ id: providerId, accountId, displayName: "Quote Test Provider", status: "active" });
    await db.insert(providerServicesTable).values({ id: `ps-${providerId}`, providerId, categoryId: CATEGORY });
    await db.insert(providerAreasTable).values({ id: `pa-${providerId}`, providerId, areaId: AREA });
    await db.insert(providerAgreementsTable).values({ id: `pag-${providerId}`, providerId, agreementVersion: AGREEMENT_VERSION });
  });
  beforeEach(() => { h.sent = []; configure(false); });
  afterAll(async () => {
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [CUSTOMER_WA]);
    await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [CUSTOMER_WA]);
    if (requestIds.length) await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE id = ANY($1)", [requestIds]);
    await pool.query("UPDATE provider_profiles SET status = 'application_incomplete' WHERE id = $1", [providerId]);
  });

  it("sends the anonymous quote list and books the chosen provider through the website's endpoint", async () => {
    // Ana has written to the number before (her own opt-in) and submits on the website.
    await ana.say("Hi");
    const res = await request(app).post("/api/requests").send({
      fullName: "Ana Cliente", whatsapp: "+297 555 0301", email: `wa-quotes-cust-${uid()}@example.invalid`,
      categoryId: CATEGORY, areaId: AREA, title: "Living room AC dripping", description: "Water drips from the indoor unit",
      agreeToTerms: true, timingType: "standard", inspectionAccepted: true, numAcUnits: 1, preferredLanguage: "en",
    });
    expect(res.status).toBe(201);
    const requestId = res.body.requestId as string;
    requestIds.push(requestId);

    // A number typed on the website is not trusted: nothing is shown until Ana links the request
    // with the code from her status page (what the "Get updates on WhatsApp" button sends).
    await ana.tap("menu:mine");
    expect(h.sent.some((s) => s.to === CUSTOMER_WA && /no open requests/.test(textOf(s.body)))).toBe(true);
    const statusPath = `/api/requests/status/${res.body.statusUrl.split("/status/")[1]}`;
    // No link while the admin setting still has the placeholder number.
    const prevNumber = (await pool.query("SELECT hasi_whatsapp_number FROM platform_settings WHERE id = 'singleton'")).rows[0]?.hasi_whatsapp_number;
    await pool.query("UPDATE platform_settings SET hasi_whatsapp_number = '+2975000000' WHERE id = 'singleton'");
    expect((await request(app).get(statusPath)).body.whatsappLink).toBeUndefined();
    await pool.query("UPDATE platform_settings SET hasi_whatsapp_number = '+2975550999' WHERE id = 'singleton'");
    const status = await request(app).get(statusPath);
    await pool.query("UPDATE platform_settings SET hasi_whatsapp_number = $1 WHERE id = 'singleton'", [prevNumber ?? "+2975000000"]);
    expect(String(status.body.whatsappLink)).toMatch(/^https:\/\/wa\.me\/2975550999\?text=/);
    expect(status.body.whatsappLinked).toBe(false); // a website request, not on WhatsApp yet: the offer shows
    const linkText = decodeURIComponent(String(status.body.whatsappLink).split("?text=")[1]);
    await ana.say(linkText.slice(0, -8) + "00000000");
    expect(textOf(ana.last())).toMatch(/doesn't match/);
    await ana.say(linkText);
    expect(textOf(ana.last())).toMatch(/Linked/);
    // Once linked, the status page no longer offers "Get updates on WhatsApp" (even with a real number set).
    await pool.query("UPDATE platform_settings SET hasi_whatsapp_number = '+2975550999' WHERE id = 'singleton'");
    const linked = await request(app).get(statusPath);
    await pool.query("UPDATE platform_settings SET hasi_whatsapp_number = $1 WHERE id = 'singleton'", [prevNumber ?? "+2975000000"]);
    expect(linked.body.whatsappLinked).toBe(true);
    expect(linked.body.whatsappLink).toBeUndefined();
    const [inv] = await db.select().from(requestProviderInvitesTable)
      .where(and(eq(requestProviderInvitesTable.requestId, requestId), eq(requestProviderInvitesTable.providerId, providerId)));
    expect(inv).toBeTruthy();

    // The provider quotes in the portal (same endpoint the WhatsApp bot uses).
    h.sent = [];
    const bearer = providerBearer({ accountId, email: providerEmail, providerId });
    const q = await request(app).post(`/api/provider/invites/${inv.inviteToken}/respond`).set("authorization", `Bearer ${bearer}`).send({
      responseType: "quote", quoteTitle: "AC repair", earliestAvailability: "Tomorrow",
      lineItemsJson: [{ type: "labour", description: "Labour", qty: 1, unitPrice: 120 }, { type: "materials", description: "Drain pump", qty: 1, unitPrice: 60 }],
      whatsIncluded: "Clean and replace drain pump",
    });
    expect(q.status).toBeLessThan(300);

    // Ana gets the list on WhatsApp: anonymous provider, price, start.
    const list = await waitFor(() => h.sent.find((s) => s.to === CUSTOMER_WA && (s.body["interactive"] as { type?: string } | undefined)?.type === "list"));
    const rows = buttonIds(list.body);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatch(new RegExp(`^cq:${requestId}:`));
    expect(JSON.stringify(list.body)).toContain("Provider A");
    // (the quote above has no contact details; the next test types some in)
    expect(JSON.stringify(list.body)).not.toContain("Quote Test Provider");

    await ana.pick(rows[0]);
    expect(textOf(ana.last())).toContain("Total: AWG");
    const responseId = rows[0].split(":")[2];
    expect(buttonIds(ana.last())).toEqual([`cs:${requestId}:${responseId}`, `cq:list:${requestId}`]);

    await ana.tap(`cs:${requestId}:${responseId}`);
    expect(buttonIds(ana.last())).toEqual([`cy:${requestId}:${responseId}`, `cq:list:${requestId}`]);
    await ana.tap(`cy:${requestId}:${responseId}`);
    expect(textOf(ana.last())).toMatch(/You chose Quote Test Provider/);

    const [job] = await db.select().from(jobsTable).where(eq(jobsTable.requestId, requestId));
    expect(job.providerId).toBe(providerId);
    const [after] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, requestId));
    expect(after.status).toBe("provider_selected");

    // Choosing again is refused politely.
    await ana.tap(`cy:${requestId}:${responseId}`);
    expect(textOf(ana.last())).toMatch(/already chosen/);
  });

  it("a request made on WhatsApp has no email, and its customer still gets the price list (Hasi Check, live bug)", async () => {
    const WA_ONLY = "2975550302";
    const bea = person(WA_ONLY, "Bea Whatsapp");
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [WA_ONLY]);
    await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE whatsapp = $1", [`+${WA_ONLY}`]);
    try {
      // The request is made in the chat: problem, area, not urgent, send.
      await bea.say("Hola, necesito ayuda");
      await bea.say("El aire acondicionado del cuarto gotea agua en el piso");
      await bea.pick(`area:${AREA}`);
      await bea.tap("urg:no");
      await bea.tap("confirm:send");
      const [req] = (await pool.query("SELECT id, email, status FROM customer_requests WHERE whatsapp = $1 AND status <> 'cancelled' ORDER BY created_at DESC LIMIT 1", [`+${WA_ONLY}`])).rows as Array<{ id: string; email: string | null }>;
      expect(req).toBeTruthy();
      requestIds.push(req.id);
      expect(req.email ?? "").toBe(""); // WhatsApp intake never asks for an email
      // Our test provider is invited (whatever category the intake chose).
      let [inv] = await db.select().from(requestProviderInvitesTable)
        .where(and(eq(requestProviderInvitesTable.requestId, req.id), eq(requestProviderInvitesTable.providerId, providerId)));
      if (!inv) {
        await db.insert(requestProviderInvitesTable).values({ id: `inv-wq-${uid()}`, requestId: req.id, providerId, inviteToken: `tok-wq-${uid()}${uid()}`, status: "pending", expiresAt: new Date(Date.now() + 86400e3) });
        [inv] = await db.select().from(requestProviderInvitesTable)
          .where(and(eq(requestProviderInvitesTable.requestId, req.id), eq(requestProviderInvitesTable.providerId, providerId)));
      }
      h.sent = [];
      const bearer = providerBearer({ accountId, email: providerEmail, providerId });
      const q = await request(app).post(`/api/provider/invites/${inv.inviteToken}/respond`).set("authorization", `Bearer ${bearer}`).send({
        responseType: "quote", quoteTitle: "AC repair", earliestAvailability: "Tomorrow",
        lineItemsJson: [{ type: "labour", description: "Labour", qty: 1, unitPrice: 90 }],
      });
      expect(q.status).toBeLessThan(300);
      // The price list arrives in the chat, and the first notification is recorded.
      const list = await waitFor(() => h.sent.find((x) => x.to === WA_ONLY && (x.body["interactive"] as { type?: string } | undefined)?.type === "list"));
      expect(buttonIds(list.body)[0]).toMatch(new RegExp(`^cq:${req.id}:`));
      const after = (await pool.query("SELECT first_quote_notified_at, status FROM customer_requests WHERE id = $1", [req.id])).rows[0];
      expect(after.first_quote_notified_at).not.toBeNull();

      // A later price from another provider reaches them too (the grouped job used to skip requests without an email).
      const acc2 = `acct-wq2-${uid()}`, prov2 = `prov-wq2-${uid()}`;
      await db.insert(providerAccountsTable).values({ id: acc2, email: `wa-quotes2-${uid()}@example.invalid` });
      await db.insert(providerProfilesTable).values({ id: prov2, accountId: acc2, displayName: "Second Quote Provider", status: "active" });
      await db.insert(providerAgreementsTable).values({ id: `pag-${prov2}`, providerId: prov2, agreementVersion: AGREEMENT_VERSION });
      const tok2 = `tok-wq2-${uid()}${uid()}`;
      await db.insert(requestProviderInvitesTable).values({ id: `inv-wq2-${uid()}`, requestId: req.id, providerId: prov2, inviteToken: tok2, status: "pending", expiresAt: new Date(Date.now() + 86400e3) });
      // (the first notification was a while ago, so the new price counts as new)
      await pool.query("UPDATE customer_requests SET first_quote_notified_at = now() - interval '1 hour' WHERE id = $1", [req.id]);
      const q2 = await request(app).post(`/api/provider/invites/${tok2}/respond`).set("authorization", `Bearer ${providerBearer({ accountId: acc2, email: "x@example.invalid", providerId: prov2 })}`).send({
        responseType: "quote", quoteTitle: "AC repair", earliestAvailability: "Today",
        lineItemsJson: [{ type: "labour", description: "Labour", qty: 1, unitPrice: 80 }],
      });
      expect(q2.status).toBeLessThan(300);
      h.sent = [];
      const { sendGroupedOptionNotifications } = await import("../../lib/backgroundJobs.js");
      await sendGroupedOptionNotifications();
      const again = await waitFor(() => h.sent.find((x) => x.to === WA_ONLY && (x.body["interactive"] as { type?: string } | undefined)?.type === "list"));
      expect(buttonIds(again.body)).toHaveLength(2);
      // Within the half hour that follows, the job stays quiet.
      h.sent = [];
      await sendGroupedOptionNotifications();
      await new Promise((r) => setTimeout(r, 300));
      expect(h.sent.filter((x) => x.to === WA_ONLY)).toHaveLength(0);
      await pool.query("UPDATE provider_profiles SET status = 'application_incomplete' WHERE id = $1", [prov2]);
    } finally {
      await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [WA_ONLY]);
      await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [WA_ONLY]);
    }
  });

  it("a number, email or link a provider types into his quote or name never reaches the customer (Hasi Check on 5c5a48c)", async () => {
    const res = await request(app).post("/api/requests").send({
      fullName: "Ana Cliente", whatsapp: "+297 555 0301", email: `wa-quotes-cust-${uid()}@example.invalid`,
      categoryId: CATEGORY, areaId: AREA, title: "Bathroom fan broken", description: "The fan in the bathroom does not turn",
      agreeToTerms: true, timingType: "standard", inspectionAccepted: true, numAcUnits: 1, preferredLanguage: "en",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const requestId = res.body.requestId as string;
    requestIds.push(requestId);
    let [inv] = await db.select().from(requestProviderInvitesTable)
      .where(and(eq(requestProviderInvitesTable.requestId, requestId), eq(requestProviderInvitesTable.providerId, providerId)));
    if (!inv) {
      await db.insert(requestProviderInvitesTable).values({ id: `inv-wq3-${uid()}`, requestId, providerId, inviteToken: `tok-wq3-${uid()}${uid()}`, status: "pending", expiresAt: new Date(Date.now() + 86400e3) });
      [inv] = await db.select().from(requestProviderInvitesTable)
        .where(and(eq(requestProviderInvitesTable.requestId, requestId), eq(requestProviderInvitesTable.providerId, providerId)));
    }
    const bearer = providerBearer({ accountId, email: providerEmail, providerId });
    const q = await request(app).post(`/api/provider/invites/${inv.inviteToken}/respond`).set("authorization", `Bearer ${bearer}`).send({
      responseType: "quote", quoteTitle: "Fan, call 564 3480", earliestAvailability: "Tomorrow, or app me 5643480",
      lineItemsJson: [{ type: "labour", description: "Labour (my cell 564.3480)", qty: 1, unitPrice: 75 }],
      whatsIncluded: "New fan, wa.me/2975643480", whatsExcluded: "Paint. Mail rudy@gmail.com", warrantyInfo: "6 months, +297 564 34 80",
      providerNotes: "IG @rudyfix.aw",
    });
    expect(q.status).toBeLessThan(300);
    // His name with a number in it, saved earlier (before names were checked on save).
    await pool.query("UPDATE provider_profiles SET display_name = 'Quote Test Provider 5643480' WHERE id = $1", [providerId]);
    try {
      const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, requestId));
      const cmp = await request(app).get(`/api/requests/comparison/${req.comparisonToken}`);
      expect(cmp.status).toBe(200);
      const body = JSON.stringify(cmp.body);
      // The number in any of its written forms (not just "564", which a request number can contain).
      expect(body).not.toMatch(/564[\s.-]?34\s?80|rudy@|wa\.me|@rudyfix/);
      expect(body).toContain("[🔒 tel.]");
      // Choose it: the name on the status page and in WhatsApp has no number either.
      await request(app).post(`/api/requests/comparison/${req.comparisonToken}/select`).send({ responseId: cmp.body.options[0].responseId });
      const status = await request(app).get(`/api/requests/status/${req.statusToken}`);
      expect(String(status.body.selectedProviderName)).not.toMatch(/564[\s.-]?34\s?80/);
      expect(String(status.body.selectedProviderName)).toContain("Quote Test Provider");
      // A visit note with a number: hidden on the status page.
      const [job] = await db.select().from(jobsTable).where(eq(jobsTable.requestId, requestId));
      const prop = await request(app).post(`/api/provider/jobs/${job.id}/appointment/propose`).set("authorization", `Bearer ${bearer}`)
        .send({ startsAt: new Date(Date.now() + 2 * 86400e3).toISOString(), notes: "Llámame antes: 564 3480" });
      expect(prop.status).toBeLessThan(300);
      const status2 = await request(app).get(`/api/requests/status/${req.statusToken}`);
      expect(String(status2.body.appointment?.notes)).toBe("Llámame antes: [🔒 tel.]");
      // Saving a name or description with a number in the profile hides it there too.
      const patched = await request(app).patch("/api/provider/me/profile").set("authorization", `Bearer ${bearer}`)
        .send({ bio: "Airco repairs. WhatsApp 564 3480 for a fast price." });
      expect(patched.status).toBeLessThan(300);
      const bio = (await pool.query("SELECT bio FROM provider_profiles WHERE id = $1", [providerId])).rows[0].bio as string;
      expect(bio).not.toContain("564");
    } finally {
      await pool.query("UPDATE provider_profiles SET display_name = 'Quote Test Provider', bio = NULL WHERE id = $1", [providerId]);
    }
  });

  it("will not show another number's quotes", async () => {
    const [other] = await db.select({ id: customerRequestsTable.id }).from(customerRequestsTable)
      .where(eq(customerRequestsTable.whatsapp, "+2975550299")).limit(1);
    if (!other) return; // nothing to probe in an empty database
    await ana.tap(`cq:list:${other.id}`);
    expect(h.sent.filter((s) => s.to === CUSTOMER_WA && JSON.stringify(s.body).includes("cq:"))).toHaveLength(0);
  });
});
