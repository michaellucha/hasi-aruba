/**
 * Autonomy round (Michael, 17 Nov 2026), audit A10, no money: failed emails are tried again from the outbox
 * with the same key (never twice for Resend), emails with attachments are not, and a reminder whose email
 * failed is no longer counted as sent (WhatsApp fallback only on a number that owns the request).
 * Resend is faked; nothing leaves the machine.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "fs";
import { eq } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import { emailOutboxTable, notificationsTable } from "@workspace/db/schema";
import { sendEmail, sendEmailWithAttachments } from "../lib/email.js";
import { retryFailedEmails, undeliveredEmailDigest } from "../lib/emailRetry.js";
import { emailOrWhatsapp } from "../lib/customerContact.js";

// The WhatsApp copy of a customer link (no WhatsApp in tests): answered by this switch.
const wa = vi.hoisted(() => ({ ok: false, calls: 0 }));
vi.mock("../lib/whatsapp/customerNotify.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sendCustomerLink: async () => { wa.calls++; return wa.ok; },
}));

const tag = Math.random().toString(36).slice(2, 10);
const MIN = 60_000;
const key = (n: string) => `er-${tag}-${n}`;
let failing = true;
const calls: { idem: string | null }[] = [];
const fakeFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
  calls.push({ idem: (init?.headers as Record<string, string>)?.["Idempotency-Key"] ?? null });
  return failing
    ? new Response(JSON.stringify({ message: "Service unavailable" }), { status: 503 })
    : new Response(JSON.stringify({ id: `re_msg_${calls.length}` }), { status: 200 });
});
const row = async (id: string) => (await db.select().from(emailOutboxTable).where(eq(emailOutboxTable.id, id)))[0];
const prevKey = process.env.RESEND_API_KEY;

describe("email retry from the outbox", () => {
  beforeAll(() => {
    process.env.RESEND_API_KEY = "re_fake_for_tests";
    vi.stubGlobal("fetch", fakeFetch);
  });
  beforeEach(() => { failing = true; calls.length = 0; wa.ok = false; wa.calls = 0; });
  afterAll(async () => {
    vi.unstubAllGlobals();
    if (prevKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = prevKey;
    await pool.query("DELETE FROM email_outbox WHERE id LIKE $1 OR \"to\" LIKE $2", [`er-${tag}-%`, `er-${tag}%`]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE event_key LIKE 'email-outbox-undelivered:%' AND body LIKE '%email%' AND created_at > now() - interval '1 hour'").catch(() => {});
  });

  it("a failed email is sent again on schedule with the same key; then it counts as sent", async () => {
    const id = key("a");
    expect((await sendEmail({ to: `er-${tag}@test.invalid`, subject: "Hello", html: "<p>Hi</p>", idempotencyKey: id })).status).toBe("failed");
    expect(await row(id)).toMatchObject({ status: "failed", attemptCount: 1 });
    calls.length = 0;
    // Not due yet (10 minutes after the first try).
    expect((await retryFailedEmails(new Date(), { ids: [id] })).retried).toBe(0);
    expect(calls).toHaveLength(0);
    failing = false;
    const r = await retryFailedEmails(new Date(Date.now() + 11 * MIN), { ids: [id] });
    expect(r).toEqual({ retried: 1, sent: 1 });
    expect(calls).toEqual([{ idem: id }]);
    expect(await row(id)).toMatchObject({ status: "sent", attemptCount: 2 });
    // Sent: never again.
    expect((await retryFailedEmails(new Date(Date.now() + 60 * MIN), { ids: [id] })).retried).toBe(0);
  });

  it("stops after five tries, after 24 hours, and never retries an email with attachments", async () => {
    const five = key("five"), old = key("old"), att = key("att");
    await sendEmail({ to: `er-${tag}@test.invalid`, subject: "Five", html: "<p>5</p>", idempotencyKey: five });
    await pool.query("UPDATE email_outbox SET attempt_count = 5, updated_at = now() - interval '1 day' WHERE id = $1", [five]);
    await sendEmail({ to: `er-${tag}@test.invalid`, subject: "Old", html: "<p>old</p>", idempotencyKey: old });
    // 25 hours before both the retry pass and the digest's noon below (the digest counted from noon, so a fixed
    // "now - 25 h" missed the row when the suite ran after 16:00 UTC).
    const noonBase = new Date(); noonBase.setUTCHours(16, 0, 0, 0);
    const oldAt = new Date(Math.min(Date.now(), noonBase.getTime()) - 25 * 60 * MIN);
    await pool.query("UPDATE email_outbox SET created_at = $2, updated_at = $2 WHERE id = $1", [old, oldAt]);
    await sendEmailWithAttachments({ to: `er-${tag}@test.invalid`, subject: "Invoice", html: "<p>pdf</p>", idempotencyKey: att, attachments: [{ filename: "a.pdf", content: "JVBERi0=" }] });
    expect((await row(att)).attachmentCount).toBe(1);
    calls.length = 0;
    expect((await retryFailedEmails(new Date(Date.now() + 7 * 60 * MIN), { ids: [five, old, att] })).retried).toBe(0);
    expect(calls).toHaveLength(0);
    // The daily bell lists what stayed undelivered (from 08:00 Aruba time).
    const noon = new Date(); noon.setUTCHours(16, 0, 0, 0);
    expect(await undeliveredEmailDigest(noon)).toBeGreaterThanOrEqual(3);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(noon);
    const [bell] = await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `email-outbox-undelivered:${day}`));
    expect(bell.linkPath).toBe("/admin/email-outbox");
  });

  it("a customer reminder whose email failed is not counted as sent; Resend is not called again before the schedule; given up after the last try", async () => {
    const req = { id: `er-req-${tag}`, email: `er-${tag}-cust@test.invalid` };
    const link = { key: "cust.link_confirm_reminder" as const, title: "Please confirm work completion", path: "/confirm/x" };
    const id = key("rem");
    expect(await emailOrWhatsapp(req, { subject: "Reminder", html: "<p>r</p>" }, link, { idempotencyKey: id })).toBe(false);
    expect(calls).toHaveLength(1);
    // The caller's next loop (5 minutes later): within the 10-minute wait, no second call to Resend.
    expect(await emailOrWhatsapp(req, { subject: "Reminder", html: "<p>r</p>" }, link, { idempotencyKey: id })).toBe(false);
    expect(calls).toHaveLength(1);
    // After the wait, Resend works again: the same key, and now it counts as sent.
    await pool.query("UPDATE email_outbox SET updated_at = now() - interval '11 minutes' WHERE id = $1", [id]);
    failing = false;
    expect(await emailOrWhatsapp(req, { subject: "Reminder", html: "<p>r</p>" }, link, { idempotencyKey: id })).toBe(true);
    expect(calls.map((c) => c.idem)).toEqual([id, id]);
    // Given up: the caller stops (true) without calling Resend again.
    const gone = key("gone");
    failing = true;
    await emailOrWhatsapp(req, { subject: "Gone", html: "<p>g</p>" }, link, { idempotencyKey: gone });
    await pool.query("UPDATE email_outbox SET attempt_count = 5 WHERE id = $1", [gone]);
    calls.length = 0;
    expect(await emailOrWhatsapp(req, { subject: "Gone", html: "<p>g</p>" }, link, { idempotencyKey: gone })).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it("nice-to-have 1: a failed row from before attachment_count existed (-1, not known) is treated as having attachments: never retried, listed in the daily bell", async () => {
    const id = key("legacy");
    await sendEmail({ to: `er-${tag}@test.invalid`, subject: "Legacy", html: "<p>l</p>", idempotencyKey: id });
    // What the migration gives a row that existed before the column (ADD COLUMN ... DEFAULT -1, then DEFAULT 0).
    await pool.query("UPDATE email_outbox SET attachment_count = -1, updated_at = now() - interval '2 hours' WHERE id = $1", [id]);
    calls.length = 0;
    expect((await retryFailedEmails(new Date(Date.now() + 7 * 60 * MIN), { ids: [id] })).retried).toBe(0);
    expect(calls).toHaveLength(0);
    const noon = new Date(); noon.setUTCHours(16, 0, 0, 0);
    await pool.query("DELETE FROM notifications WHERE event_key = $1", [`email-outbox-undelivered:${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(noon)}`]);
    expect(await undeliveredEmailDigest(noon)).toBeGreaterThanOrEqual(1);
    // New rows default to 0 (the column default after the migration).
    const d = await pool.query("SELECT column_default FROM information_schema.columns WHERE table_name = 'email_outbox' AND column_name = 'attachment_count'");
    expect(String(d.rows[0].column_default)).toBe("0");
  });

  it("nice-to-have 2: the email failed but the WhatsApp copy went out: the outbox row is closed (skipped) and never retried", async () => {
    const req = { id: `er-req2-${tag}`, email: `er-${tag}-cust2@test.invalid` };
    const link = { key: "cust.link_review" as const, title: "Leave your review", path: "/review/x" };
    const id = key("wa");
    wa.ok = true;
    expect(await emailOrWhatsapp(req, { subject: "Review", html: "<p>r</p>" }, link, { idempotencyKey: id })).toBe(true);
    expect(wa.calls).toBe(1);
    expect(await row(id)).toMatchObject({ status: "skipped", errorMessage: "Sent on WhatsApp instead" });
    calls.length = 0;
    failing = false;
    expect((await retryFailedEmails(new Date(Date.now() + 60 * MIN), { ids: [id] })).retried).toBe(0);
    expect(calls).toHaveLength(0);
    // WhatsApp not possible: the row stays failed for the outbox retry (unchanged).
    const id2 = key("wa2");
    wa.ok = false;
    failing = true;
    expect(await emailOrWhatsapp(req, { subject: "Review", html: "<p>r</p>" }, link, { idempotencyKey: id2 })).toBe(false);
    expect((await row(id2)).status).toBe("failed");
  });

  it("nice-to-have 3: password reset links and sign-in codes are not retried from the outbox", async () => {
    const id = key("code");
    await sendEmail({ to: `er-${tag}@test.invalid`, subject: "Your code", html: "<p>123456</p>", idempotencyKey: id, retry: false });
    expect(await row(id)).toMatchObject({ status: "failed", attachmentCount: -1 });
    calls.length = 0;
    failing = false;
    expect((await retryFailedEmails(new Date(Date.now() + 60 * MIN), { ids: [id] })).retried).toBe(0);
    expect(calls).toHaveLength(0);
    // The real senders pass retry: false.
    const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
    for (const f of ["../routes/auth.ts", "../routes/auth-org.ts", "../lib/lucha-proof-access.ts"]) expect([f, src(f).includes("retry: false")]).toEqual([f, true]);
  });
});
