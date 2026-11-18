/**
 * Failed emails are tried again (autonomy round, Michael 17 Nov 2026, audit A10; no money).
 *
 * sendEmail stores every Resend failure in the outbox (email_outbox, status failed). This job sends such a
 * row again with the SAME key (the outbox id, which was the Idempotency-Key of the first try), so an email
 * that went out but was reported failed (a timeout) is answered by Resend as the same message, never twice;
 * the outbox row is updated in place (attempt_count, status). Up to 5 tries, 10 min / 30 min / 2 h / 6 h
 * apart, and only inside 24 hours of the first try (Resend keeps an Idempotency-Key 24 hours; after that a
 * resend could arrive twice, so Hasi stops).
 *
 * Not retried here: emails with attachments (the outbox does not keep them; their senders retry themselves,
 * e.g. the hands-off invoices), rows from before attachment_count existed (-1: not known, so treated as having
 * attachments), time-limited links and codes (sendEmail retry: false, also -1: a password reset or sign-in
 * code hours later is stale), a row whose message went out on WhatsApp instead (status skipped,
 * lib/customerContact) and anything older than 24 hours. Once a day Hasi admins get one bell listing how
 * many emails stayed undelivered (Email outbox page).
 *
 * Callers that also retry by themselves (the reminders through lib/customerContact) use a fixed key per
 * message, so their retry and this one are the same message for Resend.
 */
import { pool } from "@workspace/db";
import { sendEmail } from "./email";
import { notifyAdmin } from "./notify";
import { logger } from "./logger";

const MIN = 60_000, HOUR = 60 * MIN;
export const MAX_EMAIL_ATTEMPTS = 5;
/** Wait after try n (1-based) before try n + 1. */
export const RETRY_AFTER_MS = [10 * MIN, 30 * MIN, 2 * HOUR, 6 * HOUR];
export const RETRY_WINDOW_MS = 24 * HOUR;

const ARUBA = "America/Aruba";
const dayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ARUBA }).format(d);

type Row = { id: string; to: string; subject: string; html_body: string; attempt_count: number; last_try: Date };

/** One pass: retries the failed emails that are due. Returns how many were sent now. */
export async function retryFailedEmails(now = new Date(), opts: { ids?: string[] } = {}): Promise<{ retried: number; sent: number }> {
  const rows = (await pool.query(
    `SELECT id, "to", subject, html_body, attempt_count, COALESCE(updated_at, created_at) AS last_try FROM email_outbox
      WHERE status = 'failed' AND attachment_count = 0 AND attempt_count < $1 AND created_at > $2
        AND position('@' in "to") > 0 ${opts.ids ? "AND id = ANY($3)" : ""}
      ORDER BY created_at LIMIT 200`,
    [MAX_EMAIL_ATTEMPTS, new Date(now.getTime() - RETRY_WINDOW_MS), ...(opts.ids ? [opts.ids] : [])],
  )).rows as Row[];
  let retried = 0, sent = 0;
  for (const r of rows) {
    const wait = RETRY_AFTER_MS[Math.min(Math.max(r.attempt_count, 1), RETRY_AFTER_MS.length) - 1];
    if (now.getTime() - new Date(r.last_try).getTime() < wait) continue;
    // Claim the row (several instances never retry the same row at once).
    const claimed = await pool.query(
      "UPDATE email_outbox SET updated_at = $3 WHERE id = $1 AND status = 'failed' AND attempt_count = $2 AND COALESCE(updated_at, created_at) <= $4 RETURNING id",
      [r.id, r.attempt_count, now, new Date(now.getTime() - wait)]);
    if (!claimed.rowCount) continue;
    retried++;
    try {
      const res = await sendEmail({ to: r.to, subject: r.subject, html: r.html_body, idempotencyKey: r.id });
      if (res.status !== "failed") sent++;
    } catch (err) {
      logger.warn({ err: String(err), outboxId: r.id }, "email retry failed");
    }
  }
  if (retried) logger.info({ retried, sent }, "failed emails retried");
  return { retried, sent };
}

/** Once a day (from 08:00 Aruba time): one admin bell when emails of the last two days stayed undelivered. */
export async function undeliveredEmailDigest(now = new Date()): Promise<number> {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: ARUBA, hour: "2-digit", hourCycle: "h23" }).format(now));
  if (hour < 8) return 0;
  const r = await pool.query(
    `SELECT count(*)::int AS n, count(*) FILTER (WHERE attachment_count <> 0)::int AS att FROM email_outbox
      WHERE status = 'failed' AND created_at > $1
        AND (attachment_count <> 0 OR attempt_count >= $2 OR created_at <= $3)`,
    [new Date(now.getTime() - 2 * RETRY_WINDOW_MS), MAX_EMAIL_ATTEMPTS, new Date(now.getTime() - RETRY_WINDOW_MS)]);
  const { n, att } = r.rows[0] as { n: number; att: number };
  if (!n) return 0;
  await notifyAdmin({
    eventKey: `email-outbox-undelivered:${dayOf(now)}`,
    title: "Emails not delivered",
    body: `${n} email${n === 1 ? "" : "s"} of the last two days could not be delivered after Hasi's retries${att ? ` (${att} not retried from the outbox: attachments, or a time-limited link or code)` : ""}. See the Email outbox.`,
    linkPath: "/admin/email-outbox",
  });
  return n;
}
