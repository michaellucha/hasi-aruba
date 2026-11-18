/**
 * Autonomy round (Michael, 17 Nov 2026): every Lucha job gets the hands-off flow. A job for a hands-off
 * organization made in Hasi's org portal, by a Hasi admin or by a provider gets a case (lib/orgHandsOffCases):
 * luchaCaseId hasi:<assignmentId>, case.created with what Lucha needs for a work order, then the existing
 * hands-off offers. A provider-created job (already accepted) is never offered again. Other organizations
 * are unchanged.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentInvitesTable, directAssignmentsTable, directCaseEventsTable, directCasesTable, directClientOrganizationsTable,
  directCaseStaffActionsTable, directClientOrgPropertiesTable, directClientOrgProvidersTable, jobConversationsTable, jobMessagesTable, luchaPropertiesTable, notificationsTable, orgAccountsTable,
  orgStaffMembersTable, providerAccountsTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { arubaMinutes } from "../lib/orgNightDispatch.js";
import { handsOffTick } from "../lib/orgHandsOff.js";
import { areaOf, ensureHandsOffCase, tradeOf, urgencyOf } from "../lib/orgHandsOffCases.js";
import { syncCase } from "../lib/orgCaseSync.js";
import { resolveStaffAction, staffActionTick } from "../lib/orgStaffActions.js";
import { sendDirectNudges } from "../lib/directNudges.js";
import { staffActionCard } from "../lib/whatsapp/staffNotify.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `hoc-org-${tag}`, OFF = `hoc-off-${tag}`, HOME = `hoc-home-${tag}`, EXT = `ext-${tag}`;
const COLIN = `hoc-colin-${tag}`, OSCAR = `hoc-oscar-${tag}`;
const ANA = `hoc-ana-${tag}`, BEN = `hoc-ben-${tag}`;
const admin = { authorization: `Bearer ${signToken({ sub: `hoc-admin-${tag}`, role: "admin", email: `hoc-admin-${tag}@test.invalid` }, 600)}` };
const orgUser = (sub: string, orgId: string) => ({ authorization: `Bearer ${signToken({ sub, role: "org_user", email: `${sub}@test.invalid`, orgId, orgRole: "manager" }, 600)}` });
const provider = (id: string) => ({ authorization: `Bearer ${signToken({ sub: id, role: "provider", email: `${id}@test.invalid`, providerId: id }, 600)}` });

const fmt = (x: number) => `${String(Math.floor(((x + 1440) % 1440) / 60)).padStart(2, "0")}:${String(((x + 1440) % 1440) % 60).padStart(2, "0")}`;
const day = () => { const m = arubaMinutes(new Date()); process.env.NIGHT_DISPATCH_HOURS = `${fmt(m + 600)}-${fmt(m + 660)}`; };

const caseOf = async (assignmentId: string) => {
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId));
  const [c] = a?.caseId ? await db.select().from(directCasesTable).where(eq(directCasesTable.id, a.caseId)) : [];
  return { a, c };
};
const eventsOf = async (caseId: string, type?: string) => db.select().from(directCaseEventsTable)
  .where(and(eq(directCaseEventsTable.caseId, caseId), ...(type ? [eq(directCaseEventsTable.type, type)] : []))).orderBy(directCaseEventsTable.sequence);

describe("hands-off cases for jobs made in Hasi (org portal, admin, provider)", () => {
  beforeAll(async () => {
    await db.insert(directClientOrganizationsTable).values([
      { id: ORG, name: "Lucha Cases Test", financeEmail: `${ORG}@test.invalid`, integrationBaseUrl: "https://lucha.test", handsOff: true },
      { id: OFF, name: "Other Org Test", financeEmail: `${OFF}@test.invalid` },
    ]);
    await db.insert(luchaPropertiesTable).values({ id: HOME, name: "Safir 4", address: "Safir 4, Noord", createdBy: "test" });
    await db.insert(directClientOrgPropertiesTable).values([
      { id: `hoc-rel-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true, externalPropertyId: EXT },
      { id: `hoc-rel2-${tag}`, clientOrgId: OFF, luchaPropertyId: HOME, enabled: true },
    ]);
    await db.insert(orgAccountsTable).values([
      { id: COLIN, orgId: ORG, email: `${COLIN}@test.invalid`, name: "Colin", role: "manager" },
      { id: OSCAR, orgId: OFF, email: `${OSCAR}@test.invalid`, name: "Oscar", role: "manager" },
    ]);
    for (const [id, wa] of [[ANA, "2975550821"], [BEN, "2975550822"]] as const) {
      await db.insert(providerAccountsTable).values({ id: `acct-${id}`, email: `${id}@test.invalid` });
      await db.insert(providerProfilesTable).values({
        id, accountId: `acct-${id}`, displayName: id === ANA ? "Ana Fix" : "Ben Build", email: `${id}@test.invalid`, status: "active",
        hasDirectApproved: true, whatsapp: `+${wa}`, whatsappVerifiedNumber: wa,
      });
      for (const org of [ORG, OFF]) await db.insert(directClientOrgProvidersTable).values({ id: `hoc-op-${org}-${id}`, clientOrgId: org, providerId: id, enabled: true });
    }
  });

  beforeEach(() => day());

  afterAll(async () => {
    delete process.env.NIGHT_DISPATCH_HOURS;
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(inArray(directAssignmentsTable.clientOrgId, [ORG, OFF]))).map((r) => r.id);
    const cases = (await db.select({ id: directCasesTable.id }).from(directCasesTable).where(eq(directCasesTable.orgId, ORG))).map((r) => r.id);
    await pool.query("DELETE FROM direct_case_staff_actions WHERE org_id = $1", [ORG]).catch(() => {});
    await pool.query("DELETE FROM org_staff_members WHERE org_id = $1", [ORG]).catch(() => {});
    if (jobs.length) {
      await pool.query("DELETE FROM job_conversation_participants WHERE conversation_id IN (SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1))", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_messages WHERE conversation_id IN (SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1))", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
      for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_assignment_invites"]) await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [[...jobs, ...cases, ORG, OFF, ANA, BEN].map((j) => `%${j}%`)]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE recipient_id = ANY($1)", [[ANA, BEN, COLIN, OSCAR]]).catch(() => {});
    await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [jobs]).catch(() => {});
    await pool.query("DELETE FROM direct_cases WHERE org_id = $1", [ORG]).catch(() => {});
    await db.delete(directClientOrgProvidersTable).where(inArray(directClientOrgProvidersTable.clientOrgId, [ORG, OFF])).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(inArray(directClientOrgPropertiesTable.clientOrgId, [ORG, OFF])).catch(() => {});
    await db.delete(orgAccountsTable).where(inArray(orgAccountsTable.id, [COLIN, OSCAR])).catch(() => {});
    await db.delete(luchaPropertiesTable).where(eq(luchaPropertiesTable.id, HOME)).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, [ANA, BEN])).catch(() => {});
    await db.delete(providerAccountsTable).where(inArray(providerAccountsTable.id, [`acct-${ANA}`, `acct-${BEN}`])).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, [ORG, OFF])).catch(() => {});
  });

  it("maps a job's type, area and priority to the contract's trade, area and urgency", () => {
    expect(tradeOf({ directCategoryId: "dcat-003", categoryId: null })).toBe("plumbing");
    expect(tradeOf({ directCategoryId: null, categoryId: "cat-003" })).toBe("ac");
    expect(tradeOf({ directCategoryId: null, categoryId: null })).toBe("general");
    expect(areaOf("area-002")).toBe("noord");
    expect(areaOf(null)).toBe("anywhere");
    expect(urgencyOf("urgent")).toBe("urgent");
    expect(urgencyOf("high")).toBe("priority");
    expect(urgencyOf("low")).toBe("routine");
  });

  it("org portal (hands-off): the job gets a case, Lucha hears case.created with the work-order details, and Hasi offers it by itself", async () => {
    const r = await request(app).post("/api/org/assignments").set(orgUser(COLIN, ORG)).send({
      propertyName: "Safir 4", title: "Bedroom AC not cooling", description: "Call me on +297 555 0000 when you come", luchaPropertyId: HOME,
      areaId: "area-002", priority: "high",
    });
    expect(r.status).toBe(201);
    const { a, c } = await caseOf(r.body.id);
    expect(c).toBeTruthy();
    expect(c.luchaCaseId).toBe(`hasi:${a.id}`);
    expect(c.externalPropertyId).toBe(EXT);
    expect([c.area, c.urgency]).toEqual(["noord", "priority"]);
    const [created] = await eventsOf(c.id, "case.created");
    expect(created.sequence).toBe(1);
    const d = created.data as Record<string, unknown>;
    expect(d).toMatchObject({ number: a.assignmentNumber, stage: "received", origin: "org_portal", luchaPropertyId: EXT, title: "Bedroom AC not cooling" });
    expect(String(d.description)).not.toContain("555 0000");
    // The admin bell is a notice only.
    const [bell] = await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `org_assignment_submitted:${a.id}`));
    expect(bell.body).toContain("nothing to do");
    // Hasi offers it to one provider by itself.
    const t = await handsOffTick(new Date(), { orgId: ORG });
    expect(t.offered).toBe(1);
    expect((await eventsOf(c.id, "offer.sent")).length).toBe(1);
    expect((await caseOf(a.id)).a.status).toBe("invited");
    // A second call never makes a second case.
    expect(await ensureHandsOffCase(a.id, "org_portal")).toBe(c.id);
    expect((await db.select().from(directCasesTable).where(eq(directCasesTable.luchaCaseId, `hasi:${a.id}`))).length).toBe(1);
  });

  it("org portal (organization without hands-off): no case, the admin bell asks for review as before", async () => {
    const r = await request(app).post("/api/org/assignments").set(orgUser(OSCAR, OFF)).send({
      propertyName: "Safir 4", title: "Door lock stuck", description: "The front door lock is stuck", luchaPropertyId: HOME,
    });
    expect(r.status).toBe(201);
    const { a, c } = await caseOf(r.body.id);
    expect(a.caseId).toBeNull();
    expect(c).toBeUndefined();
    const [bell] = await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `org_assignment_submitted:${a.id}`));
    expect(bell.body).not.toContain("nothing to do");
    expect(a.status).toBe("draft");
  });

  it("admin-created job for a hands-off organization gets a case (origin hasi_admin); for another organization none", async () => {
    const base = { propertyName: "Safir 4", title: "Paint the porch", description: "Repaint the porch railing", luchaPropertyId: HOME, directCategoryId: "dcat-001" };
    const r = await request(app).post("/api/admin/direct/assignments").set(admin).send({ ...base, clientOrgId: ORG });
    expect(r.status).toBe(201);
    expect(r.body.caseId).toBeTruthy();
    const { c } = await caseOf(r.body.id);
    expect((await eventsOf(c.id, "case.created"))[0].data).toMatchObject({ origin: "hasi_admin", trade: "general" });
    const other = await request(app).post("/api/admin/direct/assignments").set(admin).send({ ...base, clientOrgId: OFF });
    expect(other.status).toBe(201);
    expect((await caseOf(other.body.id)).a.caseId).toBeNull();
  });

  it("provider-created job for a hands-off organization gets a case but is never offered to anyone else", async () => {
    const r = await request(app).post("/api/provider/direct/assignments/create").set(provider(ANA)).send({
      organizationId: ORG, propertyId: HOME, propertyName: "Safir 4", title: "Leaking pipe", description: "Pipe under the sink leaks",
      directCategoryId: "dcat-003", priceMode: "55",
    });
    expect(r.status).toBe(201);
    const { a, c } = await caseOf(r.body.id);
    expect(a.status).toBe("accepted");
    expect(c.luchaCaseId).toBe(`hasi:${a.id}`);
    expect((await eventsOf(c.id, "case.created"))[0]).toMatchObject({ actorKind: "provider", actorId: ANA });
    expect((await eventsOf(c.id, "case.created"))[0].data).toMatchObject({ origin: "provider", trade: "plumbing" });
    await handsOffTick(new Date(), { orgId: ORG });
    expect((await eventsOf(c.id, "offer.sent")).length).toBe(0);
    const invites = await db.select().from(directAssignmentInvitesTable).where(eq(directAssignmentInvitesTable.assignmentId, a.id));
    expect(invites.map((i) => [i.providerId, i.status])).toEqual([[ANA, "accepted"]]);
    // The case sync tells Lucha the provider is on it (after case.created).
    await syncCase(c);
    const types = (await eventsOf(c.id)).map((e) => e.type);
    expect(types[0]).toBe("case.created");
    expect(types).toContain("provider.confirmed");
  });

  it("provider-created job for an organization without hands-off: unchanged (no case)", async () => {
    const r = await request(app).post("/api/provider/direct/assignments/create").set(provider(BEN)).send({
      organizationId: OFF, propertyId: HOME, propertyName: "Safir 4", title: "Broken tile", description: "A floor tile is broken in the hall",
      priceMode: "tbd",
    });
    expect(r.status).toBe(201);
    expect((await caseOf(r.body.id)).a.caseId).toBeNull();
  });

  it("backfill (18 Nov): a recent open job made before hands-off was on gets its case, and its reported work goes to Lucha's check; old or finished jobs do not", async () => {
    await db.update(directClientOrganizationsTable).set({ handsOff: false }).where(eq(directClientOrganizationsTable.id, ORG));
    const mk = async (title: string) => {
      const r = await request(app).post("/api/provider/direct/assignments/create").set(provider(ANA)).send({
        organizationId: ORG, propertyId: HOME, propertyName: "Safir 4", title, description: `${title} at the house`, directCategoryId: "dcat-004", priceMode: "55",
      });
      expect([r.status, r.body.error]).toEqual([201, undefined]);
      return r.body.id as string;
    };
    let reported = "", old = "", done = "";
    try {
      reported = await mk("Replace front lights");
      old = await mk("Old job");
      done = await mk("Finished job");
    } finally {
      await db.update(directClientOrganizationsTable).set({ handsOff: true }).where(eq(directClientOrganizationsTable.id, ORG));
    }
    for (const id of [reported, old, done]) expect((await caseOf(id)).a.caseId).toBeNull();
    await pool.query("UPDATE direct_assignments SET status = 'provider_marked_complete', completion_submitted_at = now(), completion_final_amount = 55 WHERE id = $1", [reported]);
    await pool.query("UPDATE direct_assignments SET created_at = now() - interval '20 days' WHERE id = $1", [old]);
    await pool.query("UPDATE direct_assignments SET status = 'admin_approved' WHERE id = $1", [done]);

    const { backfillHandsOffCases } = await import("../lib/orgHandsOffCases.js");
    expect(await backfillHandsOffCases(new Date(), { orgId: ORG })).toBe(1);
    const { a, c } = await caseOf(reported);
    expect(c.luchaCaseId).toBe(`hasi:${a.id}`);
    expect((await eventsOf(c.id, "case.created"))[0].data).toMatchObject({ origin: "provider", title: "Replace front lights", luchaCaseId: `hasi:${a.id}`, reportedAt: a.createdAt.toISOString() });
    // An event queued without reportedAt (before 18 Nov) still carries it when it is sent: from the case.
    const { eventView } = await import("../lib/orgCases.js");
    const [ev] = await eventsOf(c.id, "case.created");
    const { reportedAt: _drop, ...older } = ev.data as Record<string, unknown>;
    expect((eventView(c, { ...ev, data: older }).data as Record<string, unknown>).reportedAt).toBe(c.reportedAt.toISOString());
    expect((await caseOf(old)).a.caseId).toBeNull();
    expect((await caseOf(done)).a.caseId).toBeNull();
    // A second pass opens nothing new.
    expect(await backfillHandsOffCases(new Date(), { orgId: ORG })).toBe(0);
    // The case sync asks Lucha to check the reported work (hands-off verification at the report).
    await syncCase(c);
    expect((await eventsOf(c.id, "verification.requested")).length).toBe(1);
  });

  it("#9 a provider's problem report and question on a Lucha case go into the case conversation, not only to Hasi admins", async () => {
    const r = await request(app).post("/api/provider/direct/assignments/create").set(provider(ANA)).send({
      organizationId: ORG, propertyId: HOME, propertyName: "Safir 4", title: "Door won't close", description: "The patio door does not close",
      directCategoryId: "dcat-001", priceMode: "45",
    });
    const { a, c } = await caseOf(r.body.id);
    const p = await request(app).post(`/api/provider/direct/assignments/${a.id}/problem`).set(provider(ANA)).send({ message: "No key in the lockbox, call me on +297 555 7777" });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ sentTo: "organization", orgName: "Lucha Cases Test" });
    const [conv] = await db.select().from(jobConversationsTable).where(eq(jobConversationsTable.directAssignmentId, a.id));
    const msgs = await db.select().from(jobMessagesTable).where(and(eq(jobMessagesTable.conversationId, conv.id), eq(jobMessagesTable.senderType, "provider")));
    const shown = msgs.find((m) => m.messageType === "text" && (m.body ?? "").startsWith("Problem reported"));
    expect(shown?.body).toContain("No key in the lockbox");
    expect(shown?.body).not.toContain("555 7777");
    const [problem] = await eventsOf(c.id, "problem.reported");
    expect(problem.data).toMatchObject({ visitId: a.id });
    expect(String((problem.data as { text: string }).text)).not.toContain("555 7777");
    expect((await eventsOf(c.id, "message.created")).length).toBeGreaterThan(0);
    const [bell] = await db.select().from(notificationsTable).where(and(eq(notificationsTable.recipientType, "admin"), eq(notificationsTable.title, "Hasi Direct — Problem Reported"))).orderBy(notificationsTable.createdAt);
    expect(bell).toBeTruthy();

    // A question: a staff action for Lucha, resolved by itself once the organization answers in the conversation.
    const q = await request(app).post(`/api/provider/direct/assignments/${a.id}/clarification`).set(provider(ANA)).send({ message: "Can I come at 7 am?" });
    expect(q.status).toBe(200);
    const [act] = await db.select().from(directCaseStaffActionsTable).where(and(eq(directCaseStaffActionsTable.caseId, c.id), eq(directCaseStaffActionsTable.kind, "question")));
    expect(act.status).toBe("open");
    const qCard = await staffActionCard({ orgId: ORG, luchaUserId: "u-x", name: "X", phone: "+2975550899", role: "property_manager", homes: [], canApproveEntry: true, canVerify: true, canConfirmPrice: true, language: "en" } as never, act, "required");
    expect(qCard.body).toContain('The provider asks: "Can I come at 7 am?"');
    expect(qCard.buttons).toHaveLength(0);
    await staffActionTick(new Date(), { orgId: ORG });
    expect((await db.select().from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.id, act.id)))[0].status).toBe("open");
    await db.insert(jobMessagesTable).values({ id: `hoc-ans-${tag}`, conversationId: conv.id, senderType: "org_user", senderUserId: COLIN, messageType: "text", body: "Yes, 7 am is fine", notificationLevel: "normal", createdAt: new Date(Date.now() + 1000) } as typeof jobMessagesTable.$inferInsert);
    await staffActionTick(new Date(), { orgId: ORG });
    const [done] = await db.select().from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.id, act.id));
    expect([done.status, done.outcome]).toEqual(["resolved", "answered"]);
  });

  it("#9 a visit without a case is unchanged: only the admin bell", async () => {
    const r = await request(app).post("/api/provider/direct/assignments/create").set(provider(BEN)).send({
      organizationId: OFF, propertyId: HOME, propertyName: "Safir 4", title: "Fence loose", description: "The garden fence is loose",
      priceMode: "tbd",
    });
    const p = await request(app).post(`/api/provider/direct/assignments/${r.body.id}/problem`).set(provider(BEN)).send({ message: "Need a part" });
    expect(p.status).toBe(200);
    expect(p.body.sentTo).toBeUndefined();
  });

  it("C3 a provider who does not respond on a Lucha job: Lucha's staff are asked to call (staff action + escalation), not Hasi admins", async () => {
    const mk = async (as: string, orgId: string) => (await request(app).post("/api/provider/direct/assignments/create").set(provider(as)).send({
      organizationId: orgId, propertyId: HOME, propertyName: "Safir 4", title: "Gate motor", description: "The gate motor makes noise",
      priceMode: "tbd",
    })).body.id as string;
    const lucha = await mk(ANA, ORG), other = await mk(BEN, OFF), lucha2 = await mk(ANA, ORG);
    // Ten o'clock in Aruba (14:00 UTC); due yesterday, three daily reminders already out.
    const now = new Date(); now.setUTCHours(14, 0, 0, 0);
    const yesterday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(new Date(now.getTime() - 86_400_000));
    for (const [id, pid] of [[lucha, ANA], [other, BEN], [lucha2, ANA]]) {
      await pool.query("UPDATE direct_assignments SET requested_completion_date = $2 WHERE id = $1", [id, yesterday]);
      for (const d of ["2000-01-01", "2000-01-02", "2000-01-03"]) {
        await db.insert(notificationsTable).values({ id: `hoc-n-${id}-${d}`, recipientType: "provider", recipientId: pid, eventKey: `direct:nudge:overdue:${id}:${pid}:${d}`, title: "x", body: "x" });
      }
    }
    await sendDirectNudges(now);
    const { c } = await caseOf(lucha);
    const [act] = await db.select().from(directCaseStaffActionsTable).where(and(eq(directCaseStaffActionsTable.caseId, c.id), eq(directCaseStaffActionsTable.kind, "call_back")));
    expect(act.data).toMatchObject({ reason: "provider_unresponsive", nudge: "overdue" });
    // Lucha's staff WhatsApp card says what happened (en/es), not "the provider tried to call Lucha".
    const pm = { orgId: ORG, luchaUserId: "u-x", name: "X", phone: "+2975550899", role: "property_manager", homes: [], canApproveEntry: true, canVerify: true, canConfirmPrice: true, language: "es" } as never;
    const card = await staffActionCard(pm, act, "required");
    expect(card.body).toContain("Hasi le recordó al proveedor 3 días seguidos que debe terminar el trabajo");
    const esc = (await eventsOf(c.id, "escalation.raised")).find((e) => (e.data as { reason?: string }).reason === "provider_unresponsive");
    expect(esc?.data).toMatchObject({ reason: "provider_unresponsive", visitId: lucha, staffActionId: act.id });
    expect(await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `direct:nudge-stalled:overdue:${lucha}:${ANA}`))).toHaveLength(0);
    // The organization without hands-off: the Hasi admin bell as before.
    expect(await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `direct:nudge-stalled:overdue:${other}:${BEN}`))).toHaveLength(1);
    // A second run raises nothing new; once the provider moves on, the action closes by itself.
    await sendDirectNudges(now);
    expect(await db.select().from(directCaseStaffActionsTable).where(and(eq(directCaseStaffActionsTable.caseId, c.id), eq(directCaseStaffActionsTable.kind, "call_back")))).toHaveLength(1);
    await pool.query("UPDATE direct_assignments SET status = 'in_progress' WHERE id = $1", [lucha]);
    await staffActionTick(new Date(), { orgId: ORG });
    const [closed] = await db.select().from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.id, act.id));
    expect([closed.status, closed.outcome]).toEqual(["resolved", "provider_responded"]);

    // Hasi Check M2: Lucha marks the call done while the visit's status stays the same ("he comes Thursday").
    // The 5-minute passes never ask Lucha again: no new action, no new staff WhatsApp card (staff_action.required).
    const c2 = (await caseOf(lucha2)).c;
    const callBacks = async () => db.select().from(directCaseStaffActionsTable).where(and(eq(directCaseStaffActionsTable.caseId, c2.id), eq(directCaseStaffActionsTable.kind, "call_back")));
    const [first] = await callBacks();
    expect(first.status).toBe("open");
    expect(await resolveStaffAction(first, { outcome: "completed", by: "Colin" })).toBe(true);
    for (const at of [now, new Date(now.getTime() + 5 * 60_000), new Date(now.getTime() + 10 * 60_000)]) await sendDirectNudges(at);
    expect((await callBacks()).map((x) => [x.id, x.status])).toEqual([[first.id, "resolved"]]);
    const required = (await eventsOf(c2.id, "staff_action.required")).filter((e) => (e.data as { kind?: string }).kind === "call_back");
    expect(required).toHaveLength(1);
    expect((await eventsOf(c2.id, "escalation.raised")).filter((e) => (e.data as { reason?: string }).reason === "provider_unresponsive")).toHaveLength(1);
    expect(await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `direct:nudge-stalled:overdue:${lucha2}:${ANA}`))).toHaveLength(0);
  });

  it("nice-to-have 6: #9 only for hands-off organizations: a case of an organization without hands-off keeps the admin bell", async () => {
    const r = await request(app).post("/api/provider/direct/assignments/create").set(provider(ANA)).send({
      organizationId: ORG, propertyId: HOME, propertyName: "Safir 4", title: "Window stuck", description: "The bedroom window is stuck",
      directCategoryId: "dcat-001", priceMode: "45",
    });
    const { a, c } = await caseOf(r.body.id);
    expect(c).toBeTruthy();
    await db.update(directClientOrganizationsTable).set({ handsOff: false }).where(eq(directClientOrganizationsTable.id, ORG));
    try {
      const p = await request(app).post(`/api/provider/direct/assignments/${a.id}/problem`).set(provider(ANA)).send({ message: "Need a ladder" });
      expect(p.status).toBe(200);
      expect(p.body.sentTo).toBeUndefined();
      expect(await eventsOf(c.id, "problem.reported")).toHaveLength(0);
    } finally {
      await db.update(directClientOrganizationsTable).set({ handsOff: true }).where(eq(directClientOrganizationsTable.id, ORG));
    }
  });

  it("nice-to-have 7: a case without a linked home and no operations manager on the list is never silently unowned (escalation.raised to Lucha + Hasi admin notice)", async () => {
    // Only a property manager for another home on Lucha's staff list.
    await db.insert(orgStaffMembersTable).values({ id: `hoc-staff-${tag}`, orgId: ORG, luchaUserId: `u-pm-${tag}`, name: "Pia", phone: "+2975550823", role: "property_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true });
    try {
      const r = await request(app).post("/api/provider/direct/assignments/create").set(provider(ANA)).send({
        organizationId: ORG, propertyName: "Boca 12", propertyAddress: "Boca Catalina 12, Noord", title: "Shower drain", description: "The shower drain is slow",
        directCategoryId: "dcat-003", priceMode: "45",
      });
      expect(r.status).toBe(201);
      const { c } = await caseOf(r.body.id);
      expect(c.externalPropertyId).toBe("");
      const q = await request(app).post(`/api/provider/direct/assignments/${r.body.id}/clarification`).set(provider(ANA)).send({ message: "Where is the main valve?" });
      expect(q.status).toBe(200);
      const [act] = await db.select().from(directCaseStaffActionsTable).where(and(eq(directCaseStaffActionsTable.caseId, c.id), eq(directCaseStaffActionsTable.kind, "question")));
      expect(act.ownerLuchaUserId).toBeNull();
      const esc = (await eventsOf(c.id, "escalation.raised")).map((e) => e.data);
      expect(esc).toContainEqual({ reason: "no_owner", staffActionId: act.id, kind: "question", visitId: r.body.id });
      const [bell] = await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `org-api:staff-action-no-owner:${act.id}`));
      expect(bell.recipientType).toBe("admin");
    } finally {
      await db.delete(orgStaffMembersTable).where(eq(orgStaffMembersTable.id, `hoc-staff-${tag}`));
    }
  });
});
