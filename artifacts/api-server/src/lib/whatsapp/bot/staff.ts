/**
 * Lucha staff on the Hasi WhatsApp number (plan "Property managers on WhatsApp"; contract S6; slice D).
 *
 * - "Hasi: staff CODE" from any number: proves that number for the Lucha staff member the code was made
 *   for, when it is the phone Lucha lists for them (lib/orgStaffWhatsapp). A wrong or used code, or the
 *   wrong phone, gets one short generic answer and nothing else.
 * - Every other message from a verified staff number comes here, before any customer or provider flow
 *   (bot/index.ts; the front door routes the number to Hasi first). Unverified or unlisted numbers never
 *   reach this flow.
 *   · Button taps on decision cards call the same functions as the API (lib/orgStaffDecisions) with the
 *     verified staff member as the actor, so the same actor checks apply.
 *   · "cases" lists their homes' open cases; tapping one makes it the case their questions are about.
 *   · Any other text is a question for Hasi AI, answered by Lucha's coordinator (askLuchaCoordinator).
 *     The case comes from the context: a case number in the text, the case they picked or are answering
 *     about, else their open staff action's case, else none. The answer is sent back; Lucha logs the
 *     exchange from the `ai.staff_exchange` event, and Hasi keeps no copy (the WhatsApp log keeps a
 *     placeholder instead of the question and the answer; the event's text is removed once delivered).
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db, pool, directAssignmentsTable, directCaseStaffActionsTable, directCasesTable, type DirectCaseStaffAction, type OrgStaffMember } from "@workspace/db";
import { caseVisits, currentVisit, stageFor, type ApiActor } from "../../orgCases";
import { approveEntry, completeStaffAction, decideHandover, verifyVisit, type DecisionOutcome } from "../../orgStaffDecisions";
import { askLuchaCoordinator } from "../../orgCoordination";
import { verifyStaffWhatsapp } from "../../orgStaffWhatsapp";
import { sendButtons, sendList, sendText } from "../cloudApi";
import { L, STAFF_HEADER, STAFF_TEXT, caseLabel, portalLine, sendStaffCard, staffActionCard, staffLang, staffWindow, type StaffLang, type W } from "../staffNotify";
import type { WaInboundMessage } from "../frontDoor";
import { saveState, setLanguage, type Contact } from "./contacts";

const T = {
  codeOk: { en: "Thank you, {name}. This number is now confirmed for Lucha cases on Hasi. Lucha decisions will come here. Send *cases* to see your open cases, or write a question for Hasi AI.", es: "Gracias, {name}. Este número ya está confirmado para los casos de Lucha en Hasi. Las decisiones de Lucha llegarán aquí. Envía *casos* para ver tus casos abiertos, o escribe una pregunta para Hasi AI." },
  codeBad: { en: "This code does not work from this number. Ask for a new code in Lucha Portal and send it from the phone number Lucha has for you.", es: "Este código no funciona desde este número. Pide un código nuevo en Lucha Portal y envíalo desde el número que Lucha tiene para ti." },
  codeUnavailable: { en: "Hasi can't check staff codes right now. Please try again later.", es: "Hasi no puede comprobar códigos de personal ahora. Inténtalo más tarde." },
  menu: { en: "Hi {name}. Write a question for Hasi AI, for example \"When is the provider coming to HD-0012?\", or tap *Open cases*.", es: "Hola {name}. Escribe una pregunta para Hasi AI, por ejemplo \"Cuándo viene el proveedor a HD-0012?\", o toca *Casos abiertos*." },
  btnCases: { en: "Open cases", es: "Casos abiertos" },
  listButton: { en: "Choose a case", es: "Elegir caso" },
  casesBody: { en: "Your homes' open cases. Pick one to see what is waiting and to ask about it.", es: "Los casos abiertos de tus casas. Elige uno para ver qué está pendiente y preguntar sobre él." },
  noCases: { en: "No open cases for your homes right now.", es: "No hay casos abiertos para tus casas ahora." },
  casePicked: { en: "{label}: {stage}. Nothing is waiting for you. Write your question about this case for Hasi AI.", es: "{label}: {stage}. No hay nada pendiente para ti. Escribe tu pregunta sobre este caso para Hasi AI." },
  textOnly: { en: "I can only read text here. Please write your question.", es: "Aquí solo puedo leer texto. Escribe tu pregunta, por favor." },
  aiOff: { en: "Hasi AI is not switched on for Lucha yet. Please use Lucha Portal.", es: "Hasi AI todavía no está activado para Lucha. Usa Lucha Portal, por favor." },
  aiForbidden: { en: "That case is not one of your homes on Lucha's list.", es: "Ese caso no es de una de tus casas en la lista de Lucha." },
  aiDown: { en: "Hasi AI is unavailable right now. Hasi's reminders continue; please try again later.", es: "Hasi AI no está disponible ahora. Los recordatorios de Hasi siguen; inténtalo más tarde." },
  aiFailed: { en: "Hasi AI could not answer just now. Please try again in a moment.", es: "Hasi AI no pudo responder ahora. Inténtalo de nuevo en un momento." },
  aiTooLong: { en: "Please keep your question under 2000 characters.", es: "Escribe tu pregunta en menos de 2000 caracteres." },
  aiNoAnswer: { en: "Hasi AI has no answer for this.", es: "Hasi AI no tiene respuesta para esto." },
  answerFor: { en: "Hasi AI · {label}", es: "Hasi AI · {label}" },
  answerGeneral: { en: "Hasi AI", es: "Hasi AI" },
  askNotFixed: { en: "What is still wrong? Send it in one message.", es: "Qué sigue mal? Envíalo en un solo mensaje." },
  askEvidence: { en: "What proof do you need from the provider? Send it in one message.", es: "Qué pruebas necesitas del proveedor? Envíalo en un solo mensaje." },
  askAnswer: { en: "Write your answer for Hasi AI.", es: "Escribe tu respuesta para Hasi AI." },
  confirmRelease: { en: "Release the provider? Hasi cancels this visit and offers the job to another provider. This cannot be undone here.", es: "Liberar al proveedor? Hasi cancela esta visita y ofrece el trabajo a otro proveedor. Esto no se puede deshacer aquí." },
  btnYesRelease: { en: "Yes, release", es: "Sí, liberar" },
  okEntry: { en: "Entry approved for {window}. The provider is told. Access codes are never sent on WhatsApp: add the access in Lucha Portal if needed.", es: "Entrada aprobada para {window}. El proveedor ya está avisado. Los códigos de acceso nunca se envían por WhatsApp: agrega el acceso en Lucha Portal si hace falta." },
  otherTime: { en: "Choose another time in Lucha Portal; the provider waits for your approval.", es: "Elige otro horario en Lucha Portal; el proveedor espera tu aprobación." },
  okFixed: { en: "Thank you. The work is confirmed and the case closes.", es: "Gracias. El trabajo queda confirmado y el caso se cierra." },
  okNotFixed: { en: "Noted: not fixed. Hasi arranges a return visit.", es: "Anotado: no arreglado. Hasi organiza una nueva visita." },
  okFixedWaiting: { en: "Thank you. The work is confirmed. Hasi approves it once the price is confirmed and no charge is questioned.", es: "Gracias. El trabajo queda confirmado. Hasi lo aprueba cuando el precio esté confirmado y no haya un cobro cuestionado." },
  okNotFixedReported: { en: "Noted: not fixed. Hasi asks the provider to fix it and report again; you get the check again then.", es: "Anotado: no arreglado. Hasi le pide al proveedor que lo arregle y lo reporte otra vez; entonces te llega la revisión de nuevo." },
  okEvidence: { en: "Hasi asks the provider for it. You get the check again when it comes in.", es: "Hasi se lo pide al proveedor. Te llega la revisión otra vez cuando lo envíe." },
  okKeep: { en: "The provider stays on the job and is asked to confirm the arrival time.", es: "El proveedor sigue en el trabajo y se le pide confirmar la hora de llegada." },
  okRelease: { en: "The provider is released. Hasi offers the job to another provider.", es: "El proveedor quedó liberado. Hasi ofrece el trabajo a otro proveedor." },
  okDone: { en: "Thank you, marked as done.", es: "Gracias, marcado como hecho." },
  alreadyDone: { en: "This is already done ({outcome}).", es: "Esto ya está hecho ({outcome})." },
  notAllowed: { en: "You can't take this decision for this home. Lucha's staff list decides who can.", es: "No puedes tomar esta decisión para esta casa. La lista de personal de Lucha decide quién puede." },
  notNow: { en: "This could not be done: {why}", es: "No se pudo hacer: {why}" },
  gone: { en: "This decision is no longer open.", es: "Esta decisión ya no está abierta." },
} satisfies Record<string, W>;

const STAGES: Record<string, W> = {
  received: { en: "received", es: "recibido" }, offered: { en: "offered to a provider", es: "ofrecido a un proveedor" },
  assigned: { en: "provider confirmed", es: "proveedor confirmado" }, scheduled: { en: "visit scheduled", es: "visita programada" },
  in_progress: { en: "work in progress", es: "trabajo en curso" }, work_reported: { en: "work reported", es: "trabajo reportado" },
  verifying: { en: "waiting for your check", es: "esperando tu revisión" }, blocked: { en: "needs a person", es: "necesita a una persona" },
  closed: { en: "closed", es: "cerrado" }, cancelled: { en: "cancelled", es: "cancelado" },
};

/**
 * "Hasi: staff CODE" (the text Lucha Portal shows); accents, case and the colon do not matter. Without
 * "Hasi" the code must contain a digit, so "staff member" or "staff please" is not taken for a code.
 */
const STAFF_CODE_RE = /^(?:hasi:? ?staff ([a-z0-9]{6,12})|staff ((?=[a-z]*[0-9])[a-z0-9]{6,12}))$/;
const strip = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}: ]+/gu, " ").replace(/\s+/g, " ").trim();
export const isStaffCodeMessage = (text: string) => STAFF_CODE_RE.test(strip(text));
const staffCodeOf = (text: string) => { const m = STAFF_CODE_RE.exec(strip(text)); return m?.[1] ?? m?.[2] ?? ""; };

const CASES_RE = /^(cases|open cases|my cases|casos|casos abiertos|mis casos)$/;
const MENU_RE = /^(hi|hello|hola|hasi|help|ayuda|start|inicio|buenos dias|good morning|bon dia)$/;
const CANCEL_RE = /^(cancel|cancelar|stop)$/;
/** A picked case (or the question being answered) counts as the context for this long. */
const CONTEXT_MS = 2 * 3600_000;
const STEP_MS = 30 * 60_000;

const actorOf = (s: OrgStaffMember): ApiActor => ({ luchaUserId: s.luchaUserId, displayName: s.name.slice(0, 80) });

export async function handleStaffCode(c: Contact, text: string): Promise<void> {
  const code = staffCodeOf(text);
  const { result, staff } = await verifyStaffWhatsapp(code, c.waId);
  if (result === "unavailable") return void (await sendText(c.waId, L(c.language === "es" ? "es" : "en", T.codeUnavailable)));
  if (result === "verified" && staff) {
    const lang = staffLang(staff);
    await setLanguage(c.waId, lang).catch(() => {});
    await saveState(c.waId, { langSet: true, flow: "staff" });
    await sendText(c.waId, `${STAFF_HEADER}\n${L(lang, T.codeOk, { name: staff.name.split(/\s+/)[0] })}`);
    return;
  }
  await sendText(c.waId, L(c.language === "es" ? "es" : "en", T.codeBad));
}

type StaffState = { step?: string; actionId?: string; caseId?: string; at?: number };
const stateOf = (c: Contact): StaffState => (c.state.flow === "staff" ? ((c.state.data ?? {}) as StaffState) : {});
async function setStaffState(c: Contact, data: StaffState): Promise<void> {
  c.state = { langSet: true, flow: "staff", data };
  await saveState(c.waId, c.state);
}

/** One of this person's organizations' actions (the button carries its id). */
async function actionFor(staff: OrgStaffMember[], actionId: string): Promise<{ a: DirectCaseStaffAction; me: OrgStaffMember } | null> {
  const [a] = await db.select().from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.id, actionId)).limit(1);
  const me = a ? staff.find((s) => s.orgId === a.orgId) : undefined;
  return a && me ? { a, me } : null;
}

async function reply(c: Contact, me: OrgStaffMember, r: DecisionOutcome, ok: W, vars: Record<string, string> = {}): Promise<void> {
  const lang = staffLang(me);
  if (r.ok) return void (await sendText(c.waId, L(lang, ok, vars)));
  if (r.status === 403) return void (await sendText(c.waId, L(lang, T.notAllowed)));
  if (r.status === 404) return void (await sendText(c.waId, L(lang, T.gone)));
  await sendText(c.waId, `${L(lang, T.notNow, { why: r.message })}\n${await portalLine(lang, me.orgId)}`);
}

export async function handleStaff(c: Contact, staff: OrgStaffMember[], m: WaInboundMessage, text: string, rid: string): Promise<void> {
  let me = staff[0];
  const lang = (): StaffLang => staffLang(me);
  const st = stateOf(c);

  if (rid.startsWith("ls:")) {
    const [, op, id] = rid.split(":");
    if (op === "cases") return sendCases(c, me);
    if (op === "case") return pickCase(c, staff, id);
    const found = id ? await actionFor(staff, id) : null;
    if (!found) return void (await sendText(c.waId, L(lang(), T.gone)));
    const { a } = found;
    me = found.me;
    if (a.status !== "open") return void (await sendText(c.waId, L(lang(), T.alreadyDone, { outcome: (a.outcome ?? "done").replace(/_/g, " ") })));
    const actor = actorOf(me);
    const d = (a.data ?? {}) as Record<string, unknown>;
    switch (op) {
      case "open":
        await sendStaffCard(c.waId, await staffActionCard(me, a, "required"));
        return;
      case "ea": {
        const w = d.window as { from?: string; to?: string } | undefined;
        if (a.kind !== "entry_approval" || !a.assignmentId || !w?.from || !w?.to) return void (await sendText(c.waId, L(lang(), T.gone)));
        const from = new Date(w.from), to = new Date(w.to);
        const r = await approveEntry(me.orgId, a.assignmentId, actor, { from, to, guestsStaying: d.guestsStaying === true, access: null }, "whatsapp");
        return reply(c, me, r, T.okEntry, { window: staffWindow(lang(), from, to) });
      }
      case "eo":
        return void (await sendText(c.waId, `${L(lang(), T.otherTime)}\n${await portalLine(lang(), me.orgId)}`));
      case "vf": {
        if (a.kind !== "verification" || !a.assignmentId) break;
        const r = await verifyVisit(me.orgId, a.assignmentId, actor, { result: "confirm" }, "whatsapp");
        // Hands-off, at the report: the case closes only once Hasi approved (price confirmed, no charge questioned).
        const waiting = r.ok && (r.body.approval as { approved?: boolean } | undefined)?.approved === false;
        return reply(c, me, r, waiting ? T.okFixedWaiting : T.okFixed);
      }
      case "vn":
      case "ve":
        if (a.kind !== "verification" || !a.assignmentId) break;
        await setStaffState(c, { step: op === "vn" ? "not_fixed" : "evidence", actionId: a.id, caseId: a.caseId, at: Date.now() });
        return void (await sendText(c.waId, L(lang(), op === "vn" ? T.askNotFixed : T.askEvidence)));
      case "hk":
        if (a.kind !== "handover") break;
        return reply(c, me, await decideHandover(me.orgId, a.caseId, actor, { decision: "keep_provider", reason: null }, "whatsapp"), T.okKeep);
      case "hr":
        if (a.kind !== "handover") break;
        await sendButtons(c.waId, L(lang(), T.confirmRelease), [
          { id: `ls:hy:${a.id}`, title: L(lang(), T.btnYesRelease) }, { id: `ls:hk:${a.id}`, title: L(lang(), STAFF_TEXT.btnKeep) },
        ], { header: STAFF_HEADER });
        return;
      case "hy":
        if (a.kind !== "handover") break;
        return reply(c, me, await decideHandover(me.orgId, a.caseId, actor, { decision: "released", reason: null }, "whatsapp"), T.okRelease);
      case "cc":
        if (a.kind !== "code_change") break;
        return reply(c, me, await completeStaffAction(me.orgId, a.caseId, a.id, actor, null, "whatsapp"), T.okDone);
      case "qa":
        if (a.kind !== "question") break;
        await setStaffState(c, { step: "answer", actionId: a.id, caseId: a.caseId, at: Date.now() });
        return void (await sendText(c.waId, L(lang(), T.askAnswer)));
    }
    return void (await sendText(c.waId, L(lang(), T.gone)));
  }

  if (m.type !== "text" || !text) {
    if (m.type === "reaction") return;
    return void (await sendText(c.waId, L(lang(), T.textOnly)));
  }
  const lower = strip(text);

  // A step that waits for one message (reason, evidence, an answer).
  if (st.step && st.actionId && Date.now() - Number(st.at ?? 0) < STEP_MS) {
    if (CANCEL_RE.test(lower)) {
      await setStaffState(c, { caseId: st.caseId, at: Date.now() });
      return void (await sendText(c.waId, L(lang(), T.menu, { name: me.name.split(/\s+/)[0] })));
    }
    const found = await actionFor(staff, st.actionId);
    await setStaffState(c, { caseId: st.caseId, at: Date.now() });
    if (found && (st.step === "not_fixed" || st.step === "evidence")) {
      me = found.me;
      if (!found.a.assignmentId) return void (await sendText(c.waId, L(lang(), T.gone)));
      const words = text.trim().slice(0, 1000);
      const r = st.step === "not_fixed"
        ? await verifyVisit(me.orgId, found.a.assignmentId, actorOf(me), { result: "not_fixed", reason: words }, "whatsapp")
        : await verifyVisit(me.orgId, found.a.assignmentId, actorOf(me), { result: "request_evidence", evidenceItems: [words.slice(0, 200)], reason: words.length > 200 ? words : null }, "whatsapp");
      return reply(c, me, r, st.step === "not_fixed" ? (r.ok && r.body.changesRequested ? T.okNotFixedReported : T.okNotFixed) : T.okEvidence);
    }
    if (found && st.step === "answer") {
      me = found.me;
      return askAi(c, me, m, text, found.a.caseId, found.a.status === "open" && found.a.kind === "question" ? found.a : null);
    }
  }

  if (CASES_RE.test(lower)) return sendCases(c, me);
  if (MENU_RE.test(lower)) {
    return void (await sendButtons(c.waId, L(lang(), T.menu, { name: me.name.split(/\s+/)[0] }), [{ id: "ls:cases", title: L(lang(), T.btnCases) }], { header: STAFF_HEADER }));
  }

  // A question for Hasi AI, about the case from the context.
  const caseId = await caseFromText(staff, text)
    ?? (st.caseId && Date.now() - Number(st.at ?? 0) < CONTEXT_MS ? st.caseId : null)
    ?? (await ownOpenActionCase(me));
  if (caseId) {
    const [cc] = await db.select({ orgId: directCasesTable.orgId }).from(directCasesTable).where(eq(directCasesTable.id, caseId)).limit(1);
    me = staff.find((s) => s.orgId === cc?.orgId) ?? me;
  }
  return askAi(c, me, m, text, caseId, null);
}

/** Ask Lucha's coordinator; send the answer back; keep no copy of either text in the WhatsApp log. */
async function askAi(c: Contact, me: OrgStaffMember, m: WaInboundMessage, question: string, caseId: string | null, answering: DirectCaseStaffAction | null): Promise<void> {
  const lang = staffLang(me);
  await pool.query("UPDATE wa_messages SET body = '[question to Hasi AI]' WHERE wamid = $1 AND direction = 'in'", [m.id]).catch(() => {});
  const r = await askLuchaCoordinator(me.orgId, caseId, me.luchaUserId, question.trim());
  if (!r.ok) {
    const why = r.reason === "not_enabled" || r.reason === "not_configured" ? T.aiOff : r.reason === "forbidden" ? T.aiForbidden
      : r.reason === "unavailable" ? T.aiDown : r.reason === "invalid" ? T.aiTooLong : T.aiFailed;
    return void (await sendText(c.waId, L(lang, why)));
  }
  const [cs] = caseId ? await db.select().from(directCasesTable).where(eq(directCasesTable.id, caseId)).limit(1) : [];
  const head = cs ? L(lang, T.answerFor, { label: (await caseLabel(cs)).label }) : L(lang, T.answerGeneral);
  await sendText(c.waId, `${head}\n${r.answer.trim() || L(lang, T.aiNoAnswer)}`, { logAs: "[Hasi AI answer]" });
  if (cs) await setStaffState(c, { caseId: cs.id, at: Date.now() });
  // Answering the coordinator's question on WhatsApp is the answer in the Hasi AI conversation: done.
  if (answering) await completeStaffAction(me.orgId, answering.caseId, answering.id, actorOf(me), null, "whatsapp").catch(() => undefined);
}

/** A case number staff see (HD-0012, any of its visits) or Lucha's own case id in the text. */
async function caseFromText(staff: OrgStaffMember[], text: string): Promise<string | null> {
  const orgs = [...new Set(staff.map((s) => s.orgId))];
  const hd = /\bHD[- ]?(\d{1,6})\b/i.exec(text);
  if (hd) {
    const number = `HD-${hd[1].padStart(4, "0")}`;
    const [row] = await db.select({ caseId: directAssignmentsTable.caseId }).from(directAssignmentsTable)
      .innerJoin(directCasesTable, eq(directCasesTable.id, directAssignmentsTable.caseId))
      .where(and(eq(directAssignmentsTable.assignmentNumber, number), inArray(directCasesTable.orgId, orgs))).limit(1);
    if (row?.caseId) return row.caseId;
  }
  const tokens = [...new Set((text.match(/[A-Za-z0-9_-]{3,64}/g) ?? []).slice(0, 60))];
  if (tokens.length === 0) return null;
  const [row] = await db.select({ id: directCasesTable.id }).from(directCasesTable)
    .where(and(inArray(directCasesTable.orgId, orgs), inArray(directCasesTable.luchaCaseId, tokens))).limit(1);
  return row?.id ?? null;
}

/** The case of the open staff action that is with this person (the soonest deadline). */
async function ownOpenActionCase(me: OrgStaffMember): Promise<string | null> {
  const [row] = await db.select({ caseId: directCaseStaffActionsTable.caseId }).from(directCaseStaffActionsTable)
    .where(and(eq(directCaseStaffActionsTable.orgId, me.orgId), eq(directCaseStaffActionsTable.status, "open"), eq(directCaseStaffActionsTable.assignedLuchaUserId, me.luchaUserId)))
    .orderBy(asc(directCaseStaffActionsTable.dueAt)).limit(1);
  return row?.caseId ?? null;
}

/** Open cases of this person's homes (at most 10, newest change first). */
async function sendCases(c: Contact, me: OrgStaffMember): Promise<void> {
  const lang = staffLang(me);
  const homes = Array.isArray(me.homes) ? (me.homes as string[]) : [];
  const rows = homes.length ? await db.select().from(directCasesTable)
    .where(and(eq(directCasesTable.orgId, me.orgId), inArray(directCasesTable.externalPropertyId, homes), isNull(directCasesTable.cancelledAt)))
    .orderBy(directCasesTable.updatedAt).limit(60) : [];
  const open: { id: string; title: string; description: string }[] = [];
  for (const cs of rows.reverse()) {
    const stage = stageFor(cs, currentVisit(await caseVisits(cs.id)));
    if (stage === "closed" || stage === "cancelled") continue;
    const { home, number } = await caseLabel(cs);
    open.push({ id: `ls:case:${cs.id}`, title: `${number} ${home}`.trim(), description: L(lang, STAGES[stage] ?? STAGES.received) });
    if (open.length >= 10) break;
  }
  if (open.length === 0) return void (await sendText(c.waId, L(lang, T.noCases)));
  await sendList(c.waId, L(lang, T.casesBody), L(lang, T.listButton), [{ rows: open }], { header: STAFF_HEADER });
}

/** A case was picked: it becomes the context; what waits for this person is shown. */
async function pickCase(c: Contact, staff: OrgStaffMember[], caseId: string | undefined): Promise<void> {
  const [cs] = caseId ? await db.select().from(directCasesTable).where(and(eq(directCasesTable.id, caseId), inArray(directCasesTable.orgId, staff.map((s) => s.orgId)))).limit(1) : [];
  const me = staff.find((s) => s.orgId === cs?.orgId) ?? staff[0];
  const lang = staffLang(me);
  if (!cs || !(Array.isArray(me.homes) && (me.homes as string[]).includes(cs.externalPropertyId))) return void (await sendText(c.waId, L(lang, T.aiForbidden)));
  await setStaffState(c, { caseId: cs.id, at: Date.now() });
  const waiting = await db.select().from(directCaseStaffActionsTable)
    .where(and(eq(directCaseStaffActionsTable.caseId, cs.id), eq(directCaseStaffActionsTable.status, "open"), eq(directCaseStaffActionsTable.assignedLuchaUserId, me.luchaUserId)))
    .orderBy(asc(directCaseStaffActionsTable.dueAt)).limit(3);
  if (waiting.length) {
    for (const a of waiting) await sendStaffCard(c.waId, await staffActionCard(me, a, "required"));
    return;
  }
  const stage = stageFor(cs, currentVisit(await caseVisits(cs.id)));
  await sendText(c.waId, L(lang, T.casePicked, { label: (await caseLabel(cs)).label, stage: L(lang, STAGES[stage] ?? STAGES.received) }));
}
