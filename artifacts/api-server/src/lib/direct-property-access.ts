import { and, eq, isNull, or } from "drizzle-orm";
import { db, directClientOrgPropertiesTable, hostfullyPropertiesTable, hostfullyPropertyLinksTable, luchaPropertiesTable } from "@workspace/db";

export interface SelectableProperty {
  id: string;
  name: string;
  address: string;
}

/**
 * Properties a provider may pick when creating a Hasi Direct job for an
 * organization: assigned to the org, active in the directory, and — when the
 * entry mirrors a Hostfully listing — still active in Hostfully.
 */
export async function organizationSelectableProperties(clientOrgId: string): Promise<SelectableProperty[]> {
  return db.select({
    id: luchaPropertiesTable.id,
    name: luchaPropertiesTable.name,
    address: luchaPropertiesTable.address,
  })
    .from(luchaPropertiesTable)
    .innerJoin(directClientOrgPropertiesTable, eq(directClientOrgPropertiesTable.luchaPropertyId, luchaPropertiesTable.id))
    .leftJoin(hostfullyPropertyLinksTable, eq(hostfullyPropertyLinksTable.luchaPropertyId, luchaPropertiesTable.id))
    .leftJoin(hostfullyPropertiesTable, eq(hostfullyPropertiesTable.propertyUid, hostfullyPropertyLinksTable.hostfullyPropertyUid))
    .where(and(
      eq(directClientOrgPropertiesTable.clientOrgId, clientOrgId),
      eq(directClientOrgPropertiesTable.enabled, true),
      eq(luchaPropertiesTable.isActive, true),
      or(isNull(hostfullyPropertyLinksTable.id), eq(hostfullyPropertiesTable.isActive, true)),
    ))
    .orderBy(luchaPropertiesTable.name);
}

export async function organizationHasPropertyAccess(clientOrgId: string, luchaPropertyId: string): Promise<boolean> {
  const [row] = await db.select({ id: directClientOrgPropertiesTable.id })
    .from(directClientOrgPropertiesTable)
    .innerJoin(luchaPropertiesTable, eq(directClientOrgPropertiesTable.luchaPropertyId, luchaPropertiesTable.id))
    .where(and(
      eq(directClientOrgPropertiesTable.clientOrgId, clientOrgId),
      eq(directClientOrgPropertiesTable.luchaPropertyId, luchaPropertyId),
      eq(directClientOrgPropertiesTable.enabled, true),
      eq(luchaPropertiesTable.isActive, true),
    ))
    .limit(1);
  return Boolean(row);
}

export async function organizationPropertyIds(clientOrgId: string): Promise<string[]> {
  const rows = await db.select({ id: directClientOrgPropertiesTable.luchaPropertyId })
    .from(directClientOrgPropertiesTable)
    .innerJoin(luchaPropertiesTable, eq(directClientOrgPropertiesTable.luchaPropertyId, luchaPropertiesTable.id))
    .where(and(
      eq(directClientOrgPropertiesTable.clientOrgId, clientOrgId),
      eq(directClientOrgPropertiesTable.enabled, true),
      eq(luchaPropertiesTable.isActive, true),
    ));
  return rows.map((row) => row.id);
}
