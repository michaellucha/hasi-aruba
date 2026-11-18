/**
 * A Lucha manager names the provider on WhatsApp ("give it to the handyman", Michael 18 Nov 2026): Hasi offers
 * the case's open visit to that provider at once, day or night, instead of waiting for the hands-off ranking
 * or an AI proposal that a person must approve in Lucha Portal. The person is a property or operations
 * manager for the home; the provider is on Lucha's enabled list. Nothing about money changes: the provider
 * still accepts the offer, reports the work, and Lucha confirms the price as before.
 */
import { and, asc, eq } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directAssignmentInvitesTable, directAssignmentsTable, directCasesTable, directClientOrgProvidersTable, providerProfilesTable,
  type OrgStaffMember,
} from "@workspace/db";
import { caseVisits, checkStaffActor, currentVisit } from "./orgCases";
import { providerEnabledForOrg } from "./directAccess";
import { generateId } from "./tokens";

export type OrgProvider = { id: string; name: string };

/** The providers Lucha may send work to (enabled for the organization, active, approved for Hasi Direct). */
export async function providersForOrg(orgId: string): Promise<OrgProvider[]> {
  const rows = await db.select({ id: providerProfilesTable.id, name: providerProfilesTable.displayName })
    .from(directClientOrgProvidersTable)
    .innerJoin(providerProfilesTable, eq(directClientOrgProvidersTable.providerId, providerProfilesTable.id))
    .where(and(
      eq(directClientOrgProvidersTable.clientOrgId, orgId), eq(directClientOrgProvidersTable.enabled, true),
      eq(providerProfilesTable.status, "active"), eq(providerProfilesTable.hasDirectApproved, true),
    ))
    .orderBy(asc(providerProfilesTable.displayName));
  return rows.map((r) => ({ id: r.id, name: r.name ?? "" })).filter((p) => p.name);
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const FILLER = new Set(["the", "a", "an", "to", "it", "el", "la", "los", "las", "de", "del", "please", "por", "favor"]);

/** Providers whose name holds the most of the words typed ("gomes handyman" finds "The Handyman"); ties are all returned. */
export function matchProviders(list: OrgProvider[], typed: string): OrgProvider[] {
  const words = fold(typed).split(" ").filter((w) => w.length >= 3 && !FILLER.has(w));
  if (words.length === 0) return [];
  // Singular and plural both count ("handymen" finds "Handyman").
  const stems = words.map((w) => w.replace(/(men|man|es|s)$/, ""));
  let best = 0;
  const scored = list.map((p) => {
    const n = fold(p.name);
    const score = stems.filter((w) => w.length >= 3 && n.includes(w)).length;
    best = Math.max(best, score);
    return { p, score };
  });
  return best === 0 ? [] : scored.filter((x) => x.score === best).map((x) => x.p);
}

export type AssignResult =
  | { ok: true; already: boolean; number: string; provider: string }
  | { ok: false; reason: "not_allowed" | "no_case" | "has_provider" | "not_enabled" | "failed"; detail?: string };

/** Offers the case's open visit to this provider now (hands-off organizations; the direct offer path). */
export async function assignByStaff(me: OrgStaffMember, caseId: string, providerId: string): Promise<AssignResult> {
  const [c] = await db.select().from(directCasesTable).where(and(eq(directCasesTable.id, caseId), eq(directCasesTable.orgId, me.orgId))).limit(1);
  if (!c || c.cancelledAt) return { ok: false, reason: "no_case" };
  if (!(await checkStaffActor(me.orgId, me.luchaUserId, c.externalPropertyId, { roles: ["property_manager", "operations_manager"] }))) {
    return { ok: false, reason: "not_allowed" };
  }
  const v = currentVisit(await caseVisits(c.id));
  if (!v) return { ok: false, reason: "no_case" };
  if (!(await providerEnabledForOrg(providerId, me.orgId))) return { ok: false, reason: "not_enabled" };
  const [p] = await db.select({ name: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, providerId)).limit(1);
  const provider = p?.name ?? "";
  if (!["draft", "declined"].includes(v.status)) {
    // Already offered to this very provider (e.g. the hands-off tick was first): that is what was asked.
    if (v.status === "invited") {
      const [inv] = await db.select({ id: directAssignmentInvitesTable.id }).from(directAssignmentInvitesTable)
        .where(and(eq(directAssignmentInvitesTable.assignmentId, v.id), eq(directAssignmentInvitesTable.providerId, providerId), eq(directAssignmentInvitesTable.status, "invited"))).limit(1);
      if (inv) return { ok: true, already: true, number: v.assignmentNumber, provider };
    }
    return { ok: false, reason: "has_provider", detail: v.status };
  }
  if (v.status === "declined") {
    await db.update(directAssignmentsTable).set({ status: "draft", assignedProviderId: null })
      .where(and(eq(directAssignmentsTable.id, v.id), eq(directAssignmentsTable.status, "declined")));
  }
  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: v.id, actor: `lucha:${me.luchaUserId} ${me.name.slice(0, 80)}`, actorRole: "org_staff",
    action: "staff_assign", description: `${me.name.slice(0, 80)} (Lucha) asked on WhatsApp to offer ${v.assignmentNumber} to ${provider}`,
  });
  const { offerFromProposal } = await import("./orgHandsOff");
  const r = await offerFromProposal(c, v.id, providerId);
  if (r.ok) return { ok: true, already: false, number: v.assignmentNumber, provider };
  if (/already offered/i.test(r.reason)) return { ok: true, already: true, number: v.assignmentNumber, provider };
  return { ok: false, reason: "failed", detail: r.reason };
}
