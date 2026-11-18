/**
 * Booking and completion on WhatsApp, through the existing endpoints:
 *   provider  POST /api/provider/jobs/:id/appointment/propose, POST /api/provider/jobs/:id/complete
 *   customer  POST /api/requests/status/:token/appointment/confirm | request-change
 *             POST /api/requests/confirm/:token  (confirmed + amount paid, or an issue)
 * Times are Aruba time (UTC−4, no daylight saving).
 */
import { masked, publicName } from "../../customerPrivacy";
import { db, pool, jobsTable, customerRequestsTable, serviceCategoriesTable, arubaAreasTable, providerProfilesTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { sendButtons, sendDocument, sendList, sendText, uploadMedia } from "../cloudApi";
import { generateJobSummaryPdf } from "../jobSummaryPdf";
import { logger } from "../../logger";
import { normalizeWaId } from "../config";
import { callApi } from "../internalApi";
import { ownedRequestIds, ownsRequest, saveState, type Contact } from "./contacts";
import { dbName, fmtDate, siteLang, t, type Lang } from "./messages";
import { providerSession } from "./provider";
import { money, parseAwg, publicUrl } from "./util";

const TZ = "America/Aruba";

export function arubaWhen(d: Date, lang: Lang): string {
  return fmtDate(lang, d, { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

/** yyyy-mm-dd in Aruba, `days` from now. */
function arubaDate(days: number): string {
  const d = new Date(Date.now() + days * 86400e3);
  return d.toLocaleDateString("en-CA", { timeZone: TZ });
}

function dayLabel(iso: string, lang: Lang): string {
  return fmtDate(lang, new Date(`${iso}T12:00:00-04:00`), { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
}

type JobView = {
  job: typeof jobsTable.$inferSelect; req: typeof customerRequestsTable.$inferSelect;
  category: string; area: string; provider: string;
};

async function loadJob(jobId: string, lang: Lang): Promise<JobView | null> {
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.id, jobId)).limit(1);
  if (!job) return null;
  const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1);
  if (!req) return null;
  const [cat] = await db.select().from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, req.categoryId)).limit(1);
  const [area] = await db.select().from(arubaAreasTable).where(eq(arubaAreasTable.id, req.areaId)).limit(1);
  const [p] = await db.select({ name: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1);
  return {
    job, req, provider: publicName(p?.name),
    category: dbName(lang, cat?.name, cat?.nameEs), area: dbName(lang, area?.name, area?.nameEs),
  };
}

const ownsAsProvider = (c: Contact, v: JobView) => !!c.providerId && v.job.providerId === c.providerId;
const ownsAsCustomer = (c: Contact, v: JobView) => ownsRequest(c.waId, v.req.id);

async function setFlow(c: Contact, flow?: string, step?: string, data?: Record<string, unknown>) {
  c.state = { langSet: c.state.langSet, ...(flow ? { flow, step, data } : { data: { flowEndedAt: Date.now() } }) };
  await saveState(c.waId, c.state);
}

// ── Cards sent by notifications ────────────────────────────────────────────────

export async function sendProviderJobCard(waId: string, lang: Lang, jobId: string, selected = false): Promise<void> {
  const v = await loadJob(jobId, lang);
  if (!v) return;
  const body = selected
    ? t(lang, "job.selected_provider", { ref: v.req.requestNumber, category: v.category, area: v.area })
    : t(lang, "job.card_provider", {
        ref: v.req.requestNumber, category: v.category, area: v.area, status: v.job.status.replace(/_/g, " "),
        appt: v.job.proposedAppointmentAt ? t(lang, "job.appt_line", { when: arubaWhen(v.job.proposedAppointmentAt, lang) }) : "",
      });
  await sendButtons(waId, body, [
    { id: `pj:propose:${jobId}`, title: t(lang, "job.btn_propose") },
    { id: `pj:done:${jobId}`, title: t(lang, "job.btn_done") },
  ]);
}

export async function sendAppointmentCard(waId: string, lang: Lang, jobId: string): Promise<void> {
  const v = await loadJob(jobId, lang);
  if (!v?.job.proposedAppointmentAt) return;
  await sendButtons(waId, t(lang, "appt.proposed", { ref: v.req.requestNumber, provider: v.provider, when: arubaWhen(v.job.proposedAppointmentAt, lang) }), [
    { id: `ap:ok:${jobId}`, title: t(lang, "appt.btn_ok") },
    { id: `ap:chg:${jobId}`, title: t(lang, "appt.btn_change") },
  ]);
}

export async function sendCompletionCard(waId: string, lang: Lang, jobId: string): Promise<void> {
  const v = await loadJob(jobId, lang);
  if (!v) return;
  const price = money(Number(v.job.finalPrice ?? 0));
  await sendButtons(waId, t(lang, "done.ask", { ref: v.req.requestNumber, provider: v.provider, price }), [
    { id: `cd:ok:${jobId}`, title: t(lang, "done.btn_ok", { price }) },
    { id: `cd:amt:${jobId}`, title: t(lang, "done.btn_amount") },
    { id: `cd:issue:${jobId}`, title: t(lang, "done.btn_issue") },
  ]);
}

const YES_FIRST = new Set(["si", "yes", "ok", "okay", "oke", "tabon", "bon", "correcto", "correct", "dale", "claro", "perfecto", "perfect", "confirmo", "confirm"]);
const NOT_A_YES = /\b(no|pero|but|problema|problem|mal|falta|ainda|todavia|otro|otra|another|cambia|cambiar|change|despues|later|mas laat|not|pregunta|question|momento|rato|wait|warda|espera)\b/;
/** "Bon dia", "buenas", "good morning": a greeting, not a yes. */
export const GREETING_START = /^(bon (dia|tardi|nochi|bini)|buen(o|a)s?( (dias|tardes|noches))?|good (morning|afternoon|evening)|hello|hola|hi)\b/;
/** "Si" also means "if" in Papiamento and Spanish: "si e no por bin…", "si el viene…". */
// ("si mi a paga…" is "yes, I paid": "mi a" is the past tense.)
const SI_AS_IF = /^si (e|bo|nan|el|ella|ellos|usted|tu|no)\b|^si mi (?!a\b)/;

/** A yes at the very start of a short message that asks nothing. */
export function startsWithYes(text: string): boolean {
  if (/\?/.test(text)) return false;
  const s = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const words = s.split(" ").filter(Boolean);
  if (!s || words.length > 16 || GREETING_START.test(s) || SI_AS_IF.test(s) || NOT_A_YES.test(s)) return false;
  return YES_FIRST.has(words[0]) || s.startsWith("ta bon") || s.startsWith("esta bien") || s.startsWith("all good");
}

/** Amounts named in a text ("175", "AWG 150.00", "150,-"), as whole florins. */
function amountsIn(text: string): number[] {
  return [...text.matchAll(/\d+(?:[.,]\d{1,2})?/g)].map((m) => Math.round(Number(m[0].replace(",", "."))));
}

/** The last message the bot sent this person (what a typed answer is most likely answering). */
async function lastSent(waId: string): Promise<string> {
  const r = await pool.query("SELECT body FROM wa_messages WHERE wa_id = $1 AND direction = 'out' ORDER BY id DESC LIMIT 1", [waId]);
  return String(r.rows[0]?.body ?? "");
}

/**
 * The customer typed instead of tapping while a card waits for them: "si ta bon mi ta na cas" to a
 * proposed visit, "si mi a paga e 175 florin" to "is this what you paid?". A clear yes is taken as
 * the tap on the card's first button, but only when
 *  - it is a yes at the start of the message, with no greeting, question or "but" in it;
 *  - exactly one card waits, and that card is the last thing the bot sent them (a "si" answering
 *    the provider's chat question is the provider's answer, not the card's);
 *  - for money: no amount named, or exactly the amount on the card. Another amount, or a long
 *    story, gets the card again with "tap a button".
 * Anything else is left alone (it goes to the chat as before).
 */
export async function answerOpenCard(c: Contact, text: string): Promise<boolean> {
  if (!startsWithYes(text)) return false;
  const owned = await ownedRequestIds(c.waId);
  if (owned.length === 0) return false;
  const r = await pool.query(
    `SELECT j.id, j.status, j.final_price, j.proposed_appointment_at, j.appointment_confirmed_at, j.appointment_change_requested_at, r.request_number
       FROM jobs j JOIN customer_requests r ON r.id = j.request_id WHERE j.request_id = ANY($1) AND j.status <> 'cancelled'`, [owned]);
  type Row = { id: string; status: string; final_price: number | null; proposed_appointment_at: Date | null; appointment_confirmed_at: Date | null; appointment_change_requested_at: Date | null; request_number: string };
  const rows = r.rows as Row[];
  const paid = rows.filter((j) => j.status === "completion_pending");
  const visits = rows.filter((j) => j.status !== "completion_pending" && j.proposed_appointment_at && !j.appointment_confirmed_at && !j.appointment_change_requested_at);
  if (paid.length + visits.length !== 1) return false;
  const job = paid[0] ?? visits[0];
  // The card must be the last thing they got: its reference and its first button are in it.
  const last = await lastSent(c.waId);
  const okTitle = paid.length ? t(c.language, "done.btn_amount") : t(c.language, "appt.btn_ok");
  if (!last.includes(job.request_number) || !last.includes(`[${okTitle}]`)) return false;
  if (paid.length === 1) {
    const amount = Math.round(Number(job.final_price ?? 0));
    const named = amountsIn(text);
    const words = text.trim().split(/\s+/).length;
    if ((named.length === 0 && words <= 5) || (named.length > 0 && named.every((n) => n === amount))) return handleJobs(c, "", `cd:ok:${job.id}`);
    await sendText(c.waId, t(c.language, "card.tap_hint"));
    await sendCompletionCard(c.waId, c.language, job.id);
    return true;
  }
  return handleJobs(c, "", `ap:ok:${job.id}`);
}

// ── Taps and steps ─────────────────────────────────────────────────────────────

async function askDay(c: Contact) {
  await sendButtons(c.waId, t(c.language, "job.ask_day"), [
    { id: `pt:day:${arubaDate(0)}`, title: t(c.language, "job.btn_today") },
    { id: `pt:day:${arubaDate(1)}`, title: t(c.language, "job.btn_tomorrow") },
    { id: "pt:other", title: t(c.language, "job.btn_other_day") },
  ]);
}

async function askTime(c: Contact, day: string) {
  const rows = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map((h) => ({
    id: `pt:time:${String(h).padStart(2, "0")}:00`,
    title: fmtDate(c.language, new Date(`${day}T${String(h).padStart(2, "0")}:00:00-04:00`), { timeZone: TZ, hour: "numeric", minute: "2-digit" }),
  }));
  await sendList(c.waId, t(c.language, "job.ask_time", { day: dayLabel(day, c.language) }), t(c.language, "intake.list_button"), [{ rows }], { header: "Hasi Aruba" });
}

export async function handleJobs(c: Contact, text: string, rid: string): Promise<boolean> {
  const lang = c.language;
  const flow = c.state.flow;
  const d: Record<string, unknown> = { ...(c.state.data ?? {}) };
  const portal = `${await publicUrl()}/provider/jobs`;

  // Provider: open a job card, propose a time, mark done.
  let m = /^pj:(view|propose|done):([A-Za-z0-9_-]+)$/.exec(rid);
  if (m) {
    const v = await loadJob(m[2], lang);
    if (!v || !ownsAsProvider(c, v)) { await sendText(c.waId, t(lang, "job.not_yours")); return true; }
    if (m[1] === "view") { await sendProviderJobCard(c.waId, lang, v.job.id); return true; }
    if (m[1] === "propose") { await setFlow(c, "propose", "day", { jobId: v.job.id }); await askDay(c); return true; }
    await setFlow(c, "complete", "price", { jobId: v.job.id });
    await sendText(c.waId, t(lang, "job.ask_final_price", { ref: v.req.requestNumber }));
    return true;
  }

  if (flow === "propose") {
    const v = await loadJob(String(d["jobId"] ?? ""), lang);
    if (!v || !ownsAsProvider(c, v)) { await setFlow(c); return false; }
    if (rid === "pt:other") {
      const rows = [2, 3, 4, 5, 6, 7, 8].map((n) => ({ id: `pt:day:${arubaDate(n)}`, title: dayLabel(arubaDate(n), lang) }));
      await sendList(c.waId, t(lang, "job.ask_day"), t(lang, "intake.list_button"), [{ rows }], { header: "Hasi Aruba" });
      return true;
    }
    if (rid.startsWith("pt:day:")) { d["day"] = rid.slice(7); await setFlow(c, "propose", "time", d); await askTime(c, String(d["day"])); return true; }
    const typed = /^(\d{1,2})[:.h]?(\d{2})?\s*(am|pm)?$/i.exec(text.trim());
    let hhmm = rid.startsWith("pt:time:") ? rid.slice(8) : "";
    if (!hhmm && typed && d["day"]) {
      let hh = Number(typed[1]); const mm = typed[2] ?? "00"; const ap = typed[3]?.toLowerCase();
      if (ap === "pm" && hh < 12) hh += 12;
      if (ap === "am" && hh === 12) hh = 0;
      if (hh <= 23 && Number(mm) <= 59) hhmm = `${String(hh).padStart(2, "0")}:${mm}`;
    }
    if (!hhmm || !d["day"]) { if (d["day"]) await askTime(c, String(d["day"])); else await askDay(c); return true; }
    const startsAt = new Date(`${d["day"]}T${hhmm}:00-04:00`);
    const session = await providerSession(c.providerId!);
    const res = session
      ? await callApi<{ error?: string }>("POST", `/provider/jobs/${encodeURIComponent(v.job.id)}/appointment/propose`, { bearer: session.bearer, body: { startsAt: startsAt.toISOString() } })
      : { ok: false, status: 0, data: { error: "no provider account" } };
    await setFlow(c);
    await sendText(c.waId, res.ok
      ? t(lang, "job.proposed", { when: arubaWhen(startsAt, lang), ref: v.req.requestNumber })
      : t(lang, "job.failed", { reason: res.data.error ?? `HTTP ${res.status}`, link: portal }));
    return true;
  }

  if (flow === "complete") {
    const v = await loadJob(String(d["jobId"] ?? ""), lang);
    if (!v || !ownsAsProvider(c, v)) { await setFlow(c); return false; }
    if (c.state.step === "price") {
      const n = rid ? null : parseAwg(text);
      if (n === null || n <= 0) { await sendText(c.waId, t(lang, "prov.bad_amount")); return true; }
      d["price"] = n;
      await setFlow(c, "complete", "note", d);
      await sendButtons(c.waId, t(lang, "job.ask_completion_note"), [{ id: "jn:skip", title: t(lang, "prov.btn_skip") }]);
      return true;
    }
    if (c.state.step === "note") {
      if (rid && rid !== "jn:skip") return false;
      const session = await providerSession(c.providerId!);
      const res = session
        ? await callApi<{ error?: string }>("POST", `/provider/jobs/${encodeURIComponent(v.job.id)}/complete`, {
            bearer: session.bearer, body: { finalPrice: Number(d["price"]), ...(rid ? {} : { completionNotes: text.slice(0, 1000) }) },
          })
        : { ok: false, status: 0, data: { error: "no provider account" } };
      await setFlow(c);
      // 409: the job was already marked done (still waiting for the customer), or is finished or cancelled.
      // Said in their language with existing copy, never the API's English error.
      const already = (res.data as { status?: string }).status;
      await sendText(c.waId, res.ok
        ? `${t(lang, "job.marked_done", { price: money(Number(d["price"])) })}\n\n${t(lang, "job.invoice_hint", { link: `${await publicUrl()}/provider/invoices` })}`
        : res.status === 409
          ? already === "completion_pending"
            ? t(lang, "job.marked_done", { price: money(Number(v.job.finalPrice ?? d["price"])) })
            : t(lang, "job.not_yours")
          : t(lang, "job.failed", { reason: res.data.error ?? `HTTP ${res.status}`, link: portal }));
      return true;
    }
  }

  // Customer: appointment and completion.
  m = /^(ap|cd):(ok|chg|amt|issue|card):([A-Za-z0-9_-]+)$/.exec(rid);
  if (m) {
    const v = await loadJob(m[3], lang);
    if (!v || !(await ownsAsCustomer(c, v))) { await sendText(c.waId, t(lang, "job.not_yours")); return true; }
    const status = `${await publicUrl()}/status/${v.req.statusToken}`;
    if (m[1] === "ap") {
      if (m[2] === "card") { await sendAppointmentCard(c.waId, lang, v.job.id); return true; }
      if (m[2] === "ok") {
        const res = await callApi<{ error?: string }>("POST", `/requests/status/${encodeURIComponent(v.req.statusToken)}/appointment/confirm`, { body: {} });
        await sendText(c.waId, res.ok
          ? t(lang, "appt.confirmed", { when: v.job.proposedAppointmentAt ? arubaWhen(v.job.proposedAppointmentAt, lang) : "" })
          : t(lang, "quotes.failed", { reason: res.data.error ?? `HTTP ${res.status}`, link: status }));
        return true;
      }
      await setFlow(c, "appt_change", "msg", { jobId: v.job.id });
      await sendText(c.waId, t(lang, "appt.ask_change"));
      return true;
    }
    if (m[2] === "card") { await sendCompletionCard(c.waId, lang, v.job.id); return true; }
    if (m[2] === "ok") return confirmDone(c, v, Number(v.job.finalPrice ?? 0));
    if (m[2] === "amt") { await setFlow(c, "done_amount", "amount", { jobId: v.job.id }); await sendText(c.waId, t(lang, "done.ask_amount")); return true; }
    await setFlow(c, "done_issue", "text", { jobId: v.job.id });
    await sendText(c.waId, t(lang, "done.ask_issue"));
    return true;
  }

  if (flow === "appt_change" || flow === "done_amount" || flow === "done_issue") {
    const v = await loadJob(String(d["jobId"] ?? ""), lang);
    if (!v || !(await ownsAsCustomer(c, v))) { await setFlow(c); return false; }
    const status = `${await publicUrl()}/status/${v.req.statusToken}`;
    if (rid) return false;
    if (flow === "appt_change") {
      if (text.length < 2) { await sendText(c.waId, t(lang, "appt.ask_change")); return true; }
      const res = await callApi<{ error?: string }>("POST", `/requests/status/${encodeURIComponent(v.req.statusToken)}/appointment/request-change`, { body: { message: text.slice(0, 500) } });
      await setFlow(c);
      await sendText(c.waId, res.ok ? t(lang, "appt.change_sent", { provider: v.provider }) : t(lang, "quotes.failed", { reason: res.data.error ?? `HTTP ${res.status}`, link: status }));
      return true;
    }
    if (flow === "done_amount") {
      const n = parseAwg(text);
      if (n === null) { await sendText(c.waId, t(lang, "prov.bad_amount")); return true; }
      return confirmDone(c, v, n);
    }
    if (text.length < 3) { await sendText(c.waId, t(lang, "done.ask_issue")); return true; }
    const res = await callApi<{ error?: string }>("POST", `/requests/confirm/${encodeURIComponent(v.req.confirmationToken ?? "")}`, { body: { outcome: "issue", issueDescription: text.slice(0, 2000) } });
    await setFlow(c);
    await sendText(c.waId, res.ok ? t(lang, "done.issue_sent") : t(lang, "quotes.failed", { reason: res.data.error ?? `HTTP ${res.status}`, link: status }));
    return true;
  }
  return false;
}

async function confirmDone(c: Contact, v: JobView, amount: number): Promise<boolean> {
  const lang = c.language;
  // An old "Confirm" button tapped again: no second confirmation or summary.
  if (v.job.status === "completed" || v.req.status === "completed") {
    await setFlow(c);
    await sendText(c.waId, t(lang, "done.already", { ref: v.req.requestNumber }));
    return true;
  }
  const status = `${await publicUrl()}/status/${v.req.statusToken}`;
  const res = await callApi<{ error?: string }>("POST", `/requests/confirm/${encodeURIComponent(v.req.confirmationToken ?? "")}`, { body: { outcome: "confirmed", finalAmountPaid: amount } });
  await setFlow(c);
  await sendText(c.waId, res.ok
    ? t(lang, "done.thanks", { ref: v.req.requestNumber, link: status })
    : t(lang, "quotes.failed", { reason: res.data.error ?? `HTTP ${res.status}`, link: status }));
  if (res.ok) await sendJobSummary(c, v, amount).catch((err) => logger.warn({ err: String(err) }, "WhatsApp: job summary not sent"));
  return true;
}

/** The customer's "Job summary" PDF (not an invoice) after they confirm the job. */
async function sendJobSummary(c: Contact, v: JobView, amount: number): Promise<void> {
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.id, v.job.id)).limit(1);
  const pdf = await generateJobSummaryPdf({
    requestNumber: v.req.requestNumber, jobNumber: v.job.jobNumber, title: v.req.title, category: v.category, area: v.area,
    // The PDF has English and Spanish labels only: Papiamento gets the English PDF.
    providerName: v.provider, amountPaidAwg: amount, lang: siteLang(c.language),
    completedOn: fmtDate(siteLang(c.language), job?.completedAt ?? new Date(), { timeZone: TZ, day: "numeric", month: "long", year: "numeric" }),
    warrantyInfo: masked(job?.warrantyInfo ?? null), completionNotes: masked(job?.completionNotes ?? null),
  });
  const filename = `Hasi-${v.req.requestNumber}-summary.pdf`;
  const mediaId = await uploadMedia(pdf, "application/pdf", filename);
  if (mediaId) await sendDocument(c.waId, { mediaId, filename, caption: `Hasi Aruba · ${v.req.requestNumber}` });
}
