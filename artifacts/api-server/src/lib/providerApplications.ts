/**
 * Provider applications without dead ends (autonomy round, Michael 17 Nov 2026, audit A7; no money).
 *
 * Approving a provider stays with a Hasi admin (trust). What changes:
 *  - A new application (or a resubmitted one) rings the admin bell, not only the email.
 *  - Applications waiting more than 48 hours are summed up in one admin bell a day (from 08:00 Aruba time).
 *  - The provider sees where the application stands on the dashboard (under review, or the changes Hasi
 *    asked for) and, after "changes requested", can send it again (pending_changes → application_submitted).
 */
import { pool } from "@workspace/db";
import { notifyAdmin } from "./notify";

const ARUBA = "America/Aruba";
const dayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ARUBA }).format(d);
const hourOf = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: ARUBA, hour: "2-digit", hourCycle: "h23" }).format(d));

export const DIGEST_AFTER_MS = 48 * 3_600_000;
export const DIGEST_FROM_HOUR = 8;

/** The admin bell for a new or resubmitted application (once per submission). */
export function notifyApplication(p: { id: string; name: string }, kind: "new" | "resubmitted", at = new Date()): Promise<void> {
  return notifyAdmin({
    eventKey: `provider-application:${kind}:${p.id}:${at.getTime()}`,
    title: kind === "new" ? "New provider application" : "Provider sent the application again",
    body: kind === "new"
      ? `${p.name} applied to Hasi. Review the application (approve, or ask for changes).`
      : `${p.name} made the changes you asked for and sent the application again. Review it.`,
    linkPath: "/admin/providers",
  });
}

/**
 * When the application was (last) sent: the newest provider_apply or provider_resubmit audit row, else the
 * profile's creation time.
 */
const SUBMITTED_AT = `COALESCE((SELECT max(l.created_at) FROM audit_logs l
  WHERE l.entity_id = p.id AND l.action IN ('provider_apply', 'provider_resubmit')), p.created_at)`;

/** One admin bell a day listing the applications waiting more than 48 hours. Returns how many wait. */
export async function applicationDigest(now = new Date()): Promise<number> {
  if (hourOf(now) < DIGEST_FROM_HOUR) return 0;
  const r = await pool.query(
    `SELECT p.id, p.display_name, ${SUBMITTED_AT} AS submitted_at FROM provider_profiles p
      WHERE p.status = 'application_submitted' AND ${SUBMITTED_AT} < $1
      ORDER BY submitted_at ASC LIMIT 50`, [new Date(now.getTime() - DIGEST_AFTER_MS)]);
  const rows = r.rows as { id: string; display_name: string; submitted_at: Date }[];
  if (rows.length === 0) return 0;
  const days = (d: Date) => Math.floor((now.getTime() - new Date(d).getTime()) / 86_400_000);
  const list = rows.slice(0, 10).map((x) => `${x.display_name} (${days(x.submitted_at)} days)`).join("; ");
  await notifyAdmin({
    eventKey: `provider-applications-waiting:${dayOf(now)}`,
    title: `${rows.length} provider application${rows.length === 1 ? "" : "s"} waiting`,
    body: `Waiting more than 48 hours for a review: ${list}${rows.length > 10 ? `; and ${rows.length - 10} more` : ""}. These providers cannot get work until they are approved.`,
    linkPath: "/admin/providers",
  });
  return rows.length;
}

/** What the provider's dashboard shows about the application. */
export async function applicationView(providerId: string): Promise<{ status: string; submittedAt: string | null; note: string | null; changesAskedAt: string | null }> {
  const r = await pool.query(`SELECT p.status, ${SUBMITTED_AT} AS submitted_at FROM provider_profiles p WHERE p.id = $1`, [providerId]);
  const row = r.rows[0] as { status: string; submitted_at: Date | null } | undefined;
  if (!row) return { status: "unknown", submittedAt: null, note: null, changesAskedAt: null };
  let note: string | null = null, changesAskedAt: string | null = null;
  if (row.status === "pending_changes") {
    // The admin's note when asking for changes (PATCH /admin/providers/:id/status writes "Status → pending_changes. <notes>").
    const a = await pool.query(
      `SELECT description, created_at FROM audit_logs WHERE entity_id = $1 AND action = 'update_provider_status' AND description LIKE 'Status → pending_changes%'
        ORDER BY created_at DESC LIMIT 1`, [providerId]);
    const last = a.rows[0] as { description: string; created_at: Date } | undefined;
    if (last) {
      note = last.description.replace(/^Status → pending_changes\.\s*/, "").trim().slice(0, 1000) || null;
      changesAskedAt = new Date(last.created_at).toISOString();
    }
  }
  return { status: row.status, submittedAt: row.submitted_at ? new Date(row.submitted_at).toISOString() : null, note, changesAskedAt };
}
