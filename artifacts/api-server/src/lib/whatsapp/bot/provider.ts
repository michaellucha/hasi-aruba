/**
 * Providers on WhatsApp: opt in to job alerts, see open jobs, and answer an invite with a
 * quote, an inspection request or a decline — through POST /api/provider/invites/:token/respond,
 * the same endpoint the provider portal uses (agreement check, validation, fee preview, admin
 * review and customer notifications all unchanged).
 */
import {
  db, pool, requestProviderInvitesTable, customerRequestsTable, serviceCategoriesTable, arubaAreasTable,
  requestMediaTable, providerProfilesTable, providerAccountsTable,
} from "@workspace/db";
import { and, count, desc, eq, gt } from "drizzle-orm";
import { logger } from "../../logger";
import { sendButtons, sendList, sendText } from "../cloudApi";
import { callApi, providerBearer } from "../internalApi";
import { saveState, type BotState, type Contact } from "./contacts";
import { dbName, siteLang, t, type Lang } from "./messages";
import { money, parseAwg, publicUrl } from "./util";
import { masked } from "../../customerPrivacy";
import { whenLabel } from "./localize";

type Ctx = { contact: Contact; lang: Lang; text: string; rid: string };

export type InviteView = {
  inviteId: string; token: string; status: string; expired: boolean;
  requestNumber: string; title: string; description: string; timingType: string; isUrgent: boolean;
  categoryName: string; areaName: string; photos: number; requestStatus: string;
};

/** Load an invite only when it belongs to this provider. */
export async function loadInvite(inviteId: string, providerId: string, lang: Lang): Promise<InviteView | null> {
  const [inv] = await db.select().from(requestProviderInvitesTable)
    .where(and(eq(requestProviderInvitesTable.id, inviteId), eq(requestProviderInvitesTable.providerId, providerId))).limit(1);
  if (!inv) return null;
  const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, inv.requestId)).limit(1);
  if (!req) return null;
  const [cat] = await db.select().from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, req.categoryId)).limit(1);
  const [area] = await db.select().from(arubaAreasTable).where(eq(arubaAreasTable.id, req.areaId)).limit(1);
  const [ph] = await db.select({ n: count() }).from(requestMediaTable).where(eq(requestMediaTable.requestId, req.id));
  return {
    inviteId: inv.id, token: inv.inviteToken, status: inv.status, expired: !!inv.expiresAt && inv.expiresAt < new Date(),
    requestNumber: req.requestNumber, title: masked(req.title), description: masked(req.description),
    timingType: req.timingType ?? "standard", isUrgent: !!req.isUrgent,
    categoryName: dbName(lang, cat?.name, cat?.nameEs), areaName: dbName(lang, area?.name, area?.nameEs),
    photos: Number(ph?.n ?? 0), requestStatus: req.status,
  };
}

export async function providerSession(providerId: string): Promise<{ bearer: string; name: string } | null> {
  const [p] = await db.select({ id: providerProfilesTable.id, accountId: providerProfilesTable.accountId, displayName: providerProfilesTable.displayName })
    .from(providerProfilesTable).where(eq(providerProfilesTable.id, providerId)).limit(1);
  if (!p?.accountId) return null;
  const [a] = await db.select({ id: providerAccountsTable.id, email: providerAccountsTable.email })
    .from(providerAccountsTable).where(eq(providerAccountsTable.id, p.accountId)).limit(1);
  if (!a) return null;
  return { bearer: providerBearer({ accountId: a.id, email: a.email, providerId: p.id }), name: p.displayName };
}

async function setFlow(c: Contact, flow: string | undefined, step?: string, data?: Record<string, unknown>) {
  // When a step ends, remember when: stray texts right after it are not sent to a job chat on their own.
  const state: BotState = { langSet: c.state.langSet, ...(flow ? { flow, step, data } : { data: { flowEndedAt: Date.now() } }) };
  c.state = state;
  await saveState(c.waId, state);
}

const OPEN_INVITE = (inv: InviteView) => inv.status === "pending" && !inv.expired && !["completed", "cancelled", "provider_selected"].includes(inv.requestStatus);

/** The alert a provider gets for a new job (also used when they pick it from "Open jobs"). */
export async function sendJobCard(waId: string, lang: Lang, inv: InviteView): Promise<void> {
  const link = `${await publicUrl()}/provider/invites/${inv.token}`;
  const body = t(lang, "prov.job_alert", {
    category: inv.categoryName, area: inv.areaName, urgent: inv.isUrgent ? t(lang, "prov.urgent") : "",
    title: inv.title, description: inv.description.slice(0, 400), photos: inv.photos, requestNumber: inv.requestNumber, link,
  });
  if (inv.timingType !== "standard") {
    await sendText(waId, `${body}\n\n${t(lang, "prov.on_call_link", { link })}`);
    return;
  }
  await sendButtons(waId, body, [
    { id: `pq:${inv.inviteId}`, title: t(lang, "prov.btn_quote") },
    { id: `pi:${inv.inviteId}`, title: t(lang, "prov.btn_inspect") },
    { id: `pd:${inv.inviteId}`, title: t(lang, "prov.btn_decline") },
  ]);
}

export async function sendProviderMenu(c: Contact): Promise<void> {
  await setFlow(c, "provider_menu");
  const [p] = await db.select({ name: providerProfilesTable.displayName }).from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, c.providerId!)).limit(1);
  const on = !!c.providerAlertsOptIn;
  await sendButtons(c.waId, t(c.language, "prov.menu", { name: p?.name ?? "", alerts: t(c.language, on ? "prov.alerts_on" : "prov.alerts_off") }), [
    { id: on ? "prov:alerts_off" : "prov:alerts_on", title: t(c.language, on ? "prov.btn_alerts_off" : "prov.btn_alerts_on") },
    { id: "prov:invites", title: t(c.language, "prov.btn_invites") },
    { id: "menu:help", title: t(c.language, "prov.btn_help") },
  ]);
}

async function setAlerts(c: Contact, on: boolean) {
  await pool.query("UPDATE wa_contacts SET provider_alerts_opt_in = $2, updated_at = now() WHERE wa_id = $1", [c.waId, on ? new Date() : null]);
  c.providerAlertsOptIn = on ? new Date() : null;
  await sendText(c.waId, t(c.language, on ? "prov.alerts_now_on" : "prov.alerts_now_off"));
}

const NIGHT_ON = ["night calls on", "night calls yes", "llamadas de noche si", "llamadas de noche sí", "yamada di anochi si"];
const NIGHT_OFF = ["night calls off", "night calls no", "llamadas de noche no", "yamada di anochi no"];

async function setNightCallsHere(c: Contact, on: boolean) {
  const { setNightCalls } = await import("../../nightCallsConsent");
  const r = await setNightCalls(c.providerId!, on, { actor: `whatsapp:${c.waId}`, actorRole: "provider", channel: "whatsapp" });
  if (!r) return;
  await sendText(c.waId, t(c.language, on ? "prov.night_on" : "prov.night_off"));
  if (on && !r.numberVerified) await sendText(c.waId, t(c.language, "prov.night_unverified", { link: `${await publicUrl()}/provider/profile` }));
}

async function sendOpenInvites(c: Contact) {
  const invites = await db.select({ id: requestProviderInvitesTable.id }).from(requestProviderInvitesTable)
    .where(and(eq(requestProviderInvitesTable.providerId, c.providerId!), eq(requestProviderInvitesTable.status, "pending"),
      gt(requestProviderInvitesTable.expiresAt, new Date())))
    .orderBy(desc(requestProviderInvitesTable.sentAt)).limit(15);
  const views = (await Promise.all(invites.map((i) => loadInvite(i.id, c.providerId!, c.language)))).filter((v): v is InviteView => !!v && OPEN_INVITE(v));
  // Jobs they were chosen for and that are still running.
  const jobs = await pool.query(
    `SELECT j.id, r.request_number, r.title FROM jobs j JOIN customer_requests r ON r.id = j.request_id
     WHERE j.provider_id = $1 AND j.status IN ('selected', 'inspection_scheduled', 'inspection_completed', 'work_in_progress')
     ORDER BY j.created_at DESC LIMIT 5`, [c.providerId]);
  const { directRows } = await import("./direct");
  const direct = await directRows(c.providerId!, 4);
  if (views.length === 0 && jobs.rows.length === 0 && direct.length === 0) return void sendText(c.waId, t(c.language, "prov.no_invites"));
  const sections = [];
  if (direct.length) sections.push({ title: t(c.language, "dj.section"), rows: direct });
  const jobRows = jobs.rows.slice(0, Math.min(5, 10 - direct.length));
  if (jobRows.length) sections.push({ title: t(c.language, "prov.section_jobs"), rows: jobRows.map((j: { id: string; request_number: string; title: string }) => ({ id: `pj:view:${j.id}`, title: j.request_number, description: masked(j.title) })) });
  const room = 10 - direct.length - jobRows.length;
  if (views.length && room > 0) sections.push({ title: t(c.language, "prov.section_quote"), rows: views.slice(0, room).map((v) => ({ id: `pv:${v.inviteId}`, title: `${v.requestNumber} ${v.categoryName}`, description: `${v.areaName} · ${v.title}` })) });
  // "…and send a price" only when the list has jobs that ask for a price.
  const quoting = views.length > 0 && room > 0;
  await sendList(c.waId, t(c.language, quoting ? "prov.invites_list" : "prov.open_list"), t(c.language, "intake.list_button"), sections, { header: "Hasi Aruba" });
}

async function respond(c: Contact, inv: InviteView, body: Record<string, unknown>): Promise<{ ok: boolean; reason?: string }> {
  const session = await providerSession(c.providerId!);
  if (!session) return { ok: false, reason: "no provider account" };
  const res = await callApi<{ error?: string }>("POST", `/provider/invites/${encodeURIComponent(inv.token)}/respond`, { body, bearer: session.bearer })
    .catch((err) => ({ ok: false, status: 0, data: { error: String(err) } }));
  if (!res.ok) {
    logger.warn({ status: res.status, error: res.data.error, inviteId: inv.inviteId }, "WhatsApp provider response failed");
    return { ok: false, reason: res.data.error ?? `HTTP ${res.status}` };
  }
  return { ok: true };
}

const WHEN: Record<string, "prov.when_today" | "prov.when_tomorrow" | "prov.when_week"> = {
  "when:today": "prov.when_today", "when:tomorrow": "prov.when_tomorrow", "when:week": "prov.when_week",
};

async function quoteSummary(c: Contact, inv: InviteView, d: Record<string, unknown>) {
  const labour = Number(d["labour"] ?? 0), materials = Number(d["materials"] ?? 0);
  await sendButtons(c.waId, t(c.language, "prov.quote_summary", {
    requestNumber: inv.requestNumber, labour: money(labour), materials: money(materials), total: money(labour + materials),
    when: whenLabel(c.language, String(d["when"] ?? "")), note: d["note"] ? `“${String(d["note"]).slice(0, 300)}”` : "",
  }), [
    { id: "pq:send", title: t(c.language, "prov.btn_send_quote") },
    { id: "pq:change", title: t(c.language, "prov.btn_change") },
    { id: "pq:cancel", title: t(c.language, "intake.btn_cancel") },
  ]);
}

/** Handle a provider's message. Returns false when it is not a provider action (caller falls back). */
export async function handleProvider(ctx: Ctx): Promise<boolean> {
  const { contact: c, rid, text } = ctx;
  const lang = c.language;
  if (!c.providerId) return false;
  const lower = text.toLowerCase();

  if (rid === "prov:alerts_on" || (!rid && ["alerts on", "alertas", "start alerts"].includes(lower))) { await setAlerts(c, true); return true; }
  if (rid === "prov:alerts_off" || (!rid && ["pause", "pausa", "stop alerts"].includes(lower))) { await setAlerts(c, false); return true; }
  if (rid === "prov:invites") { await sendOpenInvites(c); return true; }
  // Night dispatch calls (plan §11.0): the provider's own yes or no, kept on their profile.
  const night = rid === "prov:night_on" || (!rid && NIGHT_ON.includes(lower.replace(/[.!]+$/, "").trim())) ? true
    : rid === "prov:night_off" || (!rid && NIGHT_OFF.includes(lower.replace(/[.!]+$/, "").trim())) ? false : null;
  if (night !== null) { await setNightCallsHere(c, night); return true; }

  // A tap on a job card (alert or list): pv = view, pq = quote, pi = inspect, pd = decline.
  const m = /^(pv|pq|pi|pd):([A-Za-z0-9_-]{6,})$/.exec(rid);
  if (m && !["send", "change", "cancel"].includes(m[2])) {
    const inv = await loadInvite(m[2], c.providerId, lang);
    if (!inv || !OPEN_INVITE(inv)) { await sendText(c.waId, t(lang, "prov.invite_closed")); return true; }
    if (m[1] === "pv") { await sendJobCard(c.waId, lang, inv); return true; }
    if (inv.timingType !== "standard") { await sendJobCard(c.waId, lang, inv); return true; }
    if (m[1] === "pq") { await setFlow(c, "quote", "labour", { inviteId: inv.inviteId }); await sendText(c.waId, t(lang, "prov.ask_labour")); return true; }
    if (m[1] === "pi") {
      await setFlow(c, "inspect", "type", { inviteId: inv.inviteId });
      await sendButtons(c.waId, t(lang, "prov.ask_insp_type"), [
        { id: "it:free", title: t(lang, "prov.insp_free") }, { id: "it:paid", title: t(lang, "prov.insp_paid") }, { id: "it:deducted", title: t(lang, "prov.insp_deducted") },
      ]);
      return true;
    }
    await setFlow(c, "decline", "reason", { inviteId: inv.inviteId });
    await sendButtons(c.waId, t(lang, "prov.ask_decline"), [
      { id: "dr:busy", title: t(lang, "prov.decline_busy") }, { id: "dr:scope", title: t(lang, "prov.decline_scope") }, { id: "dr:area", title: t(lang, "prov.decline_area") },
    ]);
    return true;
  }

  const flow = c.state.flow;
  if (flow !== "quote" && flow !== "inspect" && flow !== "decline") return false;
  const d: Record<string, unknown> = { ...(c.state.data ?? {}) };
  const inv = await loadInvite(String(d["inviteId"] ?? ""), c.providerId, lang);
  if (!inv || !OPEN_INVITE(inv)) { await setFlow(c, undefined); await sendText(c.waId, t(lang, "prov.invite_closed")); return true; }
  const portal = `${await publicUrl()}/provider/invites/${inv.token}`;

  if (flow === "quote") {
    const step = c.state.step;
    if (rid === "pq:cancel") { await setFlow(c, undefined); await sendText(c.waId, t(lang, "intake.cancelled")); return true; }
    if (rid === "pq:change") { await setFlow(c, "quote", "labour", { inviteId: inv.inviteId }); await sendText(c.waId, t(lang, "prov.ask_labour")); return true; }
    if (step === "labour") {
      const n = rid ? null : parseAwg(text);
      if (n === null || n <= 0) { await sendText(c.waId, t(lang, "prov.bad_amount")); return true; }
      d["labour"] = n;
      await setFlow(c, "quote", "materials", d);
      await sendButtons(c.waId, t(lang, "prov.ask_materials"), [{ id: "pm:none", title: t(lang, "prov.btn_no_materials") }]);
      return true;
    }
    if (step === "materials") {
      const n = rid === "pm:none" ? 0 : rid ? null : parseAwg(text);
      if (n === null) { await sendText(c.waId, t(lang, "prov.bad_amount")); return true; }
      d["materials"] = n;
      await setFlow(c, "quote", "when", d);
      await sendButtons(c.waId, t(lang, "prov.ask_when"), Object.entries(WHEN).map(([id, key]) => ({ id, title: t(lang, key) })));
      return true;
    }
    if (step === "when") {
      const key = WHEN[rid];
      // "Today" and "Tomorrow" are saved with their date, in one form ("Tomorrow, Mon 16 Nov"), so the
      // customer reads the right day later and in their own language (localize.ts whenLabel).
      const dated = (label: string, offset: number) => `${label}, ${new Date(Date.now() + offset * 86400e3).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "America/Aruba" })}`;
      const when = rid === "when:today" ? dated("Today", 0) : rid === "when:tomorrow" ? dated("Tomorrow", 1) : key ? t("en", key)
        : (!rid && text.length >= 2 ? text.slice(0, 80) : "");
      if (!when) { await sendButtons(c.waId, t(lang, "prov.ask_when"), Object.entries(WHEN).map(([id, k]) => ({ id, title: t(lang, k) }))); return true; }
      d["when"] = when;
      await setFlow(c, "quote", "note", d);
      await sendButtons(c.waId, t(lang, "prov.ask_note"), [{ id: "pn:skip", title: t(lang, "prov.btn_skip") }]);
      return true;
    }
    if (step === "note") {
      if (rid !== "pn:skip") {
        if (rid || !text) { await sendButtons(c.waId, t(lang, "prov.ask_note"), [{ id: "pn:skip", title: t(lang, "prov.btn_skip") }]); return true; }
        d["note"] = text.slice(0, 1000);
      }
      await setFlow(c, "quote", "confirm", d);
      await quoteSummary(c, inv, d);
      return true;
    }
    if (step === "sending") return true;
    if (step === "confirm") {
      if (rid !== "pq:send") { await quoteSummary(c, inv, d); return true; }
      await setFlow(c, "quote", "sending", d);
      const labour = Number(d["labour"]), materials = Number(d["materials"] ?? 0);
      const lineItemsJson = [{ type: "labour", description: siteLang(lang) === "es" ? "Mano de obra" : "Labour", qty: 1, unitPrice: labour }];
      if (materials > 0) lineItemsJson.push({ type: "materials", description: siteLang(lang) === "es" ? "Materiales" : "Materials", qty: 1, unitPrice: materials });
      const r = await respond(c, inv, {
        responseType: "quote",
        quoteTitle: `${inv.categoryName} – ${inv.requestNumber}`,
        earliestAvailability: String(d["when"]),
        lineItemsJson,
        ...(d["note"] ? { providerNotes: String(d["note"]) } : {}),
      });
      if (!r.ok) {
        await setFlow(c, "quote", "confirm", d);
        await sendText(c.waId, t(lang, "prov.quote_failed", { reason: r.reason ?? "", link: portal }));
        return true;
      }
      await setFlow(c, undefined);
      await sendText(c.waId, t(lang, "prov.quote_sent", { requestNumber: inv.requestNumber }));
      return true;
    }
  }

  if (flow === "inspect") {
    const step = c.state.step;
    if (step === "type") {
      const typed = text.toLowerCase();
      const type = rid.startsWith("it:") ? rid.slice(3)
        : /deduct|descont/.test(typed) ? "deducted"
        : /\b(paid|pagada|pago|cobro)\b/.test(typed) ? "paid"
        : /\b(free|gratis)\b/.test(typed) ? "free" : "";
      if (!["free", "paid", "deducted"].includes(type)) {
        // Unexpected answer: ask again instead of dropping the inspection.
        await sendButtons(c.waId, t(lang, "prov.ask_insp_type"), [
          { id: "it:free", title: t(lang, "prov.insp_free") }, { id: "it:paid", title: t(lang, "prov.insp_paid") }, { id: "it:deducted", title: t(lang, "prov.insp_deducted") },
        ]);
        return true;
      }
      d["type"] = type;
      if (type === "free") { await setFlow(c, "inspect", "note", d); await sendText(c.waId, t(lang, "prov.ask_insp_note")); return true; }
      await setFlow(c, "inspect", "fee", d);
      await sendText(c.waId, t(lang, "prov.ask_insp_fee"));
      return true;
    }
    if (step === "fee") {
      const n = rid ? null : parseAwg(text);
      if (n === null) { await sendText(c.waId, t(lang, "prov.bad_amount")); return true; }
      d["fee"] = n;
      await setFlow(c, "inspect", "note", d);
      await sendText(c.waId, t(lang, "prov.ask_insp_note"));
      return true;
    }
    const inspSummary = () => sendButtons(c.waId, t(lang, "prov.insp_summary", {
      requestNumber: inv.requestNumber,
      fee: d["type"] === "free" ? t(lang, "quotes.free") : `AWG ${money(Number(d["fee"] ?? 0))}${d["type"] === "deducted" ? t(lang, "word.deducted") : ""}`,
      note: String(d["note"] ?? "").slice(0, 300),
    }), [
      { id: "ip:send", title: t(lang, "prov.btn_send_inspection") },
      { id: "pq:cancel", title: t(lang, "intake.btn_cancel") },
    ]);
    if (step === "note") {
      if (rid || text.length < 3) { await sendText(c.waId, t(lang, "prov.ask_insp_note")); return true; }
      d["note"] = text.slice(0, 1000);
      await setFlow(c, "inspect", "confirm", d);
      await inspSummary();
      return true;
    }
    if (step === "confirm") {
      if (rid === "pq:cancel") { await setFlow(c, undefined); await sendText(c.waId, t(lang, "intake.cancelled")); return true; }
      if (rid !== "ip:send") { await inspSummary(); return true; }
      await setFlow(c, "inspect", "sending", d);
      const r = await respond(c, inv, {
        responseType: "inspection", clarificationMessage: String(d["note"]), inspectionType: d["type"],
        ...(d["type"] !== "free" ? { inspectionFee: d["fee"] } : {}),
      });
      if (!r.ok) {
        await setFlow(c, "inspect", "confirm", d);
        await sendText(c.waId, t(lang, "prov.quote_failed", { reason: r.reason ?? "", link: portal }));
        return true;
      }
      await setFlow(c, undefined);
      await sendText(c.waId, t(lang, "prov.insp_sent", { requestNumber: inv.requestNumber }));
      return true;
    }
    return true;
  }

  // decline
  const reasons: Record<string, string> = { "dr:busy": "Too busy", "dr:scope": "Not my type of work", "dr:area": "Too far" };
  const reason = reasons[rid] ?? (!rid && text.length >= 3 ? text.slice(0, 500) : "");
  if (!reason) {
    await sendButtons(c.waId, t(lang, "prov.ask_decline"), [
      { id: "dr:busy", title: t(lang, "prov.decline_busy") }, { id: "dr:scope", title: t(lang, "prov.decline_scope") }, { id: "dr:area", title: t(lang, "prov.decline_area") },
    ]);
    return true;
  }
  const r = await respond(c, inv, { responseType: "decline", declineReason: reason });
  await setFlow(c, undefined);
  await sendText(c.waId, r.ok ? t(lang, "prov.declined") : t(lang, "prov.quote_failed", { reason: r.reason ?? "", link: portal }));
  return true;
}
