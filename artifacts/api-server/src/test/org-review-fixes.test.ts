/**
 * Lucha ↔ Hasi release review (c326827), nice-to-haves without a better home:
 *   5. a Lucha file copy reads with a 15 MB cap even without a content-length;
 *   9. the case sync takes a bounded batch per pass, least recently synced first.
 * (1, 2, 6 and M2 are in org-api-staff-whatsapp.test.ts; 3, 7 and M1 in org-api-money.test.ts.)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import { directCasesTable, directClientOrganizationsTable } from "@workspace/db/schema";
import { copyLuchaFile, readCapped, setCasePhotoFetcherForTests } from "../lib/orgCases.js";
import { syncOpenCases } from "../lib/orgCaseSync.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `orf-org-${tag}`;
const MB = 1024 * 1024;

/** A body of `chunks` × 1 MB, pulled on demand; `pulled()` says how many chunks were read. */
function slowBody(chunks: number) {
  let n = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      if (n >= chunks) return ctrl.close();
      n++;
      ctrl.enqueue(new Uint8Array(MB));
    },
  }, { highWaterMark: 0 });
  return { stream, pulled: () => n };
}

describe("review nice-to-haves 5 and 9", () => {
  beforeAll(async () => {
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Review Fixes Test", financeEmail: `${ORG}@test.invalid` });
  });

  afterAll(async () => {
    setCasePhotoFetcherForTests();
    await pool.query("DELETE FROM direct_cases WHERE org_id = $1", [ORG]).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, ORG)).catch(() => {});
  });

  it("readCapped stops reading past the cap; under the cap it returns the whole body", async () => {
    const big = slowBody(20);
    expect(await readCapped(new Response(big.stream), 3 * MB)).toBeNull();
    expect(big.pulled()).toBeGreaterThanOrEqual(3);
    expect(big.pulled()).toBeLessThanOrEqual(5);
    const small = slowBody(2);
    expect((await readCapped(new Response(small.stream), 3 * MB))?.length).toBe(2 * MB);
  });

  it("a Lucha file without a content-length is rejected once it passes 15 MB, without reading it all", async () => {
    const before = process.env.LUCHA_MEDIA_HOSTS;
    process.env.LUCHA_MEDIA_HOSTS = "files.lucha.test";
    const body = slowBody(40);
    setCasePhotoFetcherForTests((async () => new Response(body.stream, { status: 200, headers: { "content-type": "image/jpeg" } })) as typeof fetch);
    try {
      const r = await copyLuchaFile("https://files.lucha.test/p.jpg", /^image\/jpeg$/, `direct-cases/orf-${tag}`);
      expect(r).toEqual({ ok: false, reason: "rejected" });
      expect(body.pulled()).toBeGreaterThanOrEqual(15);   // it was read up to the cap…
      expect(body.pulled()).toBeLessThanOrEqual(18);      // …and not further
    } finally {
      setCasePhotoFetcherForTests();
      if (before === undefined) delete process.env.LUCHA_MEDIA_HOSTS; else process.env.LUCHA_MEDIA_HOSTS = before;
    }
  });

  it("syncOpenCases takes at most its limit per pass, the least recently synced first", async () => {
    const ids = [`orf-${tag}-c1`, `orf-${tag}-c2`, `orf-${tag}-c3`];
    await db.insert(directCasesTable).values(ids.map((id) => ({
      id, orgId: ORG, luchaCaseId: `wo-${id}`, externalPropertyId: `ext-${tag}`, trade: "plumbing", area: "noord", urgency: "routine",
      reportedAt: new Date(), syncState: { stage: "received", financialStatus: "none", providerId: null, visits: {}, priceTotal: null, priceConfirmedTotal: null },
    })));
    // Everything waiting in this database is synced now; then these three are made the oldest (c1 first).
    await syncOpenCases(10_000);
    await db.update(directCasesTable).set({ syncedAt: sql`'2000-01-01'::timestamptz - (interval '1 minute' * (4 - right(id, 1)::int))` as never })
      .where(inArray(directCasesTable.id, ids));
    const t0 = new Date();
    await syncOpenCases(2);
    const touched = (await pool.query("SELECT id FROM direct_cases WHERE synced_at >= $1 ORDER BY id", [t0])).rows.map((r) => r.id as string);
    // Other test files run in parallel and may add never-synced cases, which rightly come first; so only
    // assert the limit and that c3 (newer than c1 and c2) is never taken before them.
    expect(touched).toHaveLength(2);
    expect(touched).not.toContain(ids[2]);  // the most recently synced of the three waits for the next pass
  });
});
