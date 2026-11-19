/**
 * Every update in the chat, and Lucha's AI as the coordinator that follows up (Michael, 18 Nov 2026: "I want all
 * updates to appear in the chat … the AI should coordinate everything, follow-ups and stuff like that").
 *  - price, verification and reminder events also become a line in the visit's chat (lib/orgCaseChat);
 *  - a closed case drops the coordinator's "Next" step;
 *  - a late provider on a coordinated case: the coordinator gets provider.followup_due first; Hasi sends its own
 *    reminder only when nobody wrote to the provider within 30 minutes (lib/directNudges).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentsTable, directCaseEventsTable, directCasesTable, directClientOrganizationsTable, directClientOrgPropertiesTable,
  directClientOrgProvidersTable, jobConversationsTable, jobMessagesTable, luchaPropertiesTable, notificationsTable,
  providerAccountsTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { appendCaseEvent } from "../lib/orgCases.js";
import { chatLineFor } from "../lib/orgCaseChat.js";
import { syncCase } from "../lib/orgCaseSync.js";
import { checkProposal } from "../lib/orgCoordination.js";
import { FOLLOWUP_GRACE_MS, sendDirectNudges } from "../lib/directNudges.js";
import { openJobConversation } from "../lib/chatService.js";
import { generateId } from "../lib/tokens.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `ocu-org-${tag}`, HOME = `ocu-home-${tag}`, ANA = `ocu-ana-${tag}`;
const provider = (id: string) => ({ authorization: `Bearer ${signToken({ sub: id, role: "provider", email: `${id}@test.invalid`, providerId: id }, 600)}` });

const caseOf = async (assignmentId: string) => {
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId));
  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, a.caseId!));
  return { a, c };
};
const eventsOf = async (caseId: string, type: string) => db.select().from(directCaseEventsTable)
  .where(and(eq(directCaseEventsTable.caseId, caseId), eq(directCaseEventsTable.type, type))).orderBy(directCaseEventsTable.sequence);
const conversationOf = async (assignmentId: string) => {
  const [conv] = await db.select().from(jobConversationsTable).where(eq(jobConversationsTable.directAssignmentId, assignmentId));
  if (conv) return conv.id;
  return openJobConversation({ jobType: "direct", directAssignmentId: assignmentId, providerId: ANA, conversationType: "direct", providerUserId: ANA, orgAccountIds: [], organizationId: ORG });
};
const linesOf = async (assignmentId: string) => {
  const id = await conversationOf(assignmentId);
  return (await db.select().from(jobMessagesTable).where(and(eq(jobMessagesTable.conversationId, id), eq(jobMessagesTable.senderType, "system")))).map((m) => m.body);
};
const mkJob = async (title: string) => {
  const r = await request(app).post("/api/provider/direct/assignments/create").set(provider(ANA)).send({
    organizationId: ORG, propertyId: HOME, propertyName: "Safir 4", title, description: `${title} please`, priceMode: "tbd",
  });
  expect(r.status).toBe(201);
  await conversationOf(r.body.id);
  return r.body.id as string;
};
// Ten o'clock in Aruba (14:00 UTC); the job was due yesterday and has been accepted.
const tenAm = () => { const d = new Date(); d.setUTCHours(14, 0, 0, 0); return d; };
const makeOverdue = async (id: string, now: Date) => {
  const yesterday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(new Date(now.getTime() - 86_400_000));
  await pool.query("UPDATE direct_assignments SET status = 'accepted', requested_completion_date = $2 WHERE id = $1", [id, yesterday]);
};
const reminderOut = async (id: string) => (await pool.query("SELECT 1 FROM notifications WHERE event_key LIKE $1", [`direct:nudge:%:${id}:%`])).rowCount ?? 0;

describe("every update in the chat; the coordinator follows up", () => {
  beforeAll(async () => {
    await db.insert(directClientOrganizationsTable).values({
      id: ORG, name: "Lucha Updates Test", financeEmail: `${ORG}@test.invalid`, integrationBaseUrl: "https://lucha.test", handsOff: true, aiCoordinationMode: "routine",
    });
    await db.insert(luchaPropertiesTable).values({ id: HOME, name: "Safir 4", address: "Safir 4, Noord", createdBy: "test" });
    await db.insert(directClientOrgPropertiesTable).values({ id: `ocu-rel-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true });
    await db.insert(providerAccountsTable).values({ id: `acct-${ANA}`, email: `${ANA}@test.invalid` });
    await db.insert(providerProfilesTable).values({
      id: ANA, accountId: `acct-${ANA}`, displayName: "Ana Fix", email: `${ANA}@test.invalid`, status: "active",
      hasDirectApproved: true, whatsapp: "+2975550831", whatsappVerifiedNumber: "2975550831",
    });
    await db.insert(directClientOrgProvidersTable).values({ id: `ocu-op-${tag}`, clientOrgId: ORG, providerId: ANA, enabled: true });
  });

  afterAll(async () => {
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(eq(directAssignmentsTable.clientOrgId, ORG))).map((r) => r.id);
    await pool.query("DELETE FROM direct_case_staff_actions WHERE org_id = $1", [ORG]).catch(() => {});
    if (jobs.length) {
      await pool.query("DELETE FROM job_conversation_participants WHERE conversation_id IN (SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1))", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_messages WHERE conversation_id IN (SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1))", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
      for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_assignment_invites"]) await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
      await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [jobs.map((j) => `%${j}%`)]).catch(() => {});
      await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [jobs]).catch(() => {});
    }
    await pool.query("DELETE FROM notifications WHERE recipient_id = $1", [ANA]).catch(() => {});
    await pool.query("DELETE FROM ai_coordination_requests WHERE org_id = $1", [ORG]).catch(() => {});
    await pool.query("DELETE FROM direct_cases WHERE org_id = $1", [ORG]).catch(() => {});
    await db.delete(directClientOrgProvidersTable).where(eq(directClientOrgProvidersTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(eq(directClientOrgPropertiesTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(luchaPropertiesTable).where(eq(luchaPropertiesTable.id, HOME)).catch(() => {});
    await db.delete(providerProfilesTable).where(eq(providerProfilesTable.id, ANA)).catch(() => {});
    await db.delete(providerAccountsTable).where(eq(providerAccountsTable.id, `acct-${ANA}`)).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, ORG)).catch(() => {});
  });

  it("writes the chat line for each kind of update (contact details hidden)", () => {
    expect(chatLineFor("price.confirmation_needed", { total: 350, reason: "new" }, "HD-0101"))
      .toBe("Price for HD-0101: AWG 350.00 (work and materials). Waiting for Lucha to confirm it.");
    expect(chatLineFor("price.confirmation_needed", { total: 400, reason: "changed" }, "HD-0101")).toContain("changed to AWG 400.00");
    expect(chatLineFor("price.confirmed", { total: 350 }, "HD-0101")).toBe("Lucha confirmed the price for HD-0101: AWG 350.00.");
    expect(chatLineFor("verification.confirmed", {}, "HD-0101")).toBe("Lucha checked HD-0101: the work is fixed.");
    expect(chatLineFor("verification.not_fixed", { reason: "Still dark, call +297 555 0000" }, "HD-0101")).not.toContain("555 0000");
    expect(chatLineFor("verification.evidence_requested", { items: ["Photo of the switch"] }, "HD-0101")).toBe("Lucha asked for more on HD-0101: Photo of the switch.");
    expect(chatLineFor("provider.reminded", { text: "HD-0101 is due today." }, "HD-0101")).toBe("Reminder sent: HD-0101 is due today.");
    expect(chatLineFor("visit.started", {}, "HD-0101")).toBeNull();
  });

  it("a price waiting for Lucha and its confirmation show in the job's chat, once each", async () => {
    const id = await mkJob("Front lights");
    const { c } = await caseOf(id);
    const e = { type: "price.confirmation_needed", data: { visitId: id, total: 350, reason: "new" }, uniqueKey: `ocu-price:${id}` };
    await appendCaseEvent(c.id, e);
    await appendCaseEvent(c.id, e); // the same event again: no second line
    await appendCaseEvent(c.id, { type: "price.confirmed", data: { visitId: id, total: 350, by: "Colin" } });
    const lines = await linesOf(id);
    const { a } = await caseOf(id);
    expect(lines.filter((l) => l?.startsWith(`Price for ${a.assignmentNumber}: AWG 350.00`))).toHaveLength(1);
    expect(lines).toContain(`Lucha confirmed the price for ${a.assignmentNumber}: AWG 350.00.`);
  });

  it("a closed case drops the coordinator's Next step (and tells Lucha)", async () => {
    const id = await mkJob("Door lock");
    const { c } = await caseOf(id);
    await db.update(directCasesTable).set({ nextAction: { kind: "check_in", who: "ai", dueAt: new Date(Date.now() + 3600_000).toISOString(), text: "Check in with Ana" } }).where(eq(directCasesTable.id, c.id));
    await pool.query("UPDATE direct_assignments SET status = 'admin_approved', org_verification = 'confirmed' WHERE id = $1", [id]);
    await syncCase((await caseOf(id)).c);
    const after = (await caseOf(id)).c;
    expect(after.nextAction).toBeNull();
    const [ev] = await eventsOf(c.id, "case.next_action_changed");
    expect(ev.data).toEqual({ nextAction: null });
    // A second pass changes nothing.
    await syncCase(after);
    expect(await eventsOf(c.id, "case.next_action_changed")).toHaveLength(1);
  });

  it("a late provider: the coordinator writes first; Hasi's own reminder only when nobody wrote within 30 minutes", async () => {
    const now = tenAm();
    const answered = await mkJob("Kitchen tap"), silent = await mkJob("Bathroom fan");
    for (const id of [answered, silent]) await makeOverdue(id, now);

    // First pass: the coordinator is asked (provider.followup_due), no reminder from Hasi yet.
    await sendDirectNudges(now);
    for (const id of [answered, silent]) {
      const { c } = await caseOf(id);
      const [due] = await eventsOf(c.id, "provider.followup_due");
      expect(due.data).toMatchObject({ visitId: id, kind: "overdue", providerId: ANA });
      expect(await reminderOut(id)).toBe(0);
      // The event's time on the test clock.
      await pool.query("UPDATE direct_case_events SET occurred_at = $2 WHERE id = $1", [due.id, now]);
    }
    // Ten minutes later: still waiting for the coordinator.
    await sendDirectNudges(new Date(now.getTime() + 10 * 60_000));
    expect(await reminderOut(answered) + await reminderOut(silent)).toBe(0);

    // Lucha (its AI) wrote to the first provider; nobody wrote to the second.
    await db.insert(jobMessagesTable).values({
      id: generateId(), conversationId: await conversationOf(answered), senderType: "org_user", messageType: "text",
      body: "Hi Ana, when can you finish the kitchen tap?", notificationLevel: "normal", createdAt: new Date(now.getTime() + 15 * 60_000),
    });
    await sendDirectNudges(new Date(now.getTime() + FOLLOWUP_GRACE_MS + 60_000));
    expect(await reminderOut(answered)).toBe(0);
    expect(await reminderOut(silent)).toBe(1);
    const { c, a } = await caseOf(silent);
    const [reminded] = await eventsOf(c.id, "provider.reminded");
    expect(reminded.data).toMatchObject({ visitId: silent, kind: "overdue", providerId: ANA });
    expect(await linesOf(silent)).toContain(`Reminder sent: ${a.assignmentNumber} is past its due date. Please finish it, or tell us what the problem is.`);
    // Later passes the same day send nothing more.
    await sendDirectNudges(new Date(now.getTime() + 2 * FOLLOWUP_GRACE_MS));
    expect(await reminderOut(answered)).toBe(0);
    expect(await reminderOut(silent)).toBe(1);
  });

  it("the boss sets the deadline through the coordinator: due date, commitment and a WhatsApp line to the provider", async () => {
    const id = await mkJob("Pool pump door");
    await pool.query("UPDATE direct_assignments SET status = 'accepted' WHERE id = $1", [id]);
    const { c, a } = await caseOf(id);
    const due = new Date(Date.now() + 3 * 86_400_000);
    due.setUTCHours(15, 0, 0, 0); // 11:00 in Aruba
    expect(await checkProposal(c, "set_deadline", {}, `ocu-p0-${tag}`)).toMatchObject({ ok: false, reason: expect.stringContaining("completeBy") });
    expect(await checkProposal(c, "set_deadline", { completeBy: new Date(Date.now() - 86_400_000).toISOString() }, `ocu-p1-${tag}`)).toMatchObject({ ok: false, reason: "The deadline is in the past." });
    const check = await checkProposal(c, "set_deadline", { completeBy: due.toISOString() }, `ocu-p2-${tag}`);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const done = await check.run({ kind: "staff", luchaUserId: "u-michael", displayName: "Michael R" });
    expect(done).toMatchObject({ ok: true, result: { visitId: id, completeBy: due.toISOString() } });
    const after = await caseOf(id);
    expect(after.a.requestedCompletionDate).toBe(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(due));
    expect(after.c.commitments).toMatchObject({ completeBy: due.toISOString(), visitId: id, source: "staff" });
    const [changed] = await eventsOf(c.id, "commitment.changed");
    expect(changed.data).toMatchObject({ completeBy: due.toISOString(), source: "staff", visitId: id });
    const sent = await db.select().from(jobMessagesTable).where(and(eq(jobMessagesTable.conversationId, await conversationOf(id)), eq(jobMessagesTable.senderType, "org_user")));
    expect(sent.map((m) => m.body)).toEqual([expect.stringMatching(new RegExp(`^New deadline for ${a.assignmentNumber}: .*11:00\\. Reply here if this does not work\\.$`))]);
  });

  it("with the coordinator off, Hasi reminds at once (and the reminder is on the case and in the chat)", async () => {
    await db.update(directClientOrganizationsTable).set({ aiCoordinationMode: "off" }).where(eq(directClientOrganizationsTable.id, ORG));
    try {
      const now = tenAm();
      const id = await mkJob("Garden light");
      await makeOverdue(id, now);
      await sendDirectNudges(now);
      expect(await reminderOut(id)).toBe(1);
      const { c } = await caseOf(id);
      expect(await eventsOf(c.id, "provider.followup_due")).toHaveLength(0);
      expect(await eventsOf(c.id, "provider.reminded")).toHaveLength(1);
      expect((await linesOf(id)).some((l) => l?.startsWith("Reminder sent:"))).toBe(true);
    } finally {
      await db.update(directClientOrganizationsTable).set({ aiCoordinationMode: "routine" }).where(eq(directClientOrganizationsTable.id, ORG));
    }
  });
});
