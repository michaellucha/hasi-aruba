/**
 * Turns changes on a case's visits into contract events (events.md), whatever path made the change:
 * provider portal, WhatsApp, admin pages or background jobs. Each open case keeps the state Lucha was
 * last told (`direct_cases.sync_state`); a short job compares it with the current state and records
 * the differences as events. Polling instead of hooks keeps every existing route untouched.
 */
import { and, asc, eq, isNull, or, sql, gt } from "drizzle-orm";
import { db, directCaseCallsTable, directCasesTable, type DirectCase } from "@workspace/db";
import { appendCaseEvent, caseView, caseVisits, currentVisit, verifiedForCurrentReport } from "./orgCases";
import { raiseScopeChanges, requestVerification, requireStaffAction } from "./orgStaffActions";
import { masked } from "./customerPrivacy";
import { recordCaseMessageEvents } from "./orgCaseMessages";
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
  let visits = await caseVisits(c.id);
  // Hands-off (lib/orgHandsOffApproval): a reported visit the property manager already confirmed is
  // approved as soon as the rest is settled (a decided scope change, a trigger that was missed). Before the
  // state is read, so Lucha gets the approval in this same pass.
  const pre = currentVisit(visits);
  if (pre && pre.status === "provider_marked_complete" && verifiedForCurrentReport(pre)) {
    const { maybeHandsOffApprove } = await import("./orgHandsOffApproval");
    if ((await maybeHandsOffApprove(pre.id)).approved) visits = await caseVisits(c.id);
  }
  const view = await caseView(c, visits);
  const now = stateOf(view);
  const prev = (c.syncState as SyncState | null) ?? { stage: "received", financialStatus: "none", providerId: null, visits: {}, priceTotal: null, priceConfirmedTotal: null };
  let count = 0;
  const add = async (e: Parameters<typeof appendCaseEvent>[1]) => { if (await appendCaseEvent(c.id, e)) { count++; return true; } return false; };
  const cur = view.visits[view.visits.length - 1];
  const staffSteps: (() => Promise<void>)[] = [];

  if (now.providerId && now.providerId !== prev.providerId) {
    // events.md `via`: night_call when the provider took the current visit with keypad 1 on a night
    // dispatch call (slice E); other paths keep the event as before.
    const raw = currentVisit(visits);
    const [night] = raw ? await db.select({ id: directCaseCallsTable.id }).from(directCaseCallsTable).where(and(
      eq(directCaseCallsTable.caseId, c.id), eq(directCaseCallsTable.assignmentId, raw.id), eq(directCaseCallsTable.providerId, now.providerId),
      eq(directCaseCallsTable.direction, "night_dispatch"), eq(directCaseCallsTable.accepted, true))).limit(1) : [];
    await add({ type: "provider.confirmed", data: { providerId: now.providerId, providerDisplayName: view.provider?.displayName ?? null, ...(night ? { via: "night_call" } : {}) }, actorKind: "provider", actorId: now.providerId });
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
  // A closed or cancelled case has no next step: the coordinator's "Next" (and its commitments) end here,
  // so Lucha Portal does not keep showing "Check in with the provider by 22:30" on a finished job.
  if ((now.stage === "closed" || now.stage === "cancelled") && (c.nextAction || c.commitments)) {
    await db.update(directCasesTable).set({ nextAction: null, commitments: null }).where(eq(directCasesTable.id, c.id));
    if (c.nextAction) await add({ type: "case.next_action_changed", stateKind: "next_action", data: { nextAction: null } });
  }
  if (cur && now.priceTotal !== null && now.priceConfirmedTotal === null
      && (prev.priceTotal === null || money(prev.priceTotal) !== money(now.priceTotal) || prev.priceConfirmedTotal !== null)) {
    const reason = prev.priceTotal === null ? "new" : "changed";
    if (await add({ type: "price.confirmation_needed", stateKind: "financial", data: { visitId: cur.visitId, total: now.priceTotal, reason } })) {
      // A Lucha manager must confirm it: a staff action (a changed total replaces the open one), after the state events.
      const visitId = cur.visitId, total = money(now.priceTotal);
      staffSteps.push(() => requireStaffAction(c, {
        kind: "price_confirmation", subjectKey: `price:${visitId}`, visitId, replaceOpen: true,
        data: { text: `The provider's price is AWG ${total.toFixed(2)} (work and materials)${reason === "changed" ? "; it changed since it was last shown" : ""}. Confirm it.`, total, currency: "AWG" },
      }).then(() => undefined));
    }
  }
  if (cur && now.priceConfirmedTotal !== null && now.priceConfirmedTotal !== prev.priceConfirmedTotal) {
    await add({ type: "price.confirmed", stateKind: "financial", data: { visitId: cur.visitId, total: now.priceConfirmedTotal, by: view.priceToConfirm?.confirmedBy ?? null } });
  }
  if (cur && now.financialStatus !== prev.financialStatus) {
    await add({ type: "visit.financial_status_changed", stateKind: "financial", data: { visitId: cur.visitId, from: prev.financialStatus, to: now.financialStatus } });
  }
  // Decisions Lucha must take that Hasi only sees here: verification after Hasi's approval (hands-off
  // organizations: as soon as the provider reports the work), and extra work a provider asked for (a
  // labour price change request). Each is a staff action, once.
  for (const step of staffSteps) await step();
  const raw = currentVisit(visits);
  if (raw && now.stage === "verifying" && (await requestVerification(c, raw))) count++;
  if (raw && now.stage === "work_reported" && raw.status === "provider_marked_complete" && !verifiedForCurrentReport(raw)) {
    const { handsOffOn } = await import("./orgHandsOff");
    if ((await handsOffOn(c.orgId)) && (await requestVerification(c, raw, new Date(), { atReport: true }))) count++;
  }
  count += await raiseScopeChanges(c, visits);
  await db.update(directCasesTable).set({ syncState: now, syncedAt: new Date() }).where(eq(directCasesTable.id, c.id));
  // Provider conversation: message.created for new chat messages (any writer) and delivery changes of
  // Lucha's messages. Run-once keys, so after the state above is saved; a failure here repeats nothing.
  try { count += await recordCaseMessageEvents(c); } catch (err) { logger.warn({ err, caseId: c.id }, "case message events failed"); }
  return count;
}

/** Cases one pass looks at, at most: the ones checked longest ago (or never) come first. */
export const SYNC_BATCH = 500;

/**
 * Cases not finished for Lucha: open, or closed with money still moving (invoiced on the 24th). One pass
 * takes at most SYNC_BATCH, least recently synced first, so with more cases than that each one is still
 * reached within a few passes.
 */
export async function syncOpenCases(limit = SYNC_BATCH): Promise<number> {
  const cases = await db.select().from(directCasesTable).where(or(
    isNull(directCasesTable.syncState),
    sql`${directCasesTable.syncState}->>'stage' NOT IN ('closed','cancelled')`,
    sql`${directCasesTable.syncState}->>'financialStatus' IN ('price_to_confirm','approved','held','disputed')`,
    gt(directCasesTable.updatedAt, sql`now() - interval '2 days'`),
  )).orderBy(sql`${directCasesTable.syncedAt} ASC NULLS FIRST`, asc(directCasesTable.id)).limit(limit);
  let total = 0;
  for (const c of cases) {
    try { total += await syncCase(c); } catch (err) { logger.error({ err, caseId: c.id }, "case sync failed"); }
  }
  return total;
}
