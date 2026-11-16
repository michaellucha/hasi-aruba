/**
 * An organization's Hasi Direct provider list (direct_client_org_providers). A provider who is not
 * enabled for the organization gets no new work there: no invite, no accept, no start, no access
 * codes. Work already done stays reportable: progress, problems, completion and invoices are still
 * accepted (and flagged to the admin), so nothing a provider is owed or must hand over is lost.
 */
import { and, eq } from "drizzle-orm";
import { db, directClientOrgProvidersTable } from "@workspace/db";

export const NOT_ENABLED_ERROR = "This provider is not enabled for this organization's Hasi Direct jobs";

/** True when the provider is on the organization's enabled list. Jobs without an organization are not limited. */
export async function providerEnabledForOrg(providerId: string | null | undefined, orgId: string | null | undefined): Promise<boolean> {
  if (!orgId) return true;
  if (!providerId) return false;
  const [row] = await db.select({ id: directClientOrgProvidersTable.id })
    .from(directClientOrgProvidersTable)
    .where(and(
      eq(directClientOrgProvidersTable.providerId, providerId),
      eq(directClientOrgProvidersTable.clientOrgId, orgId),
      eq(directClientOrgProvidersTable.enabled, true),
    ))
    .limit(1);
  return !!row;
}
