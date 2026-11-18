/**
 * Autonomy round (Michael, 17 Nov 2026), Hasi Public, no money:
 *  #6 a website on-call request shows the providers' answers without an admin (status bug);
 *  #5 unanswered requests: widen to the category, invite more and tell the customer, close after 7 days;
 *  #8 (no money) "Not yet" goes back to the provider; "Issue" alerts admins, who resolve it without changing
 *     any amount or fee.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  customerRequestsTable, emailOutboxTable, jobsTable, providerFeeEntriesTable, notificationsTable, providerAgreementsTable, providerResponsesTable, requestStatusHistoryTable, providerAreasTable, providerProfilesTable, providerServicesTable,
  requestProviderInvitesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { AGREEMENT_VERSION } from "../lib/agreement.js";
import { expireRequest, followUpSteps, followUpUnansweredRequests, setFollowUpCustomerSenderForTests } from "../lib/publicRequestFollowUp.js";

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
/** The follow-up cut-off for these tests (production: FOLLOW_UP_FROM, the deploy day). */
const SINCE = new Date(Date.now() - 30 * 24 * H);
const admin = { authorization: `Bearer ${signToken({ sub: `pa-admin-${tag}`, role: "admin", email: `pa-admin-${tag}@test.invalid` }, 600)}` };
const jobIds: string[] = [];
/** A job the provider marked done: the customer is asked to confirm (token returned). */
async function doneJob() {
  const token = `pa-ct-${tag}-${jobIds.length}`;
  const id = await oldRequest(3 * 24 * H, { status: "completion_pending", confirmationToken: token });
  const jobId = `pa-job-${tag}-${jobIds.length}`;
  jobIds.push(jobId);
  await db.insert(jobsTable).values({ id: jobId, jobNumber: `JOB-PA-${tag}-${jobIds.length}`, requestId: id, providerId: P1, status: "completion_pending", finalPrice: 150, completionPendingAt: new Date() } as typeof jobsTable.$inferInsert);
  return { id, jobId, token };
}
const jobStatus = async (id: string) => (await db.select({ s: jobsTable.status }).from(jobsTable).where(eq(jobsTable.id, id)))[0].s;
const bell = async (key: string) => (await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, key)))[0];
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
    if (jobIds.length) {
      for (const t of ["completion_confirmations", "job_status_history", "provider_fee_entries"]) await pool.query(`DELETE FROM ${t} WHERE job_id = ANY($1)`, [jobIds]).catch(() => {});
      await pool.query("UPDATE jobs SET response_id = NULL WHERE id = ANY($1)", [jobIds]).catch(() => {});
      await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [jobIds.map((j) => `%${j}%`)]).catch(() => {});
      await pool.query("DELETE FROM email_outbox WHERE id LIKE ANY($1)", [jobIds.map((j) => `%${j}%`)]).catch(() => {});
      await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [jobIds]).catch(() => {});
      await db.delete(jobsTable).where(inArray(jobsTable.id, jobIds)).catch(() => {});
    }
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
      await followUpUnansweredRequests(new Date(), { requestIds, since: SINCE });
      expect(await followUpSteps(id)).toEqual(["auto_widened"]);
      const invited = (await db.select().from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.requestId, id))).map((i) => i.providerId);
      expect(invited.length).toBeGreaterThan(0);
      const [bell] = await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `public-followup:widened:${id}`));
      expect(bell).toBeTruthy();
      await followUpUnansweredRequests(new Date(), { requestIds, since: SINCE });
      expect(await followUpSteps(id)).toEqual(["auto_widened"]);
    });

    it("no answer after 48 hours: more providers are invited and the customer is told in their language", async () => {
      const id = await oldRequest(49 * H);
      await invite(id, P1);
      await followUpUnansweredRequests(new Date(), { requestIds, since: SINCE });
      expect(await followUpSteps(id)).toEqual(["auto_more_invited"]);
      const [mail] = await db.select().from(emailOutboxTable).where(eq(emailOutboxTable.id, `public-followup:more:${id}`));
      expect(mail.subject).toContain("Estamos buscando más proveedores");
      expect(mail.htmlBody).toContain(`/status/pa-st-${tag}`);
      expect(await statusOf(id)).toBe("received");
      await followUpUnansweredRequests(new Date(), { requestIds, since: SINCE });
      expect((await followUpSteps(id)).filter((x) => x === "auto_more_invited")).toHaveLength(1);
    });

    it("a quote waiting for review counts as an answer: nothing happens", async () => {
      const id = await oldRequest(8 * 24 * H);
      await invite(id, P2);
      await db.insert(providerResponsesTable).values({ id: `pa-resp-${id}`, requestId: id, providerId: P2, responseType: "quote", status: "submitted", totalClientPrice: 100 } as typeof providerResponsesTable.$inferInsert);
      await followUpUnansweredRequests(new Date(), { requestIds, since: SINCE });
      expect(await followUpSteps(id)).toEqual([]);
      expect(await statusOf(id)).toBe("received");
    });

    it("seven days without an answer: closed, open invites expired, the customer gets a send-it-again link, admins a notice", async () => {
      const id = await oldRequest(8 * 24 * H, { preferredLanguage: "en" });
      await invite(id, P1);
      await followUpUnansweredRequests(new Date(), { requestIds, since: SINCE });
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
      await followUpUnansweredRequests(new Date(), { requestIds, since: SINCE });
      expect(await followUpSteps(id)).toEqual([]);
      expect(await statusOf(id)).toBe("received");
    });

    it("M3: each step is claimed before anyone is told: passes running at once tell the customer once", async () => {
      const sent: string[] = [];
      setFollowUpCustomerSenderForTests(async (_id, o) => { sent.push(o.eventKey); });
      try {
        const id = await oldRequest(8 * 24 * H, { preferredLanguage: "en" });
        const more = await oldRequest(49 * H);
        await invite(more, P1);
        const ids = [id, more];
        await Promise.all([1, 2, 3].map(() => followUpUnansweredRequests(new Date(), { requestIds: ids, since: SINCE })));
        expect(sent.filter((k) => k === `public-followup:expired:${id}`)).toHaveLength(1);
        expect(sent.filter((k) => k === `public-followup:more:${more}`)).toHaveLength(1);
        expect(await followUpSteps(id)).toEqual(["auto_expired"]);
        expect(await followUpSteps(more)).toEqual(["auto_more_invited"]);
        const hist = await db.select().from(requestStatusHistoryTable).where(and(eq(requestStatusHistoryTable.requestId, id), eq(requestStatusHistoryTable.status, "cancelled")));
        expect(hist).toHaveLength(1);
      } finally {
        setFollowUpCustomerSenderForTests(null);
      }
    });

    it("M3: a close that cannot be claimed (a provider answered, or the request moved on) never tells the customer it was closed", async () => {
      const sent: string[] = [];
      setFollowUpCustomerSenderForTests(async (_id, o) => { sent.push(o.eventKey); });
      try {
        const answered = await oldRequest(8 * 24 * H);
        const [row] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, answered));
        // The provider answers after the pass read the request.
        await db.insert(providerResponsesTable).values({ id: `pa-resp-${answered}`, requestId: answered, providerId: P2, responseType: "quote", status: "submitted", totalClientPrice: 90 } as typeof providerResponsesTable.$inferInsert);
        expect(await expireRequest(row, new Date())).toBe(false);
        const moved = await oldRequest(8 * 24 * H);
        const [row2] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, moved));
        await db.update(customerRequestsTable).set({ status: "under_review" }).where(eq(customerRequestsTable.id, moved));
        expect(await expireRequest(row2, new Date())).toBe(false);
        expect(sent).toEqual([]);
        expect([await statusOf(answered), await statusOf(moved)]).toEqual(["received", "under_review"]);
        expect([...(await followUpSteps(answered)), ...(await followUpSteps(moved))]).toEqual([]);
        expect(await db.select().from(emailOutboxTable).where(inArray(emailOutboxTable.id, [`public-followup:expired:${answered}`, `public-followup:expired:${moved}`]))).toHaveLength(0);
      } finally {
        setFollowUpCustomerSenderForTests(null);
      }
    });

    it("nice-to-have 4: after 48 hours with nobody new to invite, the customer is not told 'more providers'; admins get a bell", async () => {
      const sent: string[] = [];
      setFollowUpCustomerSenderForTests(async (_id, o) => { sent.push(o.eventKey); });
      try {
        const id = await oldRequest(49 * H);
        await invite(id, P1);
        await invite(id, P2);
        await followUpUnansweredRequests(new Date(), { requestIds: [id], since: SINCE });
        expect(await followUpSteps(id)).toEqual(["auto_more_invited"]);
        expect(sent).toEqual([]);
        expect(await db.select().from(emailOutboxTable).where(eq(emailOutboxTable.id, `public-followup:more:${id}`))).toHaveLength(0);
        expect((await bell(`public-followup:more-none:${id}`))?.recipientType).toBe("admin");
      } finally {
        setFollowUpCustomerSenderForTests(null);
      }
    });

    it("D1: requests made before the cut-off are left untouched and listed once, in one admin notice bell", async () => {
      const before = await oldRequest(8 * 24 * H), before2 = await oldRequest(3 * 24 * H);
      const after = await oldRequest(40 * 60_000);
      const cutoff = new Date(Date.now() - 2 * 24 * H);
      const ids = [before, before2, after];
      await followUpUnansweredRequests(new Date(), { requestIds: ids, since: cutoff });
      await followUpUnansweredRequests(new Date(), { requestIds: ids, since: cutoff });
      expect([await followUpSteps(before), await followUpSteps(before2)]).toEqual([[], []]);
      expect([await statusOf(before), await statusOf(before2)]).toEqual(["received", "received"]);
      expect(await followUpSteps(after)).toEqual(["auto_widened"]);
      const bells = await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `public-followup:backlog:${cutoff.toISOString()}`));
      expect(bells).toHaveLength(1);
      const number = async (id: string) => (await db.select({ n: customerRequestsTable.requestNumber }).from(customerRequestsTable).where(eq(customerRequestsTable.id, id)))[0].n;
      expect(bells[0].body).toContain("2 open requests");
      expect(bells[0].body).toContain(`${await number(before)}, ${await number(before2)}`);
      expect(bells[0].body).not.toContain(await number(after));
      expect(bells[0].recipientType).toBe("admin");
      await pool.query("DELETE FROM notifications WHERE event_key = $1", [`public-followup:backlog:${cutoff.toISOString()}`]);
    });
  });

  describe("#8 Not yet / Issue (no money)", () => {
    it("Not yet: the job goes back to the provider at once, who is asked to finish; marking it done again asks the customer again", async () => {
      const { id, jobId, token } = await doneJob();
      const r = await request(app).post(`/api/requests/confirm/${token}`).send({ outcome: "not_completed" });
      expect(r.status).toBe(200);
      expect(await jobStatus(jobId)).toBe("work_in_progress");
      expect(await statusOf(id)).toBe("work_in_progress");
      expect(await bell(`public-completion:not_yet:${jobId}`)).toBeTruthy();
      const again = await request(app).post(`/api/provider/jobs/${jobId}/complete`).set(bearer(P1)).send({});
      expect(again.status).toBe(200);
      expect(again.body.confirmationToken).not.toBe(token);
      expect(await jobStatus(jobId)).toBe("completion_pending");
      expect(await statusOf(id)).toBe("completion_pending");
      expect(await db.select().from(providerFeeEntriesTable).where(eq(providerFeeEntriesTable.jobId, jobId))).toHaveLength(0);
    });

    it("Issue: Hasi admins get a bell at once; 'ask the customer to confirm again' sends a new link and changes no amount or fee", async () => {
      const { id, jobId, token } = await doneJob();
      expect((await request(app).post(`/api/requests/confirm/${token}`).send({ outcome: "issue", issueDescription: "Still leaking, call me on +297 555 1234" })).status).toBe(200);
      expect(await jobStatus(jobId)).toBe("dispute");
      const b = await bell(`public-completion:issue:${jobId}`);
      expect(b.body).toContain("Still leaking");
      expect(b.body).not.toContain("555 1234");
      const detail = await request(app).get(`/api/admin/requests/${id}`).set(admin);
      expect(detail.body.job).toMatchObject({ id: jobId, status: "dispute", lastCompletionAnswer: { outcome: "issue" } });
      expect((await request(app).post(`/api/admin/jobs/${jobId}/resolve-issue`).set(admin).send({ action: "close" })).status).toBe(400);
      const res = await request(app).post(`/api/admin/jobs/${jobId}/resolve-issue`).set(admin).send({ action: "confirm_again", note: "Talked to both" });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("completion_pending");
      const [job] = await db.select().from(jobsTable).where(eq(jobsTable.id, jobId));
      expect(job.finalPrice).toBe(150);
      const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, id));
      expect(req.status).toBe("completion_pending");
      expect(req.confirmationToken).not.toBe(token);
      expect(await db.select().from(providerFeeEntriesTable).where(eq(providerFeeEntriesTable.jobId, jobId))).toHaveLength(0);
      const [mail] = await db.select().from(emailOutboxTable).where(eq(emailOutboxTable.id, `public-completion:confirm-again:${jobId}:r1`));
      expect(mail.htmlBody).toContain(`/confirm/${req.confirmationToken}`);
      // Not in dispute any more: nothing to resolve.
      expect((await request(app).post(`/api/admin/jobs/${jobId}/resolve-issue`).set(admin).send({ action: "confirm_again" })).status).toBe(409);
    });

    it("nice-to-have 8: a completed job marked done and confirmed again gets no second Hasi fee entry (same amount)", async () => {
      const { id, jobId, token } = await doneJob();
      const respId = `pa-resp-fee-${jobId}`;
      await db.insert(providerResponsesTable).values({ id: respId, requestId: id, providerId: P1, responseType: "quote", status: "selected", totalClientPrice: 150, estimatedHasiFee: 15 } as typeof providerResponsesTable.$inferInsert);
      await db.update(jobsTable).set({ responseId: respId }).where(eq(jobsTable.id, jobId));
      expect((await request(app).post(`/api/requests/confirm/${token}`).send({ outcome: "confirmed" })).status).toBe(200);
      const fees = async () => db.select().from(providerFeeEntriesTable).where(eq(providerFeeEntriesTable.jobId, jobId));
      expect((await fees()).map((f) => [f.entryType, f.amountAwg])).toEqual([["hasi_fee", 15]]);
      // A completed job cannot be marked done again: no new confirmation, no reopening, no second fee.
      const again = await request(app).post(`/api/provider/jobs/${jobId}/complete`).set(bearer(P1)).send({});
      expect(again.status).toBe(409);
      expect(await jobStatus(jobId)).toBe("completed");
      expect(await statusOf(id)).toBe("completed");
      expect((await fees()).map((f) => [f.entryType, f.amountAwg])).toEqual([["hasi_fee", 15]]);
    });

    it("marking a job done twice while the customer is still asked sends nothing new", async () => {
      const { id, jobId, token } = await doneJob();
      const again = await request(app).post(`/api/provider/jobs/${jobId}/complete`).set(bearer(P1)).send({ finalPrice: 999 });
      expect(again.status).toBe(409);
      expect(again.body.status).toBe("completion_pending");
      const [job] = await db.select().from(jobsTable).where(eq(jobsTable.id, jobId));
      expect(job.finalPrice).toBe(150); // amount unchanged
      const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, id));
      expect(req.confirmationToken).toBe(token); // the customer's link still works
    });

    it("Issue sent back to the provider: work in progress again and the provider is asked to fix it", async () => {
      const { id, jobId, token } = await doneJob();
      await request(app).post(`/api/requests/confirm/${token}`).send({ outcome: "issue", issueDescription: "Paint is patchy" });
      const res = await request(app).post(`/api/admin/jobs/${jobId}/resolve-issue`).set(admin).send({ action: "back_to_provider" });
      expect(res.status).toBe(200);
      expect(await jobStatus(jobId)).toBe("work_in_progress");
      expect(await statusOf(id)).toBe("work_in_progress");
      expect(await bell(`public-completion:issue_back:${jobId}:r1`)).toBeTruthy();
    });
  });
});
