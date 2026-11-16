/**
 * Turns changes on a case's visits into contract events (events.md), whatever path made the change:
 * provider portal, WhatsApp, admin pages or background jobs. Each open case keeps the state Lucha was
 * last told (`direct_cases.sync_state`); a short job compares it with the current state and records
 * the differences as events. Polling instead of hooks keeps every existing route untouched.
 */
import { eq, isNull, or, sql, gt } from "drizzle-orm";
import { db, directCasesTable, type DirectCase } from "@workspace/db";
import { appendCaseEvent, caseView, caseVisits } from "./orgCases";
import { masked } from "./customerPrivacy";
import { logger } from "./logger";

type View = Awaited<ReturnType<typeof caseView>>;

export interface SyncState {
  stage: string;
  financialStatus: string;
  providerId: string | null;
  visits: Record<string, string>;
  priceTotal: number | null;
  priceConfirmedTotal: number | null;
}

export function stateOf(v: View): SyncState {
  return {
    stage: v.stage,
    financialStatus: v.financialStatus,
    providerId: v.provider?.providerId ?? null,
    visits: Object.fromEntries(v.visits.map((x) => [x.visitId, x.status])),
    priceTotal: v.priceToConfirm?.total ?? null,
    priceConfirmedTotal: v.priceToConfirm?.confirmedAt ? v.priceToConfirm.total : null,
  };
}

const money = (n: number) => Math.round(n * 100) / 100;

/** Records events for the differences between what Lucha was told (prev) and now. Returns how many. */
export async function syncCase(c: DirectCase): Promise<number> {
  const visits = await caseVisits(c.id);
  const view = await caseView(c, visits);
  const now = stateOf(view);
  const prev = (c.syncState as SyncState | null) ?? { stage: "received", financialStatus: "none", providerId: null, visits: {}, priceTotal: null, priceConfirmedTotal: null };
  let count = 0;
  const add = async (e: Parameters<typeof appendCaseEvent>[1]) => { if (await appendCaseEvent(c.id, e)) count++; };
  const cur = view.visits[view.visits.length - 1];

  if (now.providerId && now.providerId !== prev.providerId) {
    await add({ type: "provider.confirmed", data: { providerId: now.providerId, providerDisplayName: view.provider?.displayName ?? null }, actorKind: "provider", actorId: now.providerId });
  }
  for (const v of view.visits) {
    const before = prev.visits[v.visitId];
    if (before === v.status) continue;
    if (v.status === "scheduled" && !before) await add({ type: "visit.scheduled", data: { visitId: v.visitId } });
    if (v.status === "in_progress" && before !== "in_progress") await add({ type: "visit.started", data: { visitId: v.visitId } });
    if (v.status === "reported") {
      await add({ type: "visit.report_submitted", data: { visitId: v.visitId, description: v.description ?? null, mediaCount: v.media.length }, actorKind: "provider" });
      if (v.media.length > 0) await add({ type: "evidence.added", data: { visitId: v.visitId, media: v.media } });
    }
    if (v.status === "approved") await add({ type: "visit.completed", data: { visitId: v.visitId } });
  }
  if (now.stage !== prev.stage) {
    const type = now.stage === "cancelled" ? "case.cancelled" : now.stage === "closed" ? "case.closed" : now.stage === "blocked" ? "case.blocked" : "case.stage_changed";
    await add({ type, stateKind: "stage", data: { from: prev.stage, to: now.stage, ...(c.blockedReason && now.stage === "blocked" ? { reason: masked(c.blockedReason) } : {}) } });
  }
  if (cur && now.priceTotal !== null && now.priceConfirmedTotal === null
      && (prev.priceTotal === null || money(prev.priceTotal) !== money(now.priceTotal) || prev.priceConfirmedTotal !== null)) {
    await add({
      type: "price.confirmation_needed", stateKind: "financial",
      data: { visitId: cur.visitId, total: now.priceTotal, reason: prev.priceTotal === null ? "new" : "changed" },
    });
  }
  if (cur && now.priceConfirmedTotal !== null && now.priceConfirmedTotal !== prev.priceConfirmedTotal) {
    await add({ type: "price.confirmed", stateKind: "financial", data: { visitId: cur.visitId, total: now.priceConfirmedTotal, by: view.priceToConfirm?.confirmedBy ?? null } });
  }
  if (cur && now.financialStatus !== prev.financialStatus) {
    await add({ type: "visit.financial_status_changed", stateKind: "financial", data: { visitId: cur.visitId, from: prev.financialStatus, to: now.financialStatus } });
  }
  await db.update(directCasesTable).set({ syncState: now, syncedAt: new Date() }).where(eq(directCasesTable.id, c.id));
  return count;
}

/** Cases not finished for Lucha: open, or closed with money still moving (invoiced on the 24th). */
export async function syncOpenCases(): Promise<number> {
  const cases = await db.select().from(directCasesTable).where(or(
    isNull(directCasesTable.syncState),
    sql`${directCasesTable.syncState}->>'stage' NOT IN ('closed','cancelled')`,
    sql`${directCasesTable.syncState}->>'financialStatus' IN ('price_to_confirm','approved','held','disputed')`,
    gt(directCasesTable.updatedAt, sql`now() - interval '2 days'`),
  ));
  let total = 0;
  for (const c of cases) {
    try { total += await syncCase(c); } catch (err) { logger.error({ err, caseId: c.id }, "case sync failed"); }
  }
  return total;
}
