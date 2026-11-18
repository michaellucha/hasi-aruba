/**
 * Hasi → Lucha event delivery (events.md): batches of 1–50 events (≤256 KB), in sequence order per
 * case, POSTed to {integrationBaseUrl}/api/integrations/hasi/events and signed with the org's
 * `hasi_signing` secret. 200 = every event stored. Anything else is retried with backoff; after
 * 24 h without delivery Hasi admins are told once (Lucha can still fill gaps with GET /events).
 * Once delivered, an `ai.staff_exchange` event loses its question and answer text (Hasi keeps no copy).
 */
import { and, asc, eq, inArray, isNull, isNotNull, lte, or, sql } from "drizzle-orm";
import { db, directCaseEventsTable, directCasesTable, directClientOrganizationsTable } from "@workspace/db";
import { currentHasiSigningKey, signOrgRequest } from "./orgApi";
import { eventView } from "./orgCases";
import { notifyAdmin } from "./notify";
import { logger } from "./logger";

export const EVENTS_PATH = "/api/integrations/hasi/events";
const MAX_BATCH = 50;
const MAX_BYTES = 256 * 1024;
const ALERT_AFTER_MS = 24 * 3600_000;

type Fetcher = typeof fetch;
let fetcher: Fetcher = (...a) => fetch(...a);
export function setEventFetcherForTests(f?: Fetcher) { fetcher = f ?? ((...a) => fetch(...a)); }

/** Backoff after n failed attempts: 15 s, 30 s, 1 min … capped at 30 min. */
export const backoffMs = (attempts: number) => Math.min(15_000 * 2 ** Math.max(attempts - 1, 0), 30 * 60_000);

/** Sends pending events for every organization that has an integration URL and a Hasi signing key. */
export async function deliverPendingEvents(): Promise<{ sent: number; failed: number }> {
  const orgs = await db.select({ id: directClientOrganizationsTable.id, url: directClientOrganizationsTable.integrationBaseUrl })
    .from(directClientOrganizationsTable)
    .where(and(isNotNull(directClientOrganizationsTable.integrationBaseUrl), eq(directClientOrganizationsTable.isActive, true)));
  let sent = 0, failed = 0;
  for (const org of orgs) {
    try {
      const r = await deliverForOrg(org.id, org.url!);
      sent += r.sent; failed += r.failed;
    } catch (err) {
      logger.error({ err, orgId: org.id }, "case event delivery failed");
    }
  }
  return { sent, failed };
}

export async function deliverForOrg(orgId: string, baseUrl: string): Promise<{ sent: number; failed: number }> {
  let base: URL;
  try { base = new URL(baseUrl); } catch { return { sent: 0, failed: 0 }; }
  if (base.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && base.hostname === "127.0.0.1")) return { sent: 0, failed: 0 };
  const key = await currentHasiSigningKey(orgId);
  if (!key) return { sent: 0, failed: 0 };

  const rows = await db.select({ e: directCaseEventsTable, luchaCaseId: directCasesTable.luchaCaseId, reportedAt: directCasesTable.reportedAt })
    .from(directCaseEventsTable)
    .innerJoin(directCasesTable, eq(directCaseEventsTable.caseId, directCasesTable.id))
    .where(and(
      eq(directCasesTable.orgId, orgId),
      isNull(directCaseEventsTable.deliveredAt),
      or(isNull(directCaseEventsTable.nextAttemptAt), lte(directCaseEventsTable.nextAttemptAt, new Date())),
    ))
    .orderBy(asc(directCaseEventsTable.caseId), asc(directCaseEventsTable.sequence))
    .limit(MAX_BATCH * 4);
  if (rows.length === 0) return { sent: 0, failed: 0 };

  // A case whose earlier event is still waiting for its retry time is held back, so a case's
  // events never arrive out of order.
  const waiting = await db.select({ caseId: directCaseEventsTable.caseId, seq: sql<number>`min(${directCaseEventsTable.sequence})` })
    .from(directCaseEventsTable)
    .where(and(inArray(directCaseEventsTable.caseId, [...new Set(rows.map((r) => r.e.caseId))]), isNull(directCaseEventsTable.deliveredAt)))
    .groupBy(directCaseEventsTable.caseId);
  const firstPending = new Map(waiting.map((w) => [w.caseId, Number(w.seq)]));
  const ready = rows.filter((r) => {
    const first = firstPending.get(r.e.caseId);
    return first === undefined || first === r.e.sequence || rows.some((x) => x.e.caseId === r.e.caseId && x.e.sequence === first);
  });

  let sent = 0, failed = 0;
  let i = 0;
  while (i < ready.length) {
    const batch: typeof ready = [];
    let bytes = 2;
    while (i < ready.length && batch.length < MAX_BATCH) {
      const size = Buffer.byteLength(JSON.stringify(eventView({ id: ready[i].e.caseId, luchaCaseId: ready[i].luchaCaseId, reportedAt: ready[i].reportedAt }, ready[i].e))) + 1;
      if (batch.length > 0 && bytes + size > MAX_BYTES) break;
      batch.push(ready[i]); bytes += size; i++;
    }
    const body = JSON.stringify({ events: batch.map((r) => eventView({ id: r.e.caseId, luchaCaseId: r.luchaCaseId, reportedAt: r.reportedAt }, r.e)) });
    const path = EVENTS_PATH;
    const url = new URL(path, base).toString();
    const ids = batch.map((r) => r.e.id);
    let ok = false, error = "";
    try {
      const res = await fetcher(url, {
        method: "POST", body, redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: { "Content-Type": "application/json", ...signOrgRequest({ secret: key.secret, keyId: key.keyId, method: "POST", pathWithQuery: path, body }) },
      });
      ok = res.status === 200;
      if (!ok) error = `HTTP ${res.status}`;
    } catch (err) {
      error = err instanceof Error ? err.message.slice(0, 200) : "network error";
    }
    if (ok) {
      await db.update(directCaseEventsTable).set({ deliveredAt: new Date(), lastError: null }).where(inArray(directCaseEventsTable.id, ids));
      // events.md draft 8: Hasi keeps no copy of a staff member's WhatsApp question to Hasi AI or of the
      // answer. Lucha has stored the event (200), so the text goes; who asked and when stay.
      const exchanges = batch.filter((r) => r.e.type === "ai.staff_exchange").map((r) => r.e.id);
      if (exchanges.length) {
        await db.update(directCaseEventsTable)
          .set({ data: sql`${directCaseEventsTable.data} || '{"question": null, "answer": null, "textRemoved": true}'::jsonb` })
          .where(inArray(directCaseEventsTable.id, exchanges));
      }
      sent += ids.length;
    } else {
      failed += ids.length;
      for (const r of batch) {
        const attempts = r.e.attempts + 1;
        await db.update(directCaseEventsTable)
          .set({ attempts, lastError: error, nextAttemptAt: new Date(Date.now() + backoffMs(attempts)) })
          .where(eq(directCaseEventsTable.id, r.e.id));
      }
      const oldest = batch.reduce((m, r) => Math.min(m, r.e.occurredAt.getTime()), Date.now());
      if (Date.now() - oldest > ALERT_AFTER_MS) {
        notifyAdmin({
          eventKey: `org-events-undelivered:${orgId}:${new Date().toISOString().slice(0, 10)}`,
          title: "Case updates not reaching the organization",
          body: `Hasi could not deliver case updates for 24 hours (${error}). Lucha can still fetch them; check their connection.`,
          linkPath: `/admin/direct/client-orgs/${orgId}`,
        }).catch(() => {});
      }
      break; // keep order: stop this round after a failure
    }
  }
  return { sent, failed };
}
