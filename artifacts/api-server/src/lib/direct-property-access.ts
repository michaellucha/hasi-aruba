import { and, eq } from "drizzle-orm";
import { db, directClientOrgPropertiesTable, luchaPropertiesTable } from "@workspace/db";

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
