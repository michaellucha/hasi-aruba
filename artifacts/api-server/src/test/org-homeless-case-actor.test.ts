/**
 * A case without a linked home (externalPropertyId "") may only be handled by the organization's
 * operations managers: Lucha's permissions are per home (Lucha Lead, 18 Nov). A general question (no case,
 * null) still only needs the person on the staff list.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { directClientOrganizationsTable, orgStaffMembersTable } from "@workspace/db/schema";
import { checkStaffActor } from "../lib/orgCases.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `ohc-org-${tag}`;

describe("actor checks on a case without a linked home", () => {
  beforeAll(async () => {
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid` });
    await db.insert(orgStaffMembersTable).values([
      { id: `ohc-pm-${tag}`, orgId: ORG, luchaUserId: "u-pm", name: "Pam", phone: "+2975550901", role: "property_manager", homes: ["h1"], canVerify: true },
      { id: `ohc-ops-${tag}`, orgId: ORG, luchaUserId: "u-ops", name: "Olga", phone: "+2975550902", role: "operations_manager", homes: [], canVerify: true },
      { id: `ohc-ag-${tag}`, orgId: ORG, luchaUserId: "u-ag", name: "Ana", phone: "+2975550903", role: "agent", homes: ["h1"] },
    ]);
  });
  afterAll(async () => {
    await db.delete(orgStaffMembersTable).where(eq(orgStaffMembersTable.orgId, ORG)).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, ORG)).catch(() => {});
  });

  it("only operations managers may act on a home-less case", async () => {
    expect(await checkStaffActor(ORG, "u-ops", "")).not.toBeNull();
    expect(await checkStaffActor(ORG, "u-ops", "", { permission: "canVerify" })).not.toBeNull();
    expect(await checkStaffActor(ORG, "u-pm", "")).toBeNull();
    expect(await checkStaffActor(ORG, "u-ag", "")).toBeNull();
  });

  it("homes still decide for a linked case, and a general question only needs the list", async () => {
    expect(await checkStaffActor(ORG, "u-pm", "h1")).not.toBeNull();
    expect(await checkStaffActor(ORG, "u-ops", "h1")).toBeNull(); // h1 is not in Olga's homes
    expect(await checkStaffActor(ORG, "u-ag", null)).not.toBeNull();
    expect(await checkStaffActor(ORG, "u-nobody", null)).toBeNull();
  });
});
