/**
 * Lucha staff decisions on the Hasi WhatsApp number (plan "Property managers on WhatsApp", §8.2; slice D).
 *
 * `notifyStaffOnWhatsapp` is registered with `registerStaffActionNotifier` (lib/orgStaffActions): each
 * staff-action notice (required / reminded / escalated / resolved) goes to the people it is for, but
 * only to a verified staff number (contract S6: the person proved the phone by sending a code from it).
 * - Inside WhatsApp's 24-hour window: a short card in the person's language (en/es; Hasi uses en for nl)
 *   with reply buttons where the plan lets the decision be taken on WhatsApp: approve entry (no access
 *   code, ever), confirm / not fixed / more evidence, keep or release the provider, code changed, answer a
 *   question. Money decisions (price confirmation, extra work) and case reviews only link to Lucha Portal;
 *   no amount is ever sent.
 * - Outside the window: the approved Utility template `hasi_update` (code's list, never Marketing; no new
 *   template is created here) whose "Show me" opens the card. A resolved notice is information only: it
 *   goes inside the window, never as a paid template.
 * - Otherwise (not verified, no WhatsApp, a send refused by Meta): nothing is sent and the event's
 *   `channel` stays "portal", so Lucha's own bell (`mentions`) covers it.
 * Button taps are handled in bot/staff.ts and call the same functions as the API (lib/orgStaffDecisions).
 */
import { and, asc, eq } from "drizzle-orm";
import {
  db, directAssignmentsTable, directCasesTable, directClientOrganizationsTable, orgStaffMembersTable,
  type DirectCase, type DirectCaseStaffAction, type OrgStaffMember,
} from "@workspace/db";
import { logger } from "../logger";
import { homeForExternalId, checkStaffActor } from "../orgCases";
import type { StaffActionNotice, StaffNoticeResult, StaffActionKind } from "../orgStaffActions";
import { lastInboundAt, verifiedWaIdOf } from "../orgStaffWhatsapp";
import { whatsappEnabled } from "./config";
import { sendButtons, sendTemplate, sendText, templateLang, windowOpen, type Button } from "./cloudApi";
import { claimForHasi } from "./service";
import { TEMPLATES } from "./providerNotify";
import { resolveGuestsStaying, type OccupancySnapshot } from "../orgOccupancy";

/** Every message Hasi starts carries the brand (WHATSAPP-PLAN); staff see it is about Lucha. */
export const STAFF_HEADER = "Hasi Aruba · Lucha";
export type StaffLang = "en" | "es";
/** Lucha sends en, es or nl; Hasi has no Dutch staff texts, so nl (and anything else) is English. */
export const staffLang = (s: Pick<OrgStaffMember, "language">): StaffLang => (s.language === "es" ? "es" : "en");

export type W = { en: string; es: string };
export const L = (lang: StaffLang, w: W, vars: Record<string, string> = {}) => w[lang].replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");

/** Every staff text, English and Spanish. Short and plain: busy property managers read them on a phone. */
export const STAFF_TEXT = {
  required: { en: "Lucha decision needed", es: "Decisión de Lucha pendiente" },
  reminded: { en: "Reminder: Lucha decision still needed", es: "Recordatorio: decisión de Lucha pendiente" },
  escalated: { en: "Passed to you: nobody decided in time", es: "Te lo pasamos: nadie decidió a tiempo" },
  due: { en: "Please decide by {due}.", es: "Decide antes de {due}." },
  portal: { en: "Open Lucha Portal: {url}", es: "Abre Lucha Portal: {url}" },
  portalNoLink: { en: "Please do this in Lucha Portal.", es: "Hazlo en Lucha Portal." },
  entryGuests: { en: "Guests are staying at the visit time ({window}). Approve entry once the guests know, or choose another time.", es: "Hay huéspedes a la hora de la visita ({window}). Aprueba la entrada cuando los huéspedes estén avisados, o elige otro horario." },
  entry: { en: "The provider needs entry for {window}. Approve it, or choose another time.", es: "El proveedor necesita entrar el {window}. Apruébalo o elige otro horario." },
  entryNoWindow: { en: "The provider needs entry approval for this visit.", es: "El proveedor necesita aprobación de entrada para esta visita." },
  verification: { en: "Hasi approved the provider's work. Is it fixed?", es: "Hasi aprobó el trabajo del proveedor. Quedó arreglado?" },
  verificationReported: { en: "The provider reported the work done. Is it fixed? Hasi approves the work once you confirm.", es: "El proveedor reportó el trabajo terminado. Quedó arreglado? Hasi aprueba el trabajo cuando lo confirmes." },
  verificationPriced: { en: "The provider reported the work done. Price: AWG {total}{parts}. If it is fixed and the price is right, tap *Fixed · AWG {total}*: Hasi approves it at once.", es: "El proveedor reportó el trabajo terminado. Precio: AWG {total}{parts}. Si quedó arreglado y el precio está bien, toca *Listo · AWG {total}*: Hasi lo aprueba enseguida." },
  priceParts: { en: " (work {labour}, materials {materials})", es: " (mano de obra {labour}, materiales {materials})" },
  btnFixedPrice: { en: "Fixed · AWG {total}", es: "Listo · AWG {total}" },
  price: { en: "The provider's price is waiting for your confirmation.", es: "El precio del proveedor espera tu confirmación." },
  scope: { en: "The provider asks to do extra work. Approve or decline it.", es: "El proveedor pide hacer trabajo extra. Apruébalo o recházalo." },
  handover: { en: "The provider has not arrived and has not started. Keep them, or release them so Hasi finds another provider?", es: "El proveedor no llegó y no empezó. Lo mantienes, o lo liberas para que Hasi busque otro?" },
  codeChange: { en: "The entry approval has ended and the provider saw the access code. Change the home's code, then tap *Code changed*.", es: "La aprobación de entrada terminó y el proveedor vio el código de acceso. Cambia el código de la casa y toca *Código cambiado*." },
  question: { en: "Hasi AI asks: {question}", es: "Hasi AI pregunta: {question}" },
  caseReview: { en: "Hasi AI is unavailable and this case needs a next step. Please look at it.", es: "Hasi AI no está disponible y este caso necesita un siguiente paso. Revísalo, por favor." },
  callBack: { en: "The provider tried to call Lucha and nobody answered. Call them back with *Call provider* on the case, then mark this done.", es: "El proveedor intentó llamar a Lucha y nadie contestó. Devuélvele la llamada con *Llamar al proveedor* en el caso y márcalo como hecho." },
  // Autonomy round: a provider's question on the case (lib/orgProviderReports) and a provider who does not respond (lib/directNudges).
  providerQuestion: { en: "The provider asks: \"{question}\" Answer in the Provider conversation; this closes by itself once you answer.", es: "El proveedor pregunta: \"{question}\" Responde en la conversación con el proveedor; se cierra sola cuando respondas." },
  providerSilent: { en: "Hasi reminded the provider {days} days in a row to {step} and nothing changed. Call them with *Call provider* on the case, then mark this done.", es: "Hasi le recordó al proveedor {days} días seguidos que debe {step} y nada cambió. Llámalo con *Llamar al proveedor* en el caso y márcalo como hecho." },
  stepAnswer: { en: "answer the job offer", es: "responder a la oferta" },
  stepStart: { en: "start the job", es: "empezar el trabajo" },
  stepFinish: { en: "finish the job", es: "terminar el trabajo" },
  stepFix: { en: "make the changes asked", es: "hacer los cambios pedidos" },
  noProvider: { en: "Hasi offered this job to every provider on Lucha's list and nobody accepted. Decide the next step in Lucha Portal (a provider to ask, another time, or cancel), then mark this done.", es: "Hasi ofreció este trabajo a todos los proveedores de la lista de Lucha y nadie aceptó. Decide el siguiente paso en Lucha Portal (un proveedor al que pedirlo, otro horario o cancelar) y márcalo como hecho." },
  resolved: { en: "Done: {what} for {where} ({by}).", es: "Listo: {what} para {where} ({by})." },
  templateTitle: { en: "Lucha case {number} needs a decision", es: "El caso {number} de Lucha necesita una decisión" },
  btnApproveEntry: { en: "Approve entry", es: "Aprobar entrada" },
  btnOtherTime: { en: "Other time", es: "Otro horario" },
  btnFixed: { en: "Fixed", es: "Arreglado" },
  btnNotFixed: { en: "Not fixed", es: "No arreglado" },
  btnEvidence: { en: "Ask for proof", es: "Pedir pruebas" },
  btnKeep: { en: "Keep provider", es: "Mantener proveedor" },
  btnRelease: { en: "Release provider", es: "Liberar proveedor" },
  btnCodeChanged: { en: "Code changed", es: "Código cambiado" },
  btnAnswer: { en: "Answer", es: "Responder" },
} satisfies Record<string, W>;

const KIND_WORDS: Record<StaffActionKind, W> = {
  entry_approval: { en: "entry approval", es: "aprobación de entrada" },
  verification: { en: "work check", es: "revisión del trabajo" },
  price_confirmation: { en: "price confirmation", es: "confirmación de precio" },
  scope_change: { en: "extra work", es: "trabajo extra" },
  handover: { en: "provider decision", es: "decisión sobre el proveedor" },
  code_change: { en: "code change", es: "cambio de código" },
  question: { en: "Hasi AI question", es: "pregunta de Hasi AI" },
  case_review: { en: "case review", es: "revisión del caso" },
  call_back: { en: "call back", es: "devolver la llamada" },
  no_provider: { en: "no provider found", es: "sin proveedor" },
};

export function staffWhen(lang: StaffLang, d: Date): string {
  return new Intl.DateTimeFormat(lang === "es" ? "es-ES" : "en-US", { timeZone: "America/Aruba", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
}
export function staffWindow(lang: StaffLang, from: Date, to: Date): string {
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(d);
  const time = new Intl.DateTimeFormat(lang === "es" ? "es-ES" : "en-US", { timeZone: "America/Aruba", hour: "numeric", minute: "2-digit" });
  return day(from) === day(to) ? `${staffWhen(lang, from)} – ${time.format(to)}` : `${staffWhen(lang, from)} – ${staffWhen(lang, to)}`;
}

/** The price a reported visit still needs Lucha to confirm (null: an agreed price, already confirmed, or no price yet). */
async function priceToConfirmFor(assignmentId: string): Promise<{ labour: number; materials: number; total: number } | null> {
  const { orgPriceConfirmation, orgPriceConfirmationRequired, orgPriceToConfirm } = await import("../directPriceConfirm");
  const [v] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId)).limit(1);
  if (!v || v.status !== "provider_marked_complete") return null;
  if (!(await orgPriceConfirmationRequired(v)) || (await orgPriceConfirmation(v))) return null;
  return orgPriceToConfirm(v);
}

/** The organization's Lucha Portal address (its integration base URL), https only. */
export async function portalUrl(orgId: string): Promise<string | null> {
  const [o] = await db.select({ url: directClientOrganizationsTable.integrationBaseUrl }).from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, orgId)).limit(1);
  try { const u = new URL(o?.url ?? ""); return u.protocol === "https:" ? u.origin : null; } catch { return null; }
}
export async function portalLine(lang: StaffLang, orgId: string): Promise<string> {
  const url = await portalUrl(orgId);
  return url ? L(lang, STAFF_TEXT.portal, { url }) : L(lang, STAFF_TEXT.portalNoLink);
}

/** "Safir 4 · HD-0012": the home's name and the case number staff see in Lucha Portal. */
export async function caseLabel(c: DirectCase): Promise<{ home: string; number: string; label: string; title: string; full: string }> {
  const visits = await db.select({ number: directAssignmentsTable.assignmentNumber, propertyName: directAssignmentsTable.propertyName, title: directAssignmentsTable.title })
    .from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, c.id)).orderBy(asc(directAssignmentsTable.createdAt));
  const first = visits[0];
  const home = (await homeForExternalId(c.orgId, c.externalPropertyId).catch(() => null))?.name ?? first?.propertyName ?? "";
  const number = first?.number ?? c.luchaCaseId;
  const label = home ? `${home} · ${number}` : number;
  // What the job is about (the latest visit's title), so two jobs at the same home can be told apart (Michael, 18 Nov).
  const raw = (visits[visits.length - 1]?.title ?? "").replace(/\s+/g, " ").trim();
  const title = raw.length > 60 ? `${raw.slice(0, 59).trimEnd()}…` : raw;
  return { home, number, label, title, full: title ? `${label} · ${title}` : label };
}

const WHO_MAY: Partial<Record<StaffActionKind, { permission?: "canApproveEntry" | "canVerify"; managers?: boolean }>> = {
  entry_approval: { permission: "canApproveEntry" },
  verification: { permission: "canVerify" },
  handover: {},
  code_change: {},
  question: {},
};

/**
 * The card for one open staff action: what happened, the decision, the deadline, and the buttons this
 * person may use on WhatsApp (the same actor checks as the API). Money and reviews link to Lucha Portal.
 */
export async function staffActionCard(s: OrgStaffMember, a: DirectCaseStaffAction, step: "required" | "reminded" | "escalated"): Promise<{ body: string; buttons: Button[] }> {
  const lang = staffLang(s);
  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, a.caseId)).limit(1);
  const { full: label } = c ? await caseLabel(c) : { full: "" };
  const d = (a.data ?? {}) as Record<string, unknown>;
  const kind = a.kind as StaffActionKind;
  const w = d.window as { from?: string; to?: string } | undefined;
  const win = w?.from && w?.to ? staffWindow(lang, new Date(w.from), new Date(w.to)) : null;
  let entryGuests = d.guestsStaying === true;
  let entryNeedsManager = entryGuests;
  if (kind === "entry_approval" && c && a.assignmentId && w?.from && w?.to) {
    const [assignment] = await db.select({ luchaPropertyId: directAssignmentsTable.luchaPropertyId })
      .from(directAssignmentsTable).where(eq(directAssignmentsTable.id, a.assignmentId)).limit(1);
    const resolved = await resolveGuestsStaying(assignment?.luchaPropertyId, c.occupancy as OccupancySnapshot | null, new Date(w.from), new Date(w.to));
    if (resolved.authoritative) {
      entryGuests = resolved.guestsStaying === true;
      entryNeedsManager = resolved.guestsStaying !== false;
    }
  }
  let what: string;
  let buttons: Button[] = [];
  switch (kind) {
    case "entry_approval":
      what = win ? L(lang, entryGuests ? STAFF_TEXT.entryGuests : STAFF_TEXT.entry, { window: win }) : L(lang, STAFF_TEXT.entryNoWindow);
      if (win) buttons = [{ id: `ls:ea:${a.id}`, title: L(lang, STAFF_TEXT.btnApproveEntry) }, { id: `ls:eo:${a.id}`, title: L(lang, STAFF_TEXT.btnOtherTime) }];
      break;
    case "verification": {
      what = L(lang, d.stage === "work_reported" ? STAFF_TEXT.verificationReported : STAFF_TEXT.verification);
      let fixed: Button = { id: `ls:vf:${a.id}`, title: L(lang, STAFF_TEXT.btnFixed) };
      // At the report (hands-off): when the price still needs Lucha's confirmation and this person may give it,
      // one tap says "fixed, and this price is right" (Michael, 18 Nov). The total rides in the button id, so
      // a price that changed after the card was sent is refused, never approved.
      const price = d.stage === "work_reported" && s.canConfirmPrice && a.assignmentId ? await priceToConfirmFor(a.assignmentId) : null;
      if (price) {
        const total = price.total.toFixed(2);
        const parts = price.materials > 0 ? L(lang, STAFF_TEXT.priceParts, { labour: price.labour.toFixed(2), materials: price.materials.toFixed(2) }) : "";
        what = L(lang, STAFF_TEXT.verificationPriced, { total, parts });
        fixed = { id: `ls:vp:${a.id}:${Math.round(price.total * 100)}`, title: L(lang, STAFF_TEXT.btnFixedPrice, { total }) };
      }
      buttons = [fixed, { id: `ls:vn:${a.id}`, title: L(lang, STAFF_TEXT.btnNotFixed) }, { id: `ls:ve:${a.id}`, title: L(lang, STAFF_TEXT.btnEvidence) }];
      break;
    }
    case "handover":
      what = L(lang, STAFF_TEXT.handover);
      buttons = [{ id: `ls:hk:${a.id}`, title: L(lang, STAFF_TEXT.btnKeep) }, { id: `ls:hr:${a.id}`, title: L(lang, STAFF_TEXT.btnRelease) }];
      break;
    case "code_change":
      what = L(lang, STAFF_TEXT.codeChange);
      buttons = [{ id: `ls:cc:${a.id}`, title: L(lang, STAFF_TEXT.btnCodeChanged) }];
      break;
    case "question":
      // A provider's question is answered in the Provider conversation (no "Answer" button: that one answers Hasi AI).
      if (d.source === "provider") { what = L(lang, STAFF_TEXT.providerQuestion, { question: typeof d.question === "string" ? d.question.slice(0, 600) : "" }); break; }
      what = L(lang, STAFF_TEXT.question, { question: typeof d.text === "string" ? d.text.slice(0, 600) : "" });
      buttons = [{ id: `ls:qa:${a.id}`, title: L(lang, STAFF_TEXT.btnAnswer) }];
      break;
    case "price_confirmation": what = L(lang, STAFF_TEXT.price); break;
    case "scope_change": what = L(lang, STAFF_TEXT.scope); break;
    case "call_back": {
      if (d.reason === "provider_unresponsive") {
        const step = d.nudge === "answer" ? STAFF_TEXT.stepAnswer : d.nudge === "start" ? STAFF_TEXT.stepStart : d.nudge === "fix" ? STAFF_TEXT.stepFix : STAFF_TEXT.stepFinish;
        what = L(lang, STAFF_TEXT.providerSilent, { days: String(d.days ?? 3), step: L(lang, step) });
      } else what = L(lang, STAFF_TEXT.callBack);
      break;
    }
    case "no_provider": what = L(lang, STAFF_TEXT.noProvider); break;
    default: what = L(lang, STAFF_TEXT.caseReview);
  }
  // Buttons only for someone who may take the decision (listed, the home, the permission); entry with
  // guests staying needs a property or operations manager, as in the API.
  const may = WHO_MAY[kind];
  if (buttons.length && c) {
    const ok = may && (await checkStaffActor(s.orgId, s.luchaUserId, c.externalPropertyId, {
      ...(may.permission ? { permission: may.permission } : {}),
      ...(kind === "entry_approval" && entryNeedsManager ? { roles: ["property_manager", "operations_manager"] } : {}),
    }));
    if (!ok) buttons = [];
  }
  const lines = [L(lang, STAFF_TEXT[step]), label, what, L(lang, STAFF_TEXT.due, { due: staffWhen(lang, a.dueAt) })];
  if (buttons.length === 0) lines.push(await portalLine(lang, s.orgId));
  return { body: lines.filter(Boolean).join("\n"), buttons };
}

async function staffRow(orgId: string, luchaUserId: string): Promise<OrgStaffMember | null> {
  const [s] = await db.select().from(orgStaffMembersTable)
    .where(and(eq(orgStaffMembersTable.orgId, orgId), eq(orgStaffMembersTable.luchaUserId, luchaUserId))).limit(1);
  return s ?? null;
}

/** Send one card (buttons when there are any). True when Meta accepted it. */
export async function sendStaffCard(waId: string, card: { body: string; buttons: Button[] }): Promise<boolean> {
  const r = card.buttons.length ? await sendButtons(waId, card.body, card.buttons, { header: STAFF_HEADER }) : await sendText(waId, `${STAFF_HEADER}\n${card.body}`);
  return r.ok;
}

/** The notifier registered with registerStaffActionNotifier (see the file comment). */
export async function notifyStaffOnWhatsapp(n: StaffActionNotice): Promise<StaffNoticeResult> {
  const sentTo: string[] = [];
  if (n.step === "staff_silent" || !whatsappEnabled()) return { whatsappLuchaUserIds: sentTo };
  const a = n.action;
  for (const luchaUserId of [...new Set(n.forLuchaUserIds)]) {
    try {
      const s = await staffRow(a.orgId, luchaUserId);
      const waId = s ? verifiedWaIdOf(s) : null;
      if (!s || !waId) { logger.info({ staffActionId: a.id, step: n.step }, "staff notice: no verified WhatsApp number; Lucha's bell covers it"); continue; }
      const lang = staffLang(s);
      const open = windowOpen(await lastInboundAt(waId));
      if (n.step === "resolved") {
        // Information only: inside the window, and not to the person who just did it.
        if (!open || a.resolvedByLuchaUserId === s.luchaUserId) continue;
        const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, a.caseId)).limit(1);
        const where = c ? (await caseLabel(c)).full : "";
        const r = await sendText(waId, `${STAFF_HEADER}\n${L(lang, STAFF_TEXT.resolved, { what: L(lang, KIND_WORDS[a.kind as StaffActionKind] ?? KIND_WORDS.case_review), where, by: a.resolvedBy ?? "Lucha" })}`);
        if (r.ok) sentTo.push(s.luchaUserId);
        continue;
      }
      await claimForHasi(waId);
      if (open) {
        if (await sendStaffCard(waId, await staffActionCard(s, a, n.step))) sentTo.push(s.luchaUserId);
        continue;
      }
      // Outside the 24-hour window: the approved Utility template; its "Show me" opens the card.
      const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, a.caseId)).limit(1);
      const number = c ? (await caseLabel(c)).number : "";
      const tl = templateLang(lang, TEMPLATES.update);
      const r = await sendTemplate(waId, TEMPLATES.update, tl, [L(tl === "es" ? "es" : "en", STAFF_TEXT.templateTitle, { number })], { quickReplyPayloads: [`ls:open:${a.id}`] });
      if (r.ok) sentTo.push(s.luchaUserId);
      else logger.info({ staffActionId: a.id, step: n.step, error: r.error }, "staff notice: template not sent; Lucha's bell covers it");
    } catch (err) {
      logger.warn({ err: String(err), staffActionId: a.id }, "staff notice on WhatsApp failed; Lucha's bell covers it");
    }
  }
  return { whatsappLuchaUserIds: sentTo };
}
