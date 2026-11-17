/**
 * Every job of a hands-off organization gets a case (Michael, 17 Nov 2026, autonomy round: "every Lucha job
 * gets the hands-off flow, also jobs entered in Hasi's org portal or by providers for Lucha").
 *
 * Lucha's API cases already have one (routes/org-api.ts POST /cases). A job made another way for a hands-off
 * organization — submitted in Hasi's organization portal, created by a Hasi admin, or created by a provider
 * (a provider-created Direct job) — gets a `direct_cases` row here, right after it is made. From then on the
 * existing hands-off machinery covers it unchanged: Hasi's own offers for a draft (lib/orgHandsOff; a job
 * that already has its provider, e.g. a provider-created one, is never offered again because only drafts,
 * invites and declines are offered), the property manager's verification at the report, approval after
 * "fixed" (lib/orgHandsOffApproval) and the invoice on the 24th (lib/orgHandsOffInvoicing).
 *
 * The case's Lucha id is a stable synthetic id, `hasi:<assignmentId>` (Lucha's own ids never hold a colon:
 * the API accepts [A-Za-z0-9_-] only, so the two never collide). Its first event, `case.created`, carries
 * what Lucha needs to open a work order for a case it did not create (origin, home, title, description,
 * trade, area, urgency; contact details hidden). The home is Lucha's id for it when the organization's home
 * list maps one, else empty: then every person on Lucha's staff list may act on the case (the property
 * manager first, then the operations managers), as for a home-less decision.
 *
 * Organizations without hands-off are unchanged: no case, the admin sends and approves as before.
 */
import { and, eq, sql } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directAssignmentsTable, directCaseEventsTable, directCasesTable, directClientOrgPropertiesTable,
} from "@workspace/db";
import { AREAS, newCaseId, newEventId } from "./orgCases";
import { handsOffOn } from "./orgHandsOff";
import { masked } from "./customerPrivacy";
import { generateId } from "./tokens";
import { logger } from "./logger";

type Assignment = typeof directAssignmentsTable.$inferSelect;

export type CaseOrigin = "org_portal" | "hasi_admin" | "provider";

/** The case's Lucha id for a job Hasi made: stable, so a repeat never makes a second case. */
export const syntheticLuchaCaseId = (assignmentId: string) => `hasi:${assignmentId}`;

/** Hasi Direct job type (and the older public categories an org-portal job may carry) → contract trade. */
const TRADE_OF: Record<string, string> = {
  "dcat-001": "general", "dcat-002": "ac", "dcat-003": "plumbing", "dcat-004": "electrical", "dcat-005": "appliance",
  "dcat-006": "painting", "dcat-007": "cleaning", "dcat-008": "pool", "dcat-009": "security", "dcat-010": "other",
  "cat-000": "general", "cat-001": "plumbing", "cat-002": "electrical", "cat-003": "ac", "cat-004": "painting",
  "cat-009": "pool", "cat-008": "pool", "cat-010": "cleaning", "cat-012": "appliance", "cat-014": "security",
};
export const tradeOf = (a: Pick<Assignment, "directCategoryId" | "categoryId">) =>
  TRADE_OF[a.directCategoryId ?? ""] ?? TRADE_OF[a.categoryId ?? ""] ?? "general";

/** Hasi area (area-001…012) → contract area; anything else is "anywhere". */
export function areaOf(areaId: string | null | undefined): string {
  const m = /^area-(\d{3})$/.exec(areaId ?? "");
  const i = m ? Number(m[1]) - 1 : -1;
  return i >= 0 && i < AREAS.length ? AREAS[i] : "anywhere";
}

/** Job priority → contract urgency (the reverse of urgencyToPriority). */
export const urgencyOf = (priority: string | null | undefined) => (priority === "urgent" ? "urgent" : priority === "high" ? "priority" : "routine");

async function externalHomeId(orgId: string, luchaPropertyId: string | null): Promise<string> {
  if (!luchaPropertyId) return "";
  const [row] = await db.select({ ext: directClientOrgPropertiesTable.externalPropertyId }).from(directClientOrgPropertiesTable)
    .where(and(eq(directClientOrgPropertiesTable.clientOrgId, orgId), eq(directClientOrgPropertiesTable.luchaPropertyId, luchaPropertyId))).limit(1);
  return row?.ext?.trim() || "";
}

/**
 * Gives the job a case when its organization is hands-off (once; safe to call twice or from two places at
 * once). Returns the case id, or null when the job has none and gets none (not hands-off, no organization).
 * Never throws: a job is never refused because its case could not be made (the admin flow still applies).
 */
export async function ensureHandsOffCase(assignmentId: string, origin: CaseOrigin): Promise<string | null> {
  try {
    const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId)).limit(1);
    if (!a) return null;
    if (a.caseId) return a.caseId;
    if (!a.clientOrgId || !(await handsOffOn(a.clientOrgId))) return null;
    const orgId = a.clientOrgId;
    const home = await externalHomeId(orgId, a.luchaPropertyId);
    const trade = tradeOf(a), area = areaOf(a.areaId), urgency = urgencyOf(a.priority);
    const caseId = newCaseId();
    const made = await db.transaction(async (tx) => {
      const locked = (await tx.execute(sql`SELECT case_id FROM direct_assignments WHERE id = ${a.id} FOR UPDATE`)).rows as { case_id: string | null }[];
      if (!locked[0] || locked[0].case_id) return locked[0]?.case_id ?? null;
      await tx.insert(directCasesTable).values({
        id: caseId, orgId, luchaCaseId: syntheticLuchaCaseId(a.id), propertyId: a.luchaPropertyId, externalPropertyId: home,
        trade, area, urgency, reportedAt: a.createdAt, workWindows: [], instructions: null, occupancy: null,
        preferredProviderId: null, createdByLuchaUserId: null, createdByName: null, lastSequence: 1,
      });
      await tx.update(directAssignmentsTable).set({ caseId, visitKind: "normal" }).where(eq(directAssignmentsTable.id, a.id));
      // The first event in the same transaction: the case sync never reports a change before Lucha hears of the case.
      await tx.insert(directCaseEventsTable).values({
        id: newEventId(), caseId, sequence: 1, type: "case.created", stateKind: "stage",
        data: caseCreatedData(a, origin, home, { trade, area, urgency }),
        actorKind: origin === "provider" ? "provider" : origin === "hasi_admin" ? "hasi_admin" : "system",
        actorId: origin === "provider" ? a.assignedProviderId : null, uniqueKey: `case.created:${caseId}`,
      });
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId: a.id, actor: "system:hands_off", actorRole: "system", action: "hands_off_case",
        description: `Case ${caseId} opened for ${a.assignmentNumber} (${origin.replace("_", " ")} job of a hands-off organization): Hasi offers, verification, approval and invoicing run by themselves`,
      });
      return caseId;
    });
    if (made === caseId) logger.info({ assignmentId: a.id, caseId, origin }, "hands-off: case opened for a Hasi-made job");
    return made;
  } catch (err) {
    logger.error({ err, assignmentId }, "hands-off: case for a Hasi-made job could not be opened");
    return null;
  }
}

/**
 * `case.created` for a case Lucha did not create: the contract's `number` and `stage`, plus what Lucha needs
 * to open its work order. Text a provider or a Hasi person typed has contact details hidden.
 */
function caseCreatedData(a: Assignment, origin: CaseOrigin, home: string, t: { trade: string; area: string; urgency: string }) {
  return {
    number: a.assignmentNumber, stage: "received", origin,
    luchaCaseId: syntheticLuchaCaseId(a.id),
    luchaPropertyId: home || null,
    propertyName: masked(a.propertyName) ?? null,
    title: masked(a.title) ?? null,
    description: masked(a.description) ?? null,
    ...t,
  };
}
