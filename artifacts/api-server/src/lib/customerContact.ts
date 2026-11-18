/**
 * Customer messages that carry a personal link (anti-bypass question, review, completion
 * reminder). Website customers get the email as before; WhatsApp customers have no email address
 * and get the same link on WhatsApp. Returns true when the message went out by either channel.
 *
 * Autonomy round (A10): an email Resend refused no longer counts as sent. Hasi then tries WhatsApp on a
 * number that owns the request (lib/whatsapp/customerNotify sendCustomerLink: a text inside the 24-hour
 * window, else the approved update template); when that is not possible either, it returns false so the
 * caller does not mark the message sent and tries again later. `idempotencyKey` (one per message) keeps
 * the caller's retry, the outbox retry (lib/emailRetry) and the first try one email for Resend.
 */
import { pool } from "@workspace/db";
import { sendEmail } from "./email";
import { logger } from "./logger";

type Req = { id: string; email: string | null };

export async function emailOrWhatsapp(
  request: Req,
  email: { subject: string; html: string },
  whatsapp: { key: "cust.link_antibypass" | "cust.link_review" | "cust.link_confirm_reminder"; title: string; path: string; vars?: Record<string, string> },
  opts: { idempotencyKey?: string } = {},
): Promise<boolean> {
  const { sendCustomerLink } = await import("./whatsapp/customerNotify");
  /** WhatsApp instead of the failed email; when it went out, the outbox no longer retries that email (Hasi Check nice-to-have 2). */
  const viaWhatsapp = async (failedOutboxId: string | null) => {
    const ok = await sendCustomerLink(request.id, whatsapp).catch(() => false);
    if (ok && failedOutboxId) await sentOnWhatsappInstead(failedOutboxId);
    return ok;
  };
  if (request.email && request.email.includes("@")) {
    // The same message failed before: Resend is tried at most MAX_EMAIL_ATTEMPTS times, on the outbox's
    // schedule (the caller's loop runs every 5 minutes and would otherwise call Resend each time).
    const prev = opts.idempotencyKey ? await previousTry(opts.idempotencyKey) : null;
    if (prev?.status === "failed") {
      const { MAX_EMAIL_ATTEMPTS, RETRY_AFTER_MS } = await import("./emailRetry");
      if (prev.attempts >= MAX_EMAIL_ATTEMPTS) {
        // Given up on email (the admins' daily "emails not delivered" bell lists it): WhatsApp if possible, and
        // the caller stops trying either way.
        await viaWhatsapp(opts.idempotencyKey ?? null);
        logger.warn({ key: opts.idempotencyKey }, "customer link: email given up after the last try");
        return true;
      }
      const wait = RETRY_AFTER_MS[Math.min(Math.max(prev.attempts, 1), RETRY_AFTER_MS.length) - 1];
      if (Date.now() - prev.lastTry.getTime() < wait) return viaWhatsapp(opts.idempotencyKey ?? null);
    }
    const r = await sendEmail({ to: request.email, ...email, ...(opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}) });
    if (r.status !== "failed") return true;
    return viaWhatsapp(r.outboxId);
  }
  return sendCustomerLink(request.id, whatsapp);
}

/** The failed email's message reached the customer on WhatsApp: the outbox row is closed (status skipped), never retried. */
async function sentOnWhatsappInstead(outboxId: string): Promise<void> {
  await pool.query(
    "UPDATE email_outbox SET status = 'skipped', error_message = 'Sent on WhatsApp instead', updated_at = now() WHERE id = $1 AND status = 'failed'",
    [outboxId]).catch((err) => logger.warn({ err: String(err), outboxId }, "outbox row not closed after the WhatsApp copy"));
}

async function previousTry(id: string): Promise<{ status: string; attempts: number; lastTry: Date } | null> {
  const r = await pool.query('SELECT status, attempt_count, COALESCE(updated_at, created_at) AS last_try FROM email_outbox WHERE id = $1', [id]);
  const row = r.rows[0] as { status: string; attempt_count: number; last_try: Date } | undefined;
  return row ? { status: row.status, attempts: row.attempt_count, lastTry: new Date(row.last_try) } : null;
}
