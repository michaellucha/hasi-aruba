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

  it("will not show another number's quotes", async () => {
    const [other] = await db.select({ id: customerRequestsTable.id }).from(customerRequestsTable)
      .where(eq(customerRequestsTable.whatsapp, "+2975550299")).limit(1);
    if (!other) return; // nothing to probe in an empty database
    await ana.tap(`cq:list:${other.id}`);
    expect(h.sent.filter((s) => s.to === CUSTOMER_WA && JSON.stringify(s.body).includes("cq:"))).toHaveLength(0);
  });
});
