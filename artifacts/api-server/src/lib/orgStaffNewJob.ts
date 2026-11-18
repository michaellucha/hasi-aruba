/**
 * A Lucha staff member starts a job on WhatsApp ("new job", Michael 18 Nov 2026: "All of them, both ways").
 *
 * The WhatsApp flow (bot/staff.ts) asks for the home, what is wrong, the type of work and when it is
 * needed; this file makes the job exactly like a job submitted in the organization portal (a draft
 * Direct job for that home), then gives it its case (lib/orgHandsOffCases, origin "staff_whatsapp"). From
 * there the existing machinery runs it: for a hands-off organization Hasi offers it to providers by itself,
 * Lucha hears `case.created` with the job's details and its AI coordinator follows the case. For another
 * organization the draft waits for a Hasi admin as an org-portal submission does.
 *
 * Only homes on the person's list (operations managers: every home of the organization) can be chosen.
 * Nothing here sets a price: the provider's report and Lucha's price confirmation decide that as before.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directAssignmentSequenceTable, directAssignmentsTable, directCasesTable, directClientOrgPropertiesTable,
  luchaPropertiesTable, type OrgStaffMember,
} from "@workspace/db";
import { masked } from "./customerPrivacy";
import { tradeToDirectCategory, urgencyToPriority } from "./orgCases";
import { ensureHandsOffCase } from "./orgHandsOffCases";
import { HANDS_OFF_NOTICE } from "./orgHandsOff";
import { notifyAdmin } from "./notify";
import { generateId } from "./tokens";

export type StaffHome = { id: string; name: string; externalPropertyId: string };

/** The homes this person may start a job for: their homes on Lucha's list; operations managers all of them. */
export async function homesForStaff(me: OrgStaffMember): Promise<StaffHome[]> {
  const mine = Array.isArray(me.homes) ? (me.homes as string[]) : [];
  if (me.role !== "operations_manager" && mine.length === 0) return [];
  const rows = await db.select({ id: luchaPropertiesTable.id, name: luchaPropertiesTable.name, ext: directClientOrgPropertiesTable.externalPropertyId })
    .from(directClientOrgPropertiesTable)
    .innerJoin(luchaPropertiesTable, eq(directClientOrgPropertiesTable.luchaPropertyId, luchaPropertiesTable.id))
    .where(and(
      eq(directClientOrgPropertiesTable.clientOrgId, me.orgId),
      eq(directClientOrgPropertiesTable.enabled, true),
      eq(directClientOrgPropertiesTable.externalActive, true),
      eq(luchaPropertiesTable.isActive, true),
      ...(me.role === "operations_manager" ? [] : [inArray(directClientOrgPropertiesTable.externalPropertyId, mine)]),
    ))
    .orderBy(asc(luchaPropertiesTable.name));
  return rows.map((r) => ({ id: r.id, name: r.name, externalPropertyId: r.ext ?? "" }));
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Homes whose name holds every word typed ("bakval 7b" finds "Bakval 7B"); an exact name wins. */
export function matchHomes(homes: StaffHome[], typed: string): StaffHome[] {
  const q = fold(typed);
  if (!q) return [];
  const exact = homes.filter((h) => fold(h.name) === q);
  if (exact.length) return exact;
  const words = q.split(" ").filter(Boolean);
  return homes.filter((h) => { const n = fold(h.name); return words.every((w) => n.includes(w)); });
}

export const NEW_JOB_TRADES = ["general", "ac", "plumbing", "electrical", "appliance", "cleaning", "pool"] as const;
export type NewJobTrade = typeof NEW_JOB_TRADES[number];
export type NewJobUrgency = "urgent" | "priority" | "routine";

/** Aruba's calendar date, `days` from now (the job's requested completion date). */
function arubaDate(days: number, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(new Date(now.getTime() + days * 86_400_000));
}

export type NewJobResult = { ok: true; assignmentId: string; number: string; caseId: string | null } | { ok: false; reason: "home" };

export async function createStaffJob(me: OrgStaffMember, input: { homeId: string; problem: string; trade: NewJobTrade; urgency: NewJobUrgency }, now = new Date()): Promise<NewJobResult> {
  const home = (await homesForStaff(me)).find((h) => h.id === input.homeId);
  if (!home) return { ok: false, reason: "home" };
  const [prop] = await db.select({ mapLink: luchaPropertiesTable.mapLink }).from(luchaPropertiesTable).where(eq(luchaPropertiesTable.id, home.id)).limit(1);
  const text = (masked(input.problem.trim()) ?? "").slice(0, 2000);
  const firstLine = text.split(/\n/)[0].trim();
  const title = firstLine.length > 80 ? `${firstLine.slice(0, 79).trimEnd()}…` : firstLine;
  const [seq] = await db.insert(directAssignmentSequenceTable).values({ id: "singleton", lastNumber: 1 })
    .onConflictDoUpdate({ target: directAssignmentSequenceTable.id, set: { lastNumber: sql`direct_assignment_sequence.last_number + 1` } })
    .returning();
  const number = `HD-${String(seq.lastNumber).padStart(4, "0")}`;
  const assignmentId = generateId();
  await db.insert(directAssignmentsTable).values({
    id: assignmentId, assignmentNumber: number, clientOrgId: me.orgId, assignmentType: "direct", status: "draft",
    propertyName: home.name, title, description: text,
    directCategoryId: tradeToDirectCategory(input.trade), priority: urgencyToPriority(input.urgency),
    requestedCompletionDate: input.urgency === "urgent" ? arubaDate(0, now) : input.urgency === "priority" ? arubaDate(2, now) : null,
    mapLink: prop?.mapLink ?? null, luchaPropertyId: home.id, mediaJson: "[]",
    createdBy: `${me.name.slice(0, 80)} (Lucha staff) via WhatsApp`,
  });
  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId, actor: `lucha:${me.luchaUserId} ${me.name.slice(0, 80)}`, actorRole: "org_staff",
    action: "create_assignment", description: `${number} started on WhatsApp by ${me.name.slice(0, 80)} (Lucha staff) for ${home.name}`,
  });
  const caseId = await ensureHandsOffCase(assignmentId, "staff_whatsapp");
  if (caseId) {
    await db.update(directCasesTable).set({ createdByLuchaUserId: me.luchaUserId, createdByName: me.name.slice(0, 80) }).where(eq(directCasesTable.id, caseId));
  }
  notifyAdmin({
    eventKey: `org_assignment_submitted:${assignmentId}`,
    title: "New Lucha job from WhatsApp",
    body: `${number} — ${title} (${home.name}), started by ${me.name.slice(0, 80)}${caseId ? `. ${HANDS_OFF_NOTICE}` : ""}`,
    linkPath: `/admin/direct/assignments/${assignmentId}`, type: "quote",
  }).catch(() => {});
  return { ok: true, assignmentId, number, caseId };
}
