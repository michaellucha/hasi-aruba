/**
 * Autonomy round (Michael, 17 Nov 2026), Hasi Public, no money:
 *  #6 a website on-call request shows the providers' answers without an admin (status bug);
 *  #5 unanswered requests: widen to the category, invite more and tell the customer, close after 7 days.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  customerRequestsTable, emailOutboxTable, notificationsTable, providerAgreementsTable, providerResponsesTable, requestStatusHistoryTable, providerAreasTable, providerProfilesTable, providerServicesTable,
  requestProviderInvitesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { AGREEMENT_VERSION } from "../lib/agreement.js";
import { followUpSteps, followUpUnansweredRequests } from "../lib/publicRequestFollowUp.js";

const tag = Math.random().toString(36).slice(2, 10);
const CATEGORY = "cat-016", AREA = "area-012";
const P1 = `pa-p1-${tag}`, P2 = `pa-p2-${tag}`;
const PROVIDERS = [P1, P2];
const requestIds: string[] = [];
const bearer = (id: string) => ({ authorization: `Bearer ${signToken({ sub: id, role: "provider", email: `${id}@test.invalid`, providerId: id }, 600)}` });

async function newRequest(over: Record<string, unknown> = {}) {
  const res = await request(app).post("/api/requests").send({
    fullName: "Autonomy Customer", whatsapp: "+2975550831", email: `pa-${tag}-${requestIds.length}@example.invalid`,
    categoryId: CATEGORY, areaId: AREA, title: "Ants in the kitchen", description: "Lots of ants in the kitchen cupboards",
    agreeToTerms: true, timingType: "standard", inspectionAccepted: false, ...over,
  });
  expect(res.status).toBe(201);
  const [row] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.requestNumber, res.body.requestNumber)).limit(1);
  requestIds.push(row.id);
  return { row, body: res.body };
}
const inviteOf = async (requestId: string, providerId: string) =>
  (await db.select().from(requestProviderInvitesTable).where(and(eq(requestProviderInvitesTable.requestId, requestId), eq(requestProviderInvitesTable.providerId, providerId))))[0];
/** A released request made `ageMs` ago, straight in the database (no release side effects). */
async function oldRequest(ageMs: number, over: Record<string, unknown> = {}) {
  const id = `pa-req-${tag}-${requestIds.length}`;
  requestIds.push(id);
  await db.insert(customerRequestsTable).values({
    id, requestNumber: `HA-PA-${tag}-${requestIds.length}`, fullName: "Old Customer", email: `pa-old-${tag}-${requestIds.length}@test.invalid`,
    whatsapp: "+2975550832", categoryId: CATEGORY, areaId: "area-011", title: "Wasps nest", description: "A wasps nest under the roof",
    status: "received", statusToken: `pa-st-${tag}-${requestIds.length}`, preferredLanguage: "es", earlyAccessReleased: true,
    createdAt: new Date(Date.now() - ageMs), ...over,
  } as typeof customerRequestsTable.$inferInsert);
  return id;
}
const invite = (requestId: string, providerId: string) => db.insert(requestProviderInvitesTable).values({
  id: `pa-inv-${requestId}-${providerId}`, requestId, providerId, inviteToken: `pa-tok-${requestId}-${providerId}`,
  expiresAt: new Date(Date.now() + 86_400_000), sentAt: new Date(), isEarlyAccess: false,
});
const H = 3_600_000;
const statusOf = async (id: string) => (await db.select({ s: customerRequestsTable.status }).from(customerRequestsTable).where(eq(customerRequestsTable.id, id)))[0].s;

describe("Hasi Public autonomy", () => {
  beforeAll(async () => {
    for (const id of PROVIDERS) {
      await db.insert(providerProfilesTable).values({ id, displayName: `Autonomy ${id}`, status: "active" });
      await db.insert(providerServicesTable).values({ id: `ps-${id}`, providerId: id, categoryId: CATEGORY });
      await db.insert(providerAreasTable).values({ id: `pa-${id}`, providerId: id, areaId: AREA });
      await db.insert(providerAgreementsTable).values({ id: `pag-${id}`, providerId: id, agreementVersion: AGREEMENT_VERSION });
    }
  });

  afterAll(async () => {
    if (requestIds.length) {
      for (const t of ["on_call_responses", "request_provider_invites", "request_opportunity_events", "request_status_history", "provider_responses", "request_media"]) {
        await pool.query(`DELETE FROM ${t} WHERE request_id = ANY($1)`, [requestIds]).catch(() => {});
      }
      await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [requestIds.map((r) => `%${r}%`)]).catch(() => {});
      await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [requestIds]).catch(() => {});
      await pool.query("DELETE FROM email_outbox WHERE id LIKE ANY($1)", [requestIds.map((r) => `%${r}%`)]).catch(() => {});
      await db.delete(customerRequestsTable).where(inArray(customerRequestsTable.id, requestIds)).catch(() => {});
    }
    await pool.query("DELETE FROM notifications WHERE recipient_id = ANY($1)", [PROVIDERS]).catch(() => {});
    await db.delete(providerAgreementsTable).where(inArray(providerAgreementsTable.providerId, PROVIDERS)).catch(() => {});
    await db.delete(providerServicesTable).where(inArray(providerServicesTable.providerId, PROVIDERS)).catch(() => {});
    await db.delete(providerAreasTable).where(inArray(providerAreasTable.providerId, PROVIDERS)).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, PROVIDERS)).catch(() => {});
  });

  describe("#6 website on-call request", () => {
    it("the first actionable answer moves a released (received) request on, so the customer sees the offer", async () => {
      const { row, body } = await newRequest({ timingType: "on_call", contactPerson: "Ann", contactNumberOncall: "+2975550831" });
      expect(row.status).toBe("received");
      const inv = await inviteOf(row.id, P1);
      expect(inv).toBeTruthy();
      // Before any answer the comparison page is live but empty.
      const before = await request(app).get(`/api/requests/comparison/${body.comparisonToken}`);
      expect(before.body.options ?? []).toHaveLength(0);
      const r = await request(app).post(`/api/provider/invites/${inv.inviteToken}/on-call-respond`).set(bearer(P1)).send({ responseType: "estimated_arrival", arrivalEstimateMinutes: 30 });
      expect(r.status).toBe(201);
      expect(await statusOf(row.id)).toBe("under_review");
      const cmp = await request(app).get(`/api/requests/comparison/${body.comparisonToken}`);
      expect(cmp.body.isPublished).not.toBe(false);
      expect(cmp.body.options).toHaveLength(1);
    });

    it("a decline or a question does not move it", async () => {
      const { row } = await newRequest({ timingType: "on_call", contactPerson: "Ann", contactNumberOncall: "+2975550831" });
      const inv = await inviteOf(row.id, P2);
      expect((await request(app).post(`/api/provider/invites/${inv.inviteToken}/on-call-respond`).set(bearer(P2)).send({ responseType: "declined" })).status).toBe(201);
      expect(await statusOf(row.id)).toBe("received");
    });
  });

  describe("#5 unanswered requests", () => {
    it("nobody matched: widened to the category in any area, with a bell for Hasi admins; once", async () => {
      const id = await oldRequest(40 * 60_000);
      await followUpUnansweredRequests(new Date(), { requestIds });
      expect(await followUpSteps(id)).toEqual(["auto_widened"]);
      const invited = (await db.select().from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.requestId, id))).map((i) => i.providerId);
      expect(invited.length).toBeGreaterThan(0);
      const [bell] = await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `public-followup:widened:${id}`));
      expect(bell).toBeTruthy();
      await followUpUnansweredRequests(new Date(), { requestIds });
      expect(await followUpSteps(id)).toEqual(["auto_widened"]);
    });

    it("no answer after 48 hours: more providers are invited and the customer is told in their language", async () => {
      const id = await oldRequest(49 * H);
      await invite(id, P1);
      await followUpUnansweredRequests(new Date(), { requestIds });
      expect(await followUpSteps(id)).toEqual(["auto_more_invited"]);
      const [mail] = await db.select().from(emailOutboxTable).where(eq(emailOutboxTable.id, `public-followup:more:${id}`));
      expect(mail.subject).toContain("Estamos buscando más proveedores");
      expect(mail.htmlBody).toContain(`/status/pa-st-${tag}`);
      expect(await statusOf(id)).toBe("received");
      await followUpUnansweredRequests(new Date(), { requestIds });
      expect((await followUpSteps(id)).filter((x) => x === "auto_more_invited")).toHaveLength(1);
    });

    it("a quote waiting for review counts as an answer: nothing happens", async () => {
      const id = await oldRequest(8 * 24 * H);
      await invite(id, P2);
      await db.insert(providerResponsesTable).values({ id: `pa-resp-${id}`, requestId: id, providerId: P2, responseType: "quote", status: "submitted", totalClientPrice: 100 } as typeof providerResponsesTable.$inferInsert);
      await followUpUnansweredRequests(new Date(), { requestIds });
      expect(await followUpSteps(id)).toEqual([]);
      expect(await statusOf(id)).toBe("received");
    });

    it("seven days without an answer: closed, open invites expired, the customer gets a send-it-again link, admins a notice", async () => {
      const id = await oldRequest(8 * 24 * H, { preferredLanguage: "en" });
      await invite(id, P1);
      await followUpUnansweredRequests(new Date(), { requestIds });
      expect(await statusOf(id)).toBe("cancelled");
      expect(await followUpSteps(id)).toEqual(["auto_expired"]);
      const [inv] = await db.select().from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.requestId, id));
      expect(inv.status).toBe("expired");
      const hist = await db.select().from(requestStatusHistoryTable).where(eq(requestStatusHistoryTable.requestId, id));
      expect(hist.map((x) => x.notes).join(" ")).toContain("no provider answered within 7 days");
      const [mail] = await db.select().from(emailOutboxTable).where(eq(emailOutboxTable.id, `public-followup:expired:${id}`));
      expect(mail.subject).toContain("We closed your request");
      expect(mail.htmlBody).toContain(`/request?category=${CATEGORY}`);
      const [bell] = await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `public-followup:expired:${id}`));
      expect(bell.body).toContain("Nothing to do");
    });

    it("a request an admin paused is left alone", async () => {
      const id = await oldRequest(8 * 24 * H, { autoReleasePaused: true });
      await followUpUnansweredRequests(new Date(), { requestIds });
      expect(await followUpSteps(id)).toEqual([]);
      expect(await statusOf(id)).toBe("received");
    });
  });
});
