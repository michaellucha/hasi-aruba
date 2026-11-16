/**
 * PUT /api/v1/org/homes (contract 1.0.0-draft.7): Lucha's home list links Lucha property ids to Hasi
 * homes on an exact Hostfully UID match only; never by name, never overwriting, never deleting.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directClientOrganizationsTable, directClientOrgPropertiesTable, hostfullyPropertiesTable, hostfullyPropertyLinksTable, luchaPropertiesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { issueOrgKey, signOrgRequest } from "../lib/orgApi.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `oah-org-${tag}`;
const H = { a: `oah-a-${tag}`, b: `oah-b-${tag}`, c: `oah-c-${tag}`, notOurs: `oah-x-${tag}` };
const UID = { a: `uid-a-${tag}`, b: `uid-b-${tag}`, c: `uid-c-${tag}`, notOurs: `uid-x-${tag}` };
const L = { a: `la-${tag}`, b: `lb-${tag}`, c: `lc-${tag}`, d: `ld-${tag}`, x: `lx-${tag}` };
let apiKey = "", sign = { id: "", secret: "" }, n = 0;

function call(method: "put" | "post", path: string, body: unknown) {
  const raw = JSON.stringify(body);
  const idem = `h-${tag}-${++n}`;
  const h = signOrgRequest({ secret: sign.secret, keyId: sign.id, method, pathWithQuery: path, idempotencyKey: idem, body: raw });
  return request(app)[method](path).set("Authorization", `Bearer ${apiKey}`).set(h).set("Content-Type", "application/json").send(raw);
}
const ext = async (home: string) => (await db.select().from(directClientOrgPropertiesTable)
  .where(eq(directClientOrgPropertiesTable.luchaPropertyId, home)))[0];

describe("org API: home list links homes by Hostfully UID", () => {
  beforeAll(async () => {
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid` });
    await db.insert(luchaPropertiesTable).values(Object.values(H).map((id) => ({ id, name: `Home ${id}`, address: "Noord", createdBy: "test" })));
    await db.insert(hostfullyPropertiesTable).values(Object.entries(UID).map(([k, uid]) => ({ id: `hp-${k}-${tag}`, propertyUid: uid, name: `Listing ${k}` })));
    await db.insert(hostfullyPropertyLinksTable).values(Object.entries(UID).map(([k, uid]) => ({ id: `hl-${k}-${tag}`, luchaPropertyId: H[k as keyof typeof H], hostfullyPropertyUid: uid })));
    // The organization is served at a, b and c, not at notOurs.
    await db.insert(directClientOrgPropertiesTable).values([H.a, H.b, H.c].map((p, i) => ({ id: `oah-rel${i}-${tag}`, clientOrgId: ORG, luchaPropertyId: p, enabled: true })));
    apiKey = (await issueOrgKey(ORG, "api_key", "test")).secret;
    const s = await issueOrgKey(ORG, "lucha_signing", "test"); sign = { id: s.id, secret: s.secret };
  });

  afterAll(async () => {
    await pool.query("DELETE FROM direct_assignment_audit WHERE assignment_id IN (SELECT id FROM direct_assignments WHERE client_org_id = $1)", [ORG]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY(SELECT '%' || id || '%' FROM direct_assignments WHERE client_org_id = $1)", [ORG]).catch(() => {});
    await pool.query("DELETE FROM direct_assignments WHERE client_org_id = $1", [ORG]).catch(() => {});
    for (const t of ["direct_cases", "org_idempotency_keys", "org_request_signatures", "org_api_keys"]) await pool.query(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE event_key LIKE $1", [`org-home-conflict:${ORG}%`]).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(eq(directClientOrgPropertiesTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(hostfullyPropertyLinksTable).where(inArray(hostfullyPropertyLinksTable.luchaPropertyId, Object.values(H))).catch(() => {});
    await db.delete(hostfullyPropertiesTable).where(inArray(hostfullyPropertiesTable.propertyUid, Object.values(UID))).catch(() => {});
    await db.delete(luchaPropertiesTable).where(inArray(luchaPropertiesTable.id, Object.values(H))).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, ORG)).catch(() => {});
  });

  it("links on exact UID only; a home without a UID, an unknown UID or a home Hasi does not serve stays unmatched", async () => {
    const r = await call("put", "/api/v1/org/homes", { version: 1, homes: [
      { luchaPropertyId: L.a, hostfullyPropertyUid: UID.a, name: "Safir 4", area: "noord", active: true },
      { luchaPropertyId: L.b, hostfullyPropertyUid: null, name: `Home ${H.b}`, active: true }, // same name as the Hasi home: still not linked
      { luchaPropertyId: L.c, hostfullyPropertyUid: "uid-unknown", name: "Unknown", active: true },
      { luchaPropertyId: L.x, hostfullyPropertyUid: UID.notOurs, name: "Not served", active: true },
    ] });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ linked: 1, unchanged: 0, unmatched: [L.b, L.c, L.x], conflicts: [] });
    expect((await ext(H.a)).externalPropertyId).toBe(L.a);
    expect((await ext(H.b)).externalPropertyId).toBeNull();
  });

  it("never overwrites: a home linked to another Lucha id, or a Lucha id linked elsewhere, is a conflict and admins are told", async () => {
    // An admin linked c by hand to L.c.
    await db.update(directClientOrgPropertiesTable).set({ externalPropertyId: L.c }).where(eq(directClientOrgPropertiesTable.luchaPropertyId, H.c));
    const r = await call("put", "/api/v1/org/homes", { version: 2, homes: [
      { luchaPropertyId: L.a, hostfullyPropertyUid: UID.a, name: "Safir 4", active: true },
      { luchaPropertyId: L.d, hostfullyPropertyUid: UID.c, name: "Gold Coast", active: true }, // c already belongs to L.c
      { luchaPropertyId: L.c, hostfullyPropertyUid: UID.b, name: "Changed UID", active: true }, // L.c already linked to c, not b
    ] });
    expect(r.body).toEqual({ linked: 0, unchanged: 1, unmatched: [], conflicts: [
      { luchaPropertyId: L.d, reason: "home_linked_to_another_lucha_id" },
      { luchaPropertyId: L.c, reason: "lucha_id_linked_to_another_home" },
    ] });
    expect((await ext(H.c)).externalPropertyId).toBe(L.c);
    expect((await ext(H.b)).externalPropertyId).toBeNull();
    const bells = await pool.query("SELECT count(*)::int AS n FROM notifications WHERE event_key LIKE $1", [`org-home-conflict:${ORG}%`]);
    expect(bells.rows[0].n).toBeGreaterThanOrEqual(2);
  });

  it("active=false stops new cases without deleting the link; an older version is refused", async () => {
    const r = await call("put", "/api/v1/org/homes", { version: 3, homes: [{ luchaPropertyId: L.a, hostfullyPropertyUid: UID.a, name: "Safir 4", active: false }] });
    expect(r.body).toMatchObject({ linked: 0, unchanged: 1 });
    expect(await ext(H.a)).toMatchObject({ externalPropertyId: L.a, externalActive: false });
    const body = { luchaCaseId: `wo-${tag}`, luchaPropertyId: L.a, propertyName: "x", title: "t", description: "d", trade: "ac", area: "noord", urgency: "routine", reportedAt: "2026-11-16T09:00:00-04:00" };
    expect((await call("post", "/api/v1/org/cases", body)).status).toBe(403);
    expect((await call("put", "/api/v1/org/homes", { version: 2, homes: [] })).body.error).toBe("stale_state");
    await call("put", "/api/v1/org/homes", { version: 4, homes: [{ luchaPropertyId: L.a, hostfullyPropertyUid: UID.a, name: "Safir 4", active: true }] });
    expect((await call("post", "/api/v1/org/cases", { ...body, hostfullyPropertyUid: UID.b })).body.error).toBe("conflict");
    expect((await call("post", "/api/v1/org/cases", { ...body, hostfullyPropertyUid: UID.a })).status).toBe(201);
  });
});
