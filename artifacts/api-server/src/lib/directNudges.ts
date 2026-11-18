/**
 * Reminders that keep Hasi Direct jobs moving: a provider who has not answered an assignment, has
 * not started a job that is due, has not finished one that is due today or overdue, or has not
 * fixed what was asked gets one reminder per day for that job, in the provider portal's bell and
 * (through notify()) in WhatsApp as the job card with the button for the next step.
 *
 * Rules that keep it calm and cheap:
 *  - only between 08:00 and 18:00 in Aruba;
 *  - one reminder per job, per kind, per day (the event key carries the date);
 *  - at most three days in a row per kind; after that the Hasi team is told once instead — except for a
 *    Lucha case visit of a hands-off organization (autonomy round, audit C3): then Lucha's staff are asked to
 *    call the provider (a `call_back` staff action through the staff-action / staff WhatsApp notifier, and
 *    `escalation.raised` provider_unresponsive), never Hasi admins;
 *  - not on a day the existing "due date approaching" reminder already went out for that job.
 */
import { pool } from "@workspace/db";
import { logger } from "./logger";
import { notify, notifyAdmin } from "./notify";

const ARUBA = "America/Aruba";
const dayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ARUBA }).format(d);
const hourOf = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: ARUBA, hour: "2-digit", hourCycle: "h23" }).format(d));

export const NUDGE_FROM_HOUR = 8;
export const NUDGE_UNTIL_HOUR = 18;
const FINISH_FROM_HOUR = 14;
const MAX_DAYS = 3;
const ANSWER_AFTER_MS = 3 * 60 * 60_000;
const FIX_AFTER_MS = 20 * 60 * 60_000;

type Kind = "answer" | "start" | "finish" | "overdue" | "fix";
const TITLE: Record<Kind, string> = {
  answer: "Direct job waiting for your answer",
  start: "Direct job due: time to start",
  finish: "Direct job due today",
  overdue: "Direct job is overdue",
  fix: "Changes still needed",
};
const BODY: Record<Kind, string> = {
  answer: "is waiting for your answer. Please accept or decline it.",
  start: "is due. Please start the job.",
  finish: "is due today. Please finish it and send the photos.",
  overdue: "is past its due date. Please finish it, or tell us what the problem is.",
  fix: "still needs the changes that were asked. Please fix it and send it again.",
};

type Row = {
  id: string; assignment_number: string; status: string; due: string | null; provider_id: string;
  invited_at: Date | null; changes_requested_at: Date | null; rejection_at: Date | null; due_reminder_at: Date | null;
  property_name: string | null; title: string | null;
};

/** Which reminder a job needs right now, if any. */
export function nudgeKind(r: Pick<Row, "status" | "due" | "invited_at" | "changes_requested_at" | "rejection_at">, now: Date): Kind | null {
  const today = dayOf(now);
  if (r.status === "invited") return r.invited_at && now.getTime() - new Date(r.invited_at).getTime() > ANSWER_AFTER_MS ? "answer" : null;
  if (r.status === "changes_requested" || r.status === "completion_rejected") {
    const at = r.status === "changes_requested" ? r.changes_requested_at : r.rejection_at;
    return at && now.getTime() - new Date(at).getTime() > FIX_AFTER_MS ? "fix" : null;
  }
  if (!r.due || (r.status !== "accepted" && r.status !== "in_progress")) return null;
  if (r.due < today) return "overdue";
  if (r.due > today) return null;
  if (r.status === "accepted") return "start";
  if (r.status === "in_progress") return hourOf(now) >= FINISH_FROM_HOUR ? "finish" : null;
  return null;
}

/**
 * A Lucha case visit of a hands-off organization: Lucha's staff are asked to call the provider (once per visit,
 * provider and kind). True when it was handed to Lucha (the caller then sends no admin bell).
 */
async function askLuchaToCall(r: Row, kind: Kind): Promise<boolean> {
  const caseRow = (await pool.query("SELECT case_id, client_org_id, status FROM direct_assignments WHERE id = $1", [r.id])).rows[0] as { case_id: string | null; client_org_id: string | null; status: string } | undefined;
  if (!caseRow?.case_id) return false;
  const { handsOffOn } = await import("./orgHandsOff");
  if (!(await handsOffOn(caseRow.client_org_id))) return false;
  const { db, directCasesTable } = await import("@workspace/db");
  const { eq } = await import("drizzle-orm");
  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, caseRow.case_id)).limit(1);
  if (!c || c.cancelledAt) return false;
  const { requireStaffAction } = await import("./orgStaffActions");
  const { appendCaseEvent } = await import("./orgCases");
  const subjectKey = `provider_unresponsive:${r.id}:${r.provider_id}:${kind}`;
  // Once per subject, whatever became of it (Hasi Check M2): after Lucha marked the call done while the visit's
  // status stayed the same ("he comes Thursday"), the reminder count still says 3, but Lucha is not asked again
  // (no new action, no new staff WhatsApp card every 5 minutes), as the admin bell was once only.
  const asked = await pool.query("SELECT 1 FROM direct_case_staff_actions WHERE subject_key = $1 LIMIT 1", [subjectKey]);
  if (asked.rowCount) return true;
  const { action, created } = await requireStaffAction(c, {
    kind: "call_back", subjectKey, visitId: r.id, refId: r.provider_id,
    data: {
      text: `Hasi reminded the provider ${MAX_DAYS} days in a row (${kind}) and nothing changed. Call them (Call provider on the case) and mark this done.`,
      reason: "provider_unresponsive", nudge: kind, days: MAX_DAYS, status: caseRow.status, providerId: r.provider_id,
    },
  });
  if (created) {
    await appendCaseEvent(c.id, {
      type: "escalation.raised",
      data: { reason: "provider_unresponsive", visitId: r.id, nudge: kind, staffActionId: action.id, ...(action.assignedLuchaUserId ? { forLuchaUserIds: [action.assignedLuchaUserId] } : {}) },
      uniqueKey: `escalation.raised:${subjectKey}`,
    });
  }
  return true;
}

/** Send today's reminders. Returns how many went out. */
export async function sendDirectNudges(now = new Date()): Promise<number> {
  const hour = hourOf(now);
  if (hour < NUDGE_FROM_HOUR || hour >= NUDGE_UNTIL_HOUR) return 0;
  const today = dayOf(now);
  const rows = await pool.query(
    `SELECT a.id, a.assignment_number, a.status, a.requested_completion_date AS due, i.provider_id,
            i.invited_at, a.changes_requested_at, a.rejection_at, a.due_date_reminder_sent_at AS due_reminder_at,
            a.property_name, a.title
       FROM direct_assignments a JOIN direct_assignment_invites i ON i.assignment_id = a.id
      WHERE (a.status = 'invited' AND i.status = 'invited')
         OR (a.status IN ('accepted', 'in_progress', 'changes_requested', 'completion_rejected')
             AND i.status = 'accepted' AND a.assigned_provider_id = i.provider_id)
      ORDER BY a.requested_completion_date ASC NULLS LAST, a.created_at ASC
      LIMIT 500`);
  // First decide which reminders are due, then send: a provider with two or more due today gets
  // the bell for each job but one combined WhatsApp message listing them.
  const due: Array<{ r: Row; kind: Kind; eventKey: string }> = [];
  for (const r of rows.rows as Row[]) {
    try {
      const kind = nudgeKind(r, now);
      if (!kind) continue;
      // The "due date approaching" reminder already went out today for this job: one message is enough.
      if (kind !== "answer" && kind !== "fix" && r.due_reminder_at && dayOf(new Date(r.due_reminder_at)) === today) continue;
      const prefix = `direct:nudge:${kind}:${r.id}:`;
      const eventKey = `${prefix}${r.provider_id}:${today}`;
      const before = await pool.query("SELECT event_key FROM notifications WHERE event_key LIKE $1", [`${prefix.replace(/[\\%_]/g, "\\$&")}%`]);
      if (before.rows.some((x: { event_key: string }) => x.event_key === eventKey)) continue; // today's is out
      if (before.rows.filter((x: { event_key: string }) => x.event_key.startsWith(`${prefix}${r.provider_id}:`)).length >= MAX_DAYS) {
        if (await askLuchaToCall(r, kind)) continue;
        await notifyAdmin({
          eventKey: `direct:nudge-stalled:${kind}:${r.id}:${r.provider_id}`,
          title: "Direct job: provider is not responding",
          body: `${r.assignment_number}: ${MAX_DAYS} reminders (${kind}) went out and nothing changed. Please call the provider.`,
          linkPath: `/admin/direct/assignments/${r.id}`,
        });
        continue;
      }
      due.push({ r, kind, eventKey });
    } catch (err) {
      logger.warn({ err: String(err), assignmentId: r.id }, "Direct reminder failed");
    }
  }

  const byProvider = new Map<string, typeof due>();
  for (const d of due) byProvider.set(d.r.provider_id, [...(byProvider.get(d.r.provider_id) ?? []), d]);

  let sent = 0;
  for (const [providerId, list] of byProvider) {
    const combined = list.length > 1;
    for (const { r, kind, eventKey } of list) {
      try {
        await notify({
          recipientType: "provider", recipientId: providerId, eventKey,
          title: TITLE[kind], body: `${r.assignment_number} ${BODY[kind]}`, linkPath: `/provider/direct/${r.id}`,
          whatsapp: !combined,
        });
        sent++;
      } catch (err) {
        logger.warn({ err: String(err), assignmentId: r.id }, "Direct reminder failed");
      }
    }
    if (combined) {
      try {
        const { sendDirectDigest } = await import("./whatsapp/providerNotify");
        await sendDirectDigest(providerId, list.map(({ r, kind }) => ({
          assignmentId: r.id, number: r.assignment_number, kind, propertyName: r.property_name, title: r.title,
        })));
      } catch (err) {
        logger.warn({ err: String(err), providerId }, "Direct reminder digest failed");
      }
    }
  }
  return sent;
}
