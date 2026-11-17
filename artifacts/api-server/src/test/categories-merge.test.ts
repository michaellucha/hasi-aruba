/**
 * Service categories (Michael, 17 Nov 2026): nine public categories, seven Hasi Direct job types.
 * The merged categories stay (inactive) and their references move to the category that took them
 * over, without changing any fee rule a job would find.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { pool } from "@workspace/db";
import app from "../app.js";
import { applyCategoryLists, mergeCategoryReferences, seedCategories } from "../seed-startup.js";
import {
  CATEGORY_HINTS, DIRECT_CATEGORIES, DIRECT_CATEGORY_MERGES, PUBLIC_CATEGORIES, PUBLIC_CATEGORY_MERGES, SERVICE_CATEGORY_SEED,
  DIRECT_CATEGORY_SEED, currentCategoryId, currentDirectCategoryId,
} from "../lib/serviceCategories.js";
import { readFileSync } from "node:fs";
import { TRADES, tradeToDirectCategory } from "../lib/orgCases.js";

/** The website's own copy of the lists (artifacts/hasi-aruba/src/lib/service-categories.ts), read as text. */
const SITE_LIB = readFileSync(new URL("../../../hasi-aruba/src/lib/service-categories.ts", import.meta.url), "utf8");
function siteMap(name: string): Record<string, string> {
  const body = SITE_LIB.slice(SITE_LIB.indexOf(`export const ${name}`)).split("};")[0]!;
  return Object.fromEntries([...body.matchAll(/'((?:d?cat)-\d+)':\s*'((?:d?cat)-\d+)'/g)].map((m) => [m[1], m[2]]));
}

const tag = Math.random().toString(36).slice(2, 8);
const id = (s: string) => `c9-${tag}-${s}`;
// Temporary categories so the shared test database's real ones are not changed under other tests.
const S = id("s"), M1 = id("m1"), M2 = id("m2"), M3 = id("m3");
const DS = id("ds"), DM = id("dm");
const P1 = id("p1"), P2 = id("p2"), P3 = id("p3"), P4 = id("p4");
const O1 = id("o1"), O2 = id("o2");
const R1 = id("r1"), R2 = id("r2"), R3 = id("r3"), RS = id("rs"), R4 = id("r4");
const A1 = id("a1"), A2 = id("a2"), A3 = id("a3"), A4 = id("a4"), A5 = id("a5");
const SUB = id("sub"), REQ = id("req"), REQ3 = id("req3"), REV = id("rev");
const WA = "2975550191";
const plan = { publicMerges: { [M1]: S, [M2]: S, [M3]: S }, directMerges: { [DM]: DS } };
const today = new Date().toISOString().slice(0, 10);
const webEmails = `c9-${tag}-%@example.invalid`;

/** The rule an approval picks today: provider + organization + category, active and in date, newest first (lib/directCompletionReview.ts). */
async function feeRuleFor(providerId: string | null, orgId: string, categoryId: string): Promise<string | null> {
  if (!providerId) return null;
  const r = await pool.query(
    `SELECT id FROM provider_fee_rules WHERE provider_id = $1 AND client_org_id = $2 AND category_id = $3 AND is_active
       AND (effective_from IS NULL OR effective_from <= $4) AND (effective_to IS NULL OR effective_to >= $4)
     ORDER BY created_at DESC LIMIT 1`, [providerId, orgId, categoryId, today]);
  return r.rows[0]?.id ?? null;
}
/** The provider pre-selected for a new job of an organization + category (routes/admin-direct.ts, org-portal.ts). */
async function routeRuleFor(orgId: string, categoryId: string): Promise<string | null> {
  const r = await pool.query(
    `SELECT id FROM provider_fee_rules WHERE client_org_id = $1 AND category_id = $2 AND is_active
       AND (effective_from IS NULL OR effective_from <= $3) AND (effective_to IS NULL OR effective_to >= $3)
     ORDER BY created_at DESC LIMIT 1`, [orgId, categoryId, today]);
  return r.rows[0]?.id ?? null;
}
const one = async (q: string, p: unknown[]) => (await pool.query(q, p)).rows[0];

async function cleanup() {
  const rules = [R1, R2, R3, RS, R4];
  await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [rules]).catch(() => {});
  await pool.query("DELETE FROM provider_fee_rules WHERE id = ANY($1)", [rules]).catch(() => {});
  await pool.query("DELETE FROM direct_assignments WHERE id = ANY($1)", [[A1, A2, A3, A4, A5]]).catch(() => {});
  await pool.query("DELETE FROM customer_requests WHERE id = ANY($1)", [[REQ, REQ3]]).catch(() => {});
  await pool.query("DELETE FROM service_subcategories WHERE id = $1", [SUB]).catch(() => {});
  await pool.query("DELETE FROM provider_services WHERE provider_id = ANY($1)", [[P1, P2, P3, P4]]).catch(() => {});
  await pool.query("DELETE FROM hostfully_reviews WHERE id = $1", [REV]).catch(() => {});
  await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [WA]).catch(() => {});
  await pool.query("DELETE FROM provider_profiles WHERE id = ANY($1)", [[P1, P2, P3, P4]]).catch(() => {});
  await pool.query("DELETE FROM direct_client_organizations WHERE id = ANY($1)", [[O1, O2]]).catch(() => {});
  await pool.query("DELETE FROM service_categories WHERE id = ANY($1)", [[S, M1, M2, M3]]).catch(() => {});
  await pool.query("DELETE FROM direct_categories WHERE id = ANY($1)", [[DS, DM]]).catch(() => {});
}

describe("Service categories: nine public, seven Hasi Direct", () => {
  beforeAll(async () => {
    await cleanup();
    for (const [cid, active] of [[S, true], [M1, false], [M2, false], [M3, true]] as const) {
      await pool.query("INSERT INTO service_categories (id, name, name_es, slug, sort_order, is_active) VALUES ($1, $1, $1, $1, 500, $2)", [cid, active]);
    }
    for (const [cid, active] of [[DS, true], [DM, false]] as const) {
      await pool.query("INSERT INTO direct_categories (id, name, name_es, slug, sort_order, is_active) VALUES ($1, $1, $1, $1, 500, $2)", [cid, active]);
    }
    for (const p of [P1, P2, P3, P4]) {
      await pool.query("INSERT INTO provider_profiles (id, display_name, email, status, has_direct_approved) VALUES ($1, $1, $2, 'active', true)", [p, `${p}@test.invalid`]);
    }
    for (const o of [O1, O2]) await pool.query("INSERT INTO direct_client_organizations (id, name, finance_email) VALUES ($1, $1, $2)", [o, `${o}@test.invalid`]);

    // Provider links: P1 has S and M1 (duplicate after the move), P2 has M1 and M2 (one survives), P3 only M2.
    const links: Array<[string, string]> = [[P1, S], [P1, M1], [P2, M1], [P2, M2], [P3, M2], [P4, M3]];
    for (const [i, [p, c]] of links.entries()) await pool.query("INSERT INTO provider_services (id, provider_id, category_id) VALUES ($1, $2, $3)", [id(`ps${i}`), p, c]);

    // Fee rules. O1: one rule on M1, nothing on S → moves. O2: S already has P2's rule → P2's and P3's merged rules stay.
    const rules: Array<[string, string, string, string, number, string]> = [
      [R1, P1, O1, M1, 30, "2026-01-01"],
      [RS, P2, O2, S, 20, "2026-01-02"],
      [R2, P2, O2, M1, 35, "2026-01-03"], // newer than RS: moving it would win the routing for O2 + S
      [R3, P3, O2, M2, 40, "2026-01-04"],
      [R4, P4, O1, M3, 50, "2026-01-05"], // M3 is switched on (an admin kept it): not touched
    ];
    for (const [rid, p, o, c, pct, at] of rules) {
      await pool.query(
        `INSERT INTO provider_fee_rules (id, provider_id, client_org_id, category_id, name, percentage, fee_basis, is_active, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'labor_only', true, $7)`, [rid, p, o, c, `Fee ${rid}`, pct, at]);
    }

    // Direct jobs.
    const jobs: Array<[string, string, string | null, string, string | null]> = [
      [A1, O1, P1, M1, DM], // its rule moves with it
      [A2, O2, P2, M1, null], // P2's merged rule stays → the job stays
      [A3, O2, null, M2, null], // not assigned yet, a merged rule for O2 stays → stays
      [A4, O1, P4, M2, null], // no rule anywhere for P4 + O1 → moves
      [A5, O1, P4, M3, null], // M3 is on → untouched
    ];
    for (const [aid, o, p, c, dc] of jobs) {
      await pool.query(
        `INSERT INTO direct_assignments (id, assignment_number, client_org_id, assignment_type, status, assigned_provider_id, property_name, title, description, created_by, category_id, direct_category_id)
         VALUES ($1, $1, $2, 'direct', 'in_progress', $3, 'Villa', 'Fix', 'Fix it', 'c9@test.invalid', $4, $5)`, [aid, o, p, c, dc]);
    }

    // A public request with a subcategory of the merged category, a Hostfully suggestion, a WhatsApp draft.
    await pool.query("INSERT INTO service_subcategories (id, category_id, name, name_es) VALUES ($1, $2, 'Walls', 'Paredes')", [SUB, M1]);
    for (const [rid, c, sub] of [[REQ, M1, SUB], [REQ3, M3, null]] as const) {
      await pool.query(
        `INSERT INTO customer_requests (id, request_number, full_name, whatsapp, email, category_id, subcategory_id, area_id, title, description, status_token)
         VALUES ($1, $1, 'Cat Test', '+2975550191', $2, $3, $4, 'area-001', 'Paint', 'Paint the wall please', $1)`,
        [rid, `c9-${tag}-${rid}@example.invalid`, c, sub]);
    }
    await pool.query(
      "INSERT INTO hostfully_reviews (id, review_uid, property_uid, rating, review_date, suggested_category_id) VALUES ($1, $1, 'prop', 4, now(), $2)", [REV, M2]);
    await pool.query(
      "INSERT INTO wa_contacts (wa_id, language, state) VALUES ($1, 'es', $2::jsonb)",
      [WA, JSON.stringify({ flow: "intake", step: "confirm", data: { description: "pintar", categoryId: M1, categoryName: "Pintura" } })]);
  });

  afterAll(async () => {
    await cleanup();
    await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE email LIKE $1", [webEmails]).catch(() => {});
    await pool.end();
  });

  it("moves every reference, keeps fee rules and their jobs where a move would change a fee, and is idempotent", async () => {
    const jobs = [[A1, O1, P1, M1], [A2, O2, P2, M1], [A3, O2, null, M2], [A4, O1, P4, M2], [A5, O1, P4, M3]] as const;
    const before = await Promise.all(jobs.map(([, o, p, c]) => feeRuleFor(p, o, c)));
    const routeBefore = { o1: await routeRuleFor(O1, S), o2: await routeRuleFor(O2, S) };

    const report = await mergeCategoryReferences(plan);

    // Fee rules: R1 moved; R2 and R3 are conflicts for Michael; amounts untouched; M3 (switched on) untouched.
    expect(report.feeRulesMoved.map((r) => r.ruleId)).toEqual([R1]);
    expect(report.feeRuleConflicts.map((r) => r.ruleId).sort()).toEqual([R2, R3].sort());
    expect(report.feeRuleConflicts[0]!.reason).toContain(RS);
    const rules = (await pool.query("SELECT id, category_id, percentage FROM provider_fee_rules WHERE id = ANY($1) ORDER BY id", [[R1, R2, R3, RS, R4]])).rows;
    expect(Object.fromEntries(rules.map((r) => [r.id, [r.category_id, Number(r.percentage)]]))).toEqual({
      [R1]: [S, 30], [R2]: [M1, 35], [R3]: [M2, 40], [RS]: [S, 20], [R4]: [M3, 50],
    });

    // Jobs: A1 and A4 moved; A2 and A3 kept on their merged category; A5 untouched; Direct job type moved.
    const cats = Object.fromEntries((await pool.query("SELECT id, category_id, direct_category_id FROM direct_assignments WHERE id = ANY($1)", [jobs.map((j) => j[0])])).rows.map((r) => [r.id, r]));
    expect([cats[A1].category_id, cats[A2].category_id, cats[A3].category_id, cats[A4].category_id, cats[A5].category_id]).toEqual([S, M1, M2, S, M3]);
    expect(cats[A1].direct_category_id).toBe(DS);
    expect(report.assignmentsKept.map((k) => k.id).sort()).toEqual([A2, A3].sort());

    // Money: every job finds exactly the fee rule it found before, and new jobs on S route as before for O2.
    const after = await Promise.all(jobs.map(([aid, o, p]) => feeRuleFor(p, o, cats[aid].category_id)));
    expect(after).toEqual(before);
    expect(before[0]).toBe(R1);
    expect(await routeRuleFor(O2, S)).toBe(routeBefore.o2);
    expect(routeBefore.o2).toBe(RS);
    // O1 had no rule on S: R1 now routes new S jobs for O1 (reported as moved, so Michael sees it).
    expect(routeBefore.o1).toBeNull();
    expect(await routeRuleFor(O1, S)).toBe(R1);

    // Requests, subcategory, Hostfully suggestion, WhatsApp draft.
    expect((await one("SELECT category_id FROM customer_requests WHERE id = $1", [REQ])).category_id).toBe(S);
    expect((await one("SELECT category_id FROM customer_requests WHERE id = $1", [REQ3])).category_id).toBe(M3);
    expect((await one("SELECT category_id FROM service_subcategories WHERE id = $1", [SUB])).category_id).toBe(S);
    expect((await one("SELECT suggested_category_id FROM hostfully_reviews WHERE id = $1", [REV])).suggested_category_id).toBe(S);
    const wa = (await one("SELECT state FROM wa_contacts WHERE wa_id = $1", [WA])).state;
    expect(wa.data).toMatchObject({ categoryId: S, description: "pintar", categoryName: S });
    expect(wa).toMatchObject({ flow: "intake", step: "confirm" });

    // Provider links: one per provider and category, the switched-on M3 untouched.
    const links = (await pool.query("SELECT provider_id, category_id FROM provider_services WHERE provider_id = ANY($1) ORDER BY provider_id, category_id", [[P1, P2, P3, P4]])).rows;
    expect(links.map((l) => `${l.provider_id}:${l.category_id}`)).toEqual([`${P1}:${S}`, `${P2}:${S}`, `${P3}:${S}`, `${P4}:${M3}`]);
    expect(report.providerLinksDeduped).toBe(2);

    // The merged categories themselves are still there.
    expect((await pool.query("SELECT id FROM service_categories WHERE id = ANY($1)", [[M1, M2]])).rowCount).toBe(2);

    // Again: nothing more moves, the same conflicts are reported, the same jobs stay.
    const again = await mergeCategoryReferences(plan);
    expect(again.moved).toEqual({});
    expect(again.providerLinksDeduped).toBe(0);
    expect(again.feeRulesMoved).toEqual([]);
    expect(again.feeRuleConflicts.map((r) => r.ruleId).sort()).toEqual([R2, R3].sort());
    expect(again.assignmentsKept.map((k) => k.id).sort()).toEqual([A2, A3].sort());
    expect(await Promise.all(jobs.map(async ([aid, o, p]) => feeRuleFor(p, o, (await one("SELECT category_id FROM direct_assignments WHERE id = $1", [aid])).category_id)))).toEqual(before);
  });

  it("the real lists: nine public categories and seven Direct job types; seeding again revives nothing", async () => {
    await seedCategories();
    await seedCategories();
    expect(await applyCategoryLists()).toBe(false); // one time only
    const pub = (await pool.query("SELECT id, name, is_active FROM service_categories WHERE id LIKE 'cat-%' ORDER BY sort_order, id")).rows;
    expect(pub.filter((c) => c.is_active).map((c) => c.id)).toEqual(PUBLIC_CATEGORIES.map((c) => c.id));
    for (const merged of Object.keys(PUBLIC_CATEGORY_MERGES)) expect(pub.find((c) => c.id === merged)?.is_active).toBe(false);
    const dir = (await pool.query("SELECT id, is_active FROM direct_categories WHERE id LIKE 'dcat-%' ORDER BY sort_order, id")).rows;
    expect(dir.filter((c) => c.is_active).map((c) => c.id)).toEqual(DIRECT_CATEGORIES.map((c) => c.id));
    for (const merged of Object.keys(DIRECT_CATEGORY_MERGES)) expect(dir.find((c) => c.id === merged)?.is_active).toBe(false);

    // The seed lists themselves never create a merged category switched on.
    for (const c of [...SERVICE_CATEGORY_SEED, ...DIRECT_CATEGORY_SEED]) {
      if (PUBLIC_CATEGORY_MERGES[c.id] || DIRECT_CATEGORY_MERGES[c.id]) expect(c.isActive).toBe(false);
    }
    // No merged reference is left on the real categories unless a fee rule holds it.
    const left = await pool.query("SELECT count(*)::int AS n FROM customer_requests WHERE category_id = ANY($1)", [Object.keys(PUBLIC_CATEGORY_MERGES)]);
    expect(left.rows[0].n).toBe(0);

    // The public list (website, request form, provider application) shows the nine.
    const res = await request(app).get("/api/categories");
    expect(res.status).toBe(200);
    const real = (list: Array<{ id: string }>) => list.map((c) => c.id).filter((x) => !x.startsWith("c9-")); // not this file's temporary ones
    expect(real(res.body)).toEqual(PUBLIC_CATEGORIES.map((c) => c.id));
    expect(res.body.find((c: { id: string }) => c.id === "cat-010").name).toBe("Cleaning");
    const direct = await request(app).get("/api/categories/direct");
    expect(real(direct.body)).toEqual(DIRECT_CATEGORIES.map((c) => c.id));
  });

  it("an old category id from a page opened before is saved under the category that took it over", async () => {
    expect(await currentCategoryId("cat-004")).toBe("cat-000");
    expect(await currentCategoryId("cat-014")).toBe("cat-002");
    expect(await currentCategoryId("cat-008")).toBe("cat-009");
    expect(await currentCategoryId("cat-001")).toBe("cat-001");
    expect(await currentDirectCategoryId("dcat-009")).toBe("dcat-001");
    const res = await request(app).post("/api/requests").send({
      fullName: "Category Test", whatsapp: "+2975550192", email: `c9-${tag}-web@example.invalid`,
      categoryId: "cat-004", areaId: "area-001", title: "Paint a wall", description: "Please paint the bedroom wall",
      agreeToTerms: true, timingType: "standard", inspectionAccepted: true,
    });
    expect(res.status).toBe(201);
    const saved = await one("SELECT category_id FROM customer_requests WHERE email = $1", [`c9-${tag}-web@example.invalid`]);
    expect(saved.category_id).toBe("cat-000");
  });

  it("Lucha's trades keep the contract and map onto the seven Direct job types", () => {
    const active = new Set(DIRECT_CATEGORIES.map((c) => c.id));
    for (const t of TRADES) expect(active.has(tradeToDirectCategory(t))).toBe(true);
    expect(TRADES).toEqual(["general", "ac", "plumbing", "electrical", "appliance", "painting", "cleaning", "pool", "security", "other"]);
    expect(["painting", "security", "other", "general"].map(tradeToDirectCategory)).toEqual(["dcat-001", "dcat-001", "dcat-001", "dcat-001"]);
    expect(tradeToDirectCategory("pool")).toBe("dcat-008");
    expect(tradeToDirectCategory("ac")).toBe("dcat-002");
    expect(tradeToDirectCategory("appliance")).toBe("dcat-005");
  });

  it("the website's old-link redirects and descriptions match the server's lists", () => {
    // The website redirects /request?category=<merged id> with its own copy of the merge list.
    expect(siteMap("MERGED_CATEGORIES")).toEqual(PUBLIC_CATEGORY_MERGES);
    expect(siteMap("MERGED_DIRECT_CATEGORIES")).toEqual(DIRECT_CATEGORY_MERGES);
    const described = [...SITE_LIB.slice(0, SITE_LIB.indexOf("export function categoryDescription")).matchAll(/'(cat-\d+)': \{/g)].map((m) => m[1]);
    expect(described.sort()).toEqual(PUBLIC_CATEGORIES.map((c) => c.id).sort());
    expect(Object.keys(CATEGORY_HINTS).sort()).toEqual(PUBLIC_CATEGORIES.map((c) => c.id).sort());
    // Michael's wording for Cleaning.
    expect(SITE_LIB).toContain("en: 'Home cleaning and deep cleaning of sofas, mattresses, carpets and upholstery'");
    expect(SITE_LIB).toContain("es: 'Limpieza de casa y limpieza profunda de sofás, colchones, alfombras y tapicería'");
    for (const target of Object.values(PUBLIC_CATEGORY_MERGES)) expect(PUBLIC_CATEGORIES.some((c) => c.id === target)).toBe(true);
  });
});
