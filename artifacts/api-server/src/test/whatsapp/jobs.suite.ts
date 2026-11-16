/** Phase 5: booking and completion on WhatsApp. Runs inside whatsapp.test.ts. */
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
import { sendAppointmentCard } from "../../lib/whatsapp/bot/jobs.js";
import { buttonIds, configure, h, linkRequest, person, textOf, uid, waitFor } from "./harness.js";

const ROSA = "2975550501";   // customer
const TOM = "2975550502";    // provider
const CATEGORY = "cat-003";
const AREA = "area-005";
const accountId = `acct-wj-${uid()}`;
const providerId = `prov-wj-${uid()}`;
const providerEmail = `wa-jobs-${uid()}@example.invalid`;
const rosa = person(ROSA, "Rosa Cliente");
const tom = person(TOM, "Tom Tecnico");
let requestId = "";
let jobId = "";

const lastFor = (wa: string, pred: (b: Record<string, unknown>) => boolean) =>
  [...h.sent].reverse().find((s) => s.to === wa && pred(s.body));

describe("WhatsApp phase 5: booking and completion", () => {
  beforeAll(async () => {
    configure(false);
    for (const wa of [ROSA, TOM]) {
      await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [wa]);
      await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [wa]);
    }
    await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE regexp_replace(whatsapp, '\\D', '', 'g') = $1", [ROSA]);
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL WHERE regexp_replace(whatsapp, '\\D', '', 'g') = $1", [TOM]);
    await db.insert(providerAccountsTable).values({ id: accountId, email: providerEmail });
    await db.insert(providerProfilesTable).values({ id: providerId, accountId, displayName: "Tom Tecnico", status: "active", whatsapp: `+${TOM}` });
    await db.insert(providerServicesTable).values({ id: `ps-${providerId}`, providerId, categoryId: CATEGORY });
    await db.insert(providerAreasTable).values({ id: `pa-${providerId}`, providerId, areaId: AREA });
    await db.insert(providerAgreementsTable).values({ id: `pag-${providerId}`, providerId, agreementVersion: AGREEMENT_VERSION });
    await rosa.say("Hello");
    await tom.say("Hi");
    await tom.tap("prov:alerts_on");

    const res = await request(app).post("/api/requests").send({
      fullName: "Rosa Cliente", whatsapp: `+${ROSA}`, email: `wa-jobs-cust-${uid()}@example.invalid`,
      categoryId: CATEGORY, areaId: AREA, title: "Kitchen AC broken", description: "Kitchen AC will not start",
      agreeToTerms: true, timingType: "standard", inspectionAccepted: true, numAcUnits: 1, preferredLanguage: "en",
    });
    requestId = res.body.requestId;
    await linkRequest(ROSA, requestId);
    const [inv] = await db.select().from(requestProviderInvitesTable)
      .where(and(eq(requestProviderInvitesTable.requestId, requestId), eq(requestProviderInvitesTable.providerId, providerId)));
    await request(app).post(`/api/provider/invites/${inv.inviteToken}/respond`).set("authorization", `Bearer ${providerBearer({ accountId, email: providerEmail, providerId })}`).send({
      responseType: "quote", quoteTitle: "AC", earliestAvailability: "Tomorrow",
      lineItemsJson: [{ type: "labour", description: "Labour", qty: 1, unitPrice: 250 }],
    });
  });

  beforeEach(() => { configure(false); });

  afterAll(async () => {
    for (const wa of [ROSA, TOM]) {
      await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [wa]);
      await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [wa]);
      await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [wa]);
    }
    await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE id = $1 AND status <> 'completed'", [requestId]);
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL, status = 'application_incomplete' WHERE id = $1", [providerId]);
  });

  it("tells the chosen provider, who proposes a time the customer confirms", async () => {
    h.sent = [];
    const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, requestId));
    const cmp = await request(app).get(`/api/requests/comparison/${req.comparisonToken}`);
    await request(app).post(`/api/requests/comparison/${req.comparisonToken}/select`).send({ responseId: cmp.body.options[0].responseId });
    const [job] = await db.select().from(jobsTable).where(eq(jobsTable.requestId, requestId));
    jobId = job.id;

    const card = await waitFor(() => lastFor(TOM, (b) => buttonIds(b).includes(`pj:propose:${jobId}`)));
    expect(textOf(card.body)).toMatch(/You were chosen/);

    // The chosen provider never gets the customer's phone number, WhatsApp number or email
    // (Michael, 15 Nov: with those a provider takes the client outside Hasi): a short name only.
    const bearer = `Bearer ${providerBearer({ accountId, email: providerEmail, providerId })}`;
    const detail = await request(app).get(`/api/provider/jobs/${jobId}`).set("authorization", bearer);
    expect(detail.status).toBe(200);
    expect(detail.body.contactRevealedAt).toBeTruthy(); // selected: this is when the contact used to be revealed
    expect(detail.body.request.customerName).toBe("Rosa C.");
    const list = await request(app).get("/api/provider/jobs").set("authorization", bearer);
    for (const body of [JSON.stringify(detail.body), JSON.stringify(list.body)]) {
      expect(body).not.toContain(ROSA);
      expect(body).not.toContain(ROSA.slice(3));
      expect(body).not.toContain(req.email);
      expect(body).not.toContain("Rosa Cliente");
      expect(body).not.toMatch(/customerWhatsapp|customerEmail|contactNumberOncall|antiBypass/);
    }
    // Nor does any WhatsApp message to the provider.
    expect(JSON.stringify(h.sent.filter((x) => x.to === TOM))).not.toContain(ROSA);

    await tom.tap(`pj:propose:${jobId}`);
    const dayButtons = buttonIds(tom.last());
    expect(dayButtons).toHaveLength(3);
    await tom.tap(dayButtons[1]); // tomorrow
    expect(buttonIds(tom.last())).toContain("pt:time:14:00");
    await tom.pick("pt:time:14:00");
    expect(textOf(tom.last())).toMatch(/Proposed/);

    const [after] = await db.select().from(jobsTable).where(eq(jobsTable.id, jobId));
    expect(after.proposedAppointmentAt).not.toBeNull();
    // 14:00 in Aruba is 18:00 UTC.
    expect(after.proposedAppointmentAt!.getUTCHours()).toBe(18);

    const appt = await waitFor(() => lastFor(ROSA, (b) => buttonIds(b).includes(`ap:ok:${jobId}`)));
    expect(textOf(appt.body)).toContain("Tom Tecnico");
    // Persona run: an older customer types the answer instead of tapping.
    // A greeting with a question is not a yes (Hasi Check on 312a688): the visit stays open.
    await rosa.say("Bon dia, a ki ora e ta bin?");
    expect((await db.select().from(jobsTable).where(eq(jobsTable.id, jobId)))[0].appointmentConfirmedAt).toBeNull();
    // The card must be the last thing the bot sent: after other messages a "si" is not taken as the card's answer.
    await rosa.say("si");
    expect((await db.select().from(jobsTable).where(eq(jobsTable.id, jobId)))[0].appointmentConfirmedAt).toBeNull();
    // With the card as the last message, a typed yes is the answer to it.
    await sendAppointmentCard(ROSA, "en", jobId);
    await rosa.say("si ta bon mi ta na cas");
    expect(textOf(rosa.last())).toMatch(/Visit confirmed/);
    const [confirmed] = await db.select().from(jobsTable).where(eq(jobsTable.id, jobId));
    expect(confirmed.appointmentConfirmedAt).not.toBeNull();
  });

  it("a stray text right after a bot step is not sent to a job chat on its own", async () => {
    h.sent = [];
    await tom.say("fifty");
    const pick = buttonIds(tom.last());
    expect(pick).toContain("chat:pick:none");
    expect(pick.some((id) => id.startsWith("chat:pick:") && id !== "chat:pick:none")).toBe(true);
    // The job row says which job it is (area · title), not just "the customer".
    const rows = ((tom.last()["interactive"] as { action: { sections: Array<{ rows: Array<{ id: string; description?: string }> }> } })
      .action.sections.flatMap((s) => s.rows)).filter((r) => r.id !== "chat:pick:none");
    expect(rows.every((r) => !!r.description && r.description.includes(" · "))).toBe(true);
    await tom.tap("chat:pick:none");
    expect(textOf(tom.last())).toMatch(/wasn't sent/);
    // The next stray text is asked about again, even with recent chat activity.
    await tom.say("Need to check the outdoor unit please");
    expect(buttonIds(tom.last())).toContain("chat:pick:none");
    await tom.tap("chat:pick:none");
    // Even after the 3-minute window: still asked, until a job is picked or a chat message is answered.
    await pool.query("UPDATE wa_contacts SET state = jsonb_set(state, '{data,askJobAt}', to_jsonb((extract(epoch from now()) * 1000 - 600000)::bigint)) WHERE wa_id = $1", [TOM]);
    await tom.say("50");
    expect(buttonIds(tom.last())).toContain("chat:pick:none");
    await tom.tap("chat:pick:none");
    await new Promise((r) => setTimeout(r, 300));
    expect(h.sent.some((s) => s.to === ROSA && JSON.stringify(s.body).includes("fifty"))).toBe(false);
  });

  it("several stray texts before picking a job all go in, in order", async () => {
    h.sent = [];
    await pool.query("UPDATE wa_contacts SET state = jsonb_set(state, '{data,askJobAt}', to_jsonb((extract(epoch from now()) * 1000)::bigint)) WHERE wa_id = $1", [TOM]);
    await tom.say("First note for the customer");
    await tom.say("Second note for the customer");
    const jobRow = buttonIds(tom.last()).find((id) => id.startsWith("chat:pick:") && id !== "chat:pick:none")!;
    await tom.tap(jobRow);
    const toRosa = await waitFor(() => {
      const xs = h.sent.filter((s) => s.to === ROSA && s.body["type"] === "text").map((s) => textOf(s.body));
      return xs.some((x) => x.includes("Second note")) ? xs : null;
    });
    const i1 = toRosa.findIndex((x) => x.includes("First note"));
    const i2 = toRosa.findIndex((x) => x.includes("Second note"));
    expect(i1).toBeGreaterThanOrEqual(0);
    expect(i1).toBeLessThan(i2);
  });

  it("lets the provider mark the job done and the customer confirm the amount paid", async () => {
    h.sent = [];
    await tom.tap(`pj:done:${jobId}`);
    expect(textOf(tom.last())).toMatch(/Final price/);
    await tom.say("250");
    expect(buttonIds(tom.last())).toEqual(["jn:skip"]);
    await tom.say("Replaced the capacitor, 6 months warranty");
    expect(textOf(tom.last())).toMatch(/Marked as done: AWG 250/);

    const done = await waitFor(() => lastFor(ROSA, (b) => buttonIds(b).includes(`cd:ok:${jobId}`)));
    expect(textOf(done.body)).toContain("AWG 250");
    // A yes with another amount than the card's does not confirm money (Hasi Check: "si pagué 175" on 150).
    h.sent = [];
    await rosa.say("si pagué 175");
    expect(buttonIds(rosa.last())).toContain(`cd:ok:${jobId}`);
    expect((await db.select().from(jobsTable).where(eq(jobsTable.id, jobId)))[0].status).toBe("completion_pending");
    // A long "yes" story without the amount does not confirm money: the card comes again with a hint.
    h.sent = [];
    await rosa.say("yes he came and he was very friendly and the airco is cold again thank you");
    expect(h.sent.filter((x) => x.to === ROSA).map((x) => textOf(x.body))[0]).toMatch(/tap one of the buttons/);
    expect(buttonIds(rosa.last())).toContain(`cd:ok:${jobId}`);
    expect((await db.select().from(jobsTable).where(eq(jobsTable.id, jobId)))[0].status).toBe("completion_pending");
    await rosa.tap(`cd:amt:${jobId}`);
    expect(textOf(rosa.last())).toMatch(/How much/);
    await rosa.say("AWG 240");
    expect(textOf(lastFor(ROSA, (b) => b["type"] === "text")!.body)).toMatch(/Thank you/);

    const doc = await waitFor(() => lastFor(ROSA, (b) => b["type"] === "document"));
    expect((doc.body["document"] as { filename: string }).filename).toMatch(/summary\.pdf$/);

    const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, requestId));
    expect(req.status).toBe("completed");
    const [job] = await db.select().from(jobsTable).where(eq(jobsTable.id, jobId));
    expect(job.status).toBe("completed");
  });

  it("an old Confirm button does not confirm twice or resend the summary", async () => {
    h.sent = [];
    await rosa.tap(`cd:ok:${jobId}`);
    expect(textOf(rosa.last())).toMatch(/already confirmed/);
    expect(h.sent.filter((s) => s.to === ROSA && s.body["type"] === "document")).toHaveLength(0);
  });

  it("a provider's old number loses access when the profile number changes", async () => {
    await pool.query("UPDATE provider_profiles SET whatsapp = '+2975550599' WHERE id = $1", [providerId]);
    h.sent = [];
    await tom.say("Hi");
    // Customer flow, not the provider menu: with no jobs of his own, straight to "What's the problem?".
    expect(textOf(tom.last())).toMatch(/What (is|'s) the problem/);
    expect(buttonIds(tom.last())).not.toContain("prov:alerts_on");
    const r = await pool.query("SELECT provider_id FROM wa_contacts WHERE wa_id = $1", [TOM]);
    expect(r.rows[0].provider_id).toBeNull();
    await pool.query("UPDATE provider_profiles SET whatsapp = $2 WHERE id = $1", [providerId, `+${TOM}`]);
  });

  it("does not let another number act on the job", async () => {
    h.sent = [];
    const stranger = person("2975550503", "Stranger");
    await stranger.say("Hello");
    await stranger.tap(`cd:ok:${jobId}`);
    expect(textOf(stranger.last())).toMatch(/isn't available/);
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = '2975550503'");
    await pool.query("DELETE FROM wa_messages WHERE wa_id = '2975550503'");
  });
});
