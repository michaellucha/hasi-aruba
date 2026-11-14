/** Phase 2: provider job alerts and answers. Runs inside whatsapp.test.ts. */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import {
  db, pool, providerProfilesTable, providerAccountsTable, providerServicesTable,
  providerAreasTable, providerAgreementsTable, providerResponsesTable, requestProviderInvitesTable,
} from "@workspace/db";
import app from "../../app.js";
import { AGREEMENT_VERSION } from "../../lib/agreement.js";
import { buttonIds as ids, configure, h, person, textOf, uid, waitFor } from "./harness.js";

const PROVIDER_WA = "2975550201";
const CUSTOMER_WA = "2975550299";
const CATEGORY = "cat-003";
const AREA = "area-002";
const accountId = `acct-wa-${uid()}`;
const providerId = `prov-wa-${uid()}`;
const requestIds: string[] = [];
const juan = person(PROVIDER_WA, "Juan Fixit");

async function customerRequest(title: string): Promise<{ id: string; requestNumber: string }> {
  const res = await request(app).post("/api/requests").send({
    fullName: "WA Provider Test Customer", whatsapp: `+${CUSTOMER_WA}`, email: `wa-prov-${uid()}@example.invalid`,
    categoryId: CATEGORY, areaId: AREA, title, description: `${title} — details for testing`,
    agreeToTerms: true, timingType: "standard", inspectionAccepted: true, numAcUnits: 1,
  });
  expect(res.status).toBe(201);
  requestIds.push(res.body.requestId);
  return { id: res.body.requestId, requestNumber: res.body.requestNumber };
}

async function inviteFor(requestId: string) {
  const [inv] = await db.select().from(requestProviderInvitesTable)
    .where(and(eq(requestProviderInvitesTable.requestId, requestId), eq(requestProviderInvitesTable.providerId, providerId)));
  return inv;
}

const toJuan = () => h.sent.filter((s) => s.to === PROVIDER_WA);

describe("WhatsApp phase 2: providers", () => {
  beforeAll(async () => {
    configure(false);
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [PROVIDER_WA]);
    await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [PROVIDER_WA]);
    // Test providers from earlier runs with this number must not be matched.
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL WHERE regexp_replace(whatsapp, '\\D', '', 'g') = $1", [PROVIDER_WA]);
    await db.insert(providerAccountsTable).values({ id: accountId, email: `wa-provider-${uid()}@example.invalid` });
    await db.insert(providerProfilesTable).values({ id: providerId, accountId, displayName: "Juan Fixit", status: "active", whatsapp: "+297 555 0201" });
    await db.insert(providerServicesTable).values({ id: `ps-${providerId}`, providerId, categoryId: CATEGORY });
    await db.insert(providerAreasTable).values({ id: `pa-${providerId}`, providerId, areaId: AREA });
    await db.insert(providerAgreementsTable).values({ id: `pag-${providerId}`, providerId, agreementVersion: AGREEMENT_VERSION });
  });

  beforeEach(() => { h.sent = []; configure(false); });

  afterAll(async () => {
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [PROVIDER_WA]);
    await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [PROVIDER_WA]);
    await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [PROVIDER_WA]);
    await db.delete(providerResponsesTable).where(eq(providerResponsesTable.providerId, providerId)).catch(() => {});
    if (requestIds.length) await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE id = ANY($1)", [requestIds]);
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL, status = 'application_incomplete' WHERE id = $1", [providerId]).catch(() => {});
  });

  it("recognises the provider by profile number and turns job alerts on", async () => {
    await juan.say("Hi");
    expect(textOf(juan.last())).toContain("Juan Fixit");
    expect(ids(juan.last())).toEqual(["prov:alerts_on", "prov:invites", "menu:help"]);
    await juan.tap("prov:alerts_on");
    expect(textOf(juan.last())).toMatch(/alerts are on/i);
    const r = await pool.query("SELECT provider_id, provider_alerts_opt_in FROM wa_contacts WHERE wa_id = $1", [PROVIDER_WA]);
    expect(r.rows[0].provider_id).toBe(providerId);
    expect(r.rows[0].provider_alerts_opt_in).not.toBeNull();
  });

  it("gets a job card for a new request and sends a quote with labour and materials apart", async () => {
    const req = await customerRequest("Bedroom AC leaking");
    const card = await waitFor(() => toJuan().find((s) => textOf(s.body).includes(req.requestNumber)));
    const inv = await inviteFor(req.id);
    expect(ids(card.body)).toEqual([`pq:${inv.id}`, `pi:${inv.id}`, `pd:${inv.id}`]);
    expect(JSON.stringify(card.body)).not.toContain(CUSTOMER_WA); // the customer's number is never shown

    await juan.tap(`pq:${inv.id}`);
    expect(textOf(juan.last())).toMatch(/Labour price/);
    await juan.say("a lot");
    expect(textOf(juan.last())).toMatch(/amount in AWG/);
    await juan.say("AWG 150");
    expect(ids(juan.last())).toEqual(["pm:none"]);
    await juan.say("40,50");
    expect(ids(juan.last())).toEqual(["when:today", "when:tomorrow", "when:week"]);
    await juan.tap("when:week");
    expect(ids(juan.last())).toEqual(["pn:skip"]);
    await juan.say("Includes cleaning the drain line. 3 months warranty.");
    expect(textOf(juan.last())).toContain("Total: AWG 190.50");
    await juan.tap("pq:send");
    expect(textOf(juan.last())).toMatch(/Quote sent/);

    const [resp] = await db.select().from(providerResponsesTable)
      .where(and(eq(providerResponsesTable.requestId, req.id), eq(providerResponsesTable.providerId, providerId)));
    expect(resp.responseType).toBe("quote");
    const items = (typeof resp.lineItemsJson === "string" ? JSON.parse(resp.lineItemsJson) : resp.lineItemsJson) as Array<{ type: string; amountAwg: number }>;
    expect(items.map((i) => [i.type, i.amountAwg])).toEqual([["labour", 150], ["materials", 40.5]]);
    expect(resp.providerNotes).toContain("warranty");

    await juan.tap(`pq:${inv.id}`);
    expect(textOf(juan.last())).toMatch(/no longer open/);
  });

  it("passes on a job with a reason", async () => {
    const req = await customerRequest("Second AC making noise");
    await waitFor(() => toJuan().find((s) => textOf(s.body).includes(req.requestNumber)));
    const inv = await inviteFor(req.id);
    await juan.tap(`pd:${inv.id}`);
    expect(ids(juan.last())).toEqual(["dr:busy", "dr:scope", "dr:area"]);
    await juan.tap("dr:busy");
    expect(textOf(juan.last())).toMatch(/noted/);
    const [resp] = await db.select().from(providerResponsesTable)
      .where(and(eq(providerResponsesTable.requestId, req.id), eq(providerResponsesTable.providerId, providerId)));
    expect(resp.responseType).toBe("decline");
  });

  it("an unexpected answer in the inspection steps asks again instead of dropping it", async () => {
    const req = await customerRequest("AC needs a look first");
    await waitFor(() => toJuan().find((s) => textOf(s.body).includes(req.requestNumber)));
    const inv = await inviteFor(req.id);
    await juan.tap(`pi:${inv.id}`);
    await juan.say("hmm not sure");
    expect(ids(juan.last())).toEqual(["it:free", "it:paid", "it:deducted"]);
    await juan.say("free please");
    expect(textOf(juan.last())).toMatch(/check on site/);
    await juan.say("Need to see the outdoor unit");
    expect(ids(juan.last())).toEqual(["ip:send", "pq:cancel"]); // summary first, like quotes
    await juan.tap("ip:send");
    expect(textOf(juan.last())).toMatch(/Inspection offer sent/);
  });

  it("uses an approved template when the provider has not written for a day", async () => {
    await pool.query("UPDATE wa_contacts SET last_inbound_at = now() - interval '2 days' WHERE wa_id = $1", [PROVIDER_WA]);
    const req = await customerRequest("Third AC not cooling");
    const tpl = await waitFor(() => toJuan().find((s) => s.body["type"] === "template"));
    const template = tpl.body["template"] as { name: string; components: Array<{ type: string; parameters: Array<{ text?: string; payload?: string }> }> };
    expect(template.name).toBe("hasi_update"); // Utility, never a Marketing job-alert template
    expect(template.components[0].parameters.map((p) => p.text)).toEqual(["New opportunity"]);
    const inv = await inviteFor(req.id);
    expect(template.components.filter((c) => c.type === "button").map((c) => c.parameters[0].payload)).toEqual([`pv:${inv.id}`]);

    h.sent = [];
    await juan.send({ type: "button", button: { text: "Show me", payload: `pv:${inv.id}` } });
    expect(ids(juan.last())).toEqual([`pq:${inv.id}`, `pi:${inv.id}`, `pd:${inv.id}`]);
  });

  it("does not alert providers who paused alerts", async () => {
    await juan.tap("prov:alerts_off");
    h.sent = [];
    const req = await customerRequest("Fourth AC");
    await new Promise((r) => setTimeout(r, 600));
    expect(toJuan().filter((s) => JSON.stringify(s.body).includes(req.requestNumber))).toHaveLength(0);
  });
});
