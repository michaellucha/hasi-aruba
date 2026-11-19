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
import { askLuchaCoordinator, type StaffActionResult, type StaffAnswer } from "../../orgCoordination";
import { createStaffJob, homesForStaff, matchHomes, NEW_JOB_TRADES, type NewJobTrade, type NewJobUrgency } from "../../orgStaffNewJob";
import { assignByStaff, matchProviders, providersForOrg } from "../../orgStaffAssign";
import { verifyStaffWhatsapp } from "../../orgStaffWhatsapp";
import { sendButtons, sendList, sendText } from "../cloudApi";
import { L, STAFF_HEADER, STAFF_TEXT, caseLabel, portalLine, sendStaffCard, staffActionCard, staffLang, staffWhen, staffWindow, type StaffLang, type W } from "../staffNotify";
import type { WaInboundMessage } from "../frontDoor";
import { saveState, setLanguage, type Contact } from "./contacts";

const T = {
  codeOk: { en: "Thank you, {name}. This number is now confirmed for Lucha cases on Hasi. Lucha decisions will come here. Send *cases* to see your open cases, or write a question for Hasi AI.", es: "Gracias, {name}. Este número ya está confirmado para los casos de Lucha en Hasi. Las decisiones de Lucha llegarán aquí. Envía *casos* para ver tus casos abiertos, o escribe una pregunta para Hasi AI." },
  codeBad: { en: "This code does not work from this number. Ask for a new code in Lucha Portal and send it from the phone number Lucha has for you.", es: "Este código no funciona desde este número. Pide un código nuevo en Lucha Portal y envíalo desde el número que Lucha tiene para ti." },
  codeUnavailable: { en: "Hasi can't check staff codes right now. Please try again later.", es: "Hasi no puede comprobar códigos de personal ahora. Inténtalo más tarde." },
  menu: { en: "Hi {name}. Write a question for Hasi AI, for example \"When is the provider coming to HD-0012?\", tap *Open cases*, or tap *New job* to start one.", es: "Hola {name}. Escribe una pregunta para Hasi AI, por ejemplo \"Cuándo viene el proveedor a HD-0012?\", toca *Casos abiertos*, o toca *Nuevo trabajo* para empezar uno." },
  btnNewJob: { en: "New job", es: "Nuevo trabajo" },
  njHome: { en: "New job. Which home is it for? Type part of the name, for example Bakval.", es: "Nuevo trabajo. Para qué casa es? Escribe parte del nombre, por ejemplo Bakval." },
  njHomeNone: { en: "I can't find a home called \"{q}\" among your homes. Type part of the name again, or *cancel*.", es: "No encuentro una casa llamada \"{q}\" entre tus casas. Escribe otra vez parte del nombre, o *cancelar*." },
  njHomeMany: { en: "More than 10 homes match \"{q}\". Type more of the name.", es: "Más de 10 casas coinciden con \"{q}\". Escribe más del nombre." },
  njHomePick: { en: "Which home?", es: "Qué casa?" },
  njHomeButton: { en: "Choose home", es: "Elegir casa" },
  njNoHomes: { en: "You have no homes on Lucha's list, so you can't start a job here. Please use Lucha Portal.", es: "No tienes casas en la lista de Lucha, así que no puedes empezar un trabajo aquí. Usa Lucha Portal, por favor." },
  njProblem: { en: "{home}: what needs to be done? Describe it in one message.", es: "{home}: qué hay que hacer? Descríbelo en un solo mensaje." },
  njTrade: { en: "What kind of work is it?", es: "Qué tipo de trabajo es?" },
  njTradeButton: { en: "Choose type", es: "Elegir tipo" },
  njUrgency: { en: "When is it needed?", es: "Para cuándo se necesita?" },
  njToday: { en: "Today", es: "Hoy" },
  njSoon: { en: "In 2-3 days", es: "En 2-3 días" },
  njNoRush: { en: "No rush", es: "Sin prisa" },
  njDone: { en: "{number} opened for {home}: {title}. Hasi offers it to a provider now and tells you here when one accepts. Ask Hasi AI about {number} any time.", es: "{number} abierto para {home}: {title}. Hasi lo ofrece ahora a un proveedor y te avisa aquí cuando uno lo acepte. Pregunta a Hasi AI sobre {number} cuando quieras." },
  njDoneAdmin: { en: "{number} opened for {home}: {title}. Hasi's team sends it to a provider.", es: "{number} abierto para {home}: {title}. El equipo de Hasi lo envía a un proveedor." },
  njCancelled: { en: "OK, no job was opened.", es: "Bien, no se abrió ningún trabajo." },
  njWho: { en: "Who should do it?", es: "Quién lo hace?" },
  njWhoButton: { en: "Choose", es: "Elegir" },
  njAnyone: { en: "Hasi chooses", es: "Hasi elige" },
  njAnyoneDesc: { en: "Offered to Lucha's providers one by one", es: "Se ofrece a los proveedores de Lucha uno por uno" },
  njDoneTo: { en: "{number} opened for {home}: {title}. Offered to {provider} on WhatsApp now; you'll hear here when they accept.", es: "{number} abierto para {home}: {title}. Ofrecido ahora a {provider} por WhatsApp; te avisamos aquí cuando lo acepte." },
  asWhich: { en: "Which job? Tap *Open cases*, pick the job, then write it again.", es: "Qué trabajo? Toca *Casos abiertos*, elige el trabajo y escríbelo otra vez." },
  asNone: { en: "I can't find \"{q}\" on Lucha's provider list. Providers: {names}.", es: "No encuentro \"{q}\" en la lista de proveedores de Lucha. Proveedores: {names}." },
  asConfirm: { en: "Offer {label} to {provider} now?", es: "Ofrecer {label} a {provider} ahora?" },
  asPick: { en: "Which provider for {label}?", es: "Qué proveedor para {label}?" },
  btnOffer: { en: "Yes, offer it", es: "Sí, ofrecer" },
  btnNo: { en: "No", es: "No" },
  asDone: { en: "Offered {number} to {provider} on WhatsApp. You'll hear here when they accept.", es: "Ofrecido {number} a {provider} por WhatsApp. Te avisamos aquí cuando lo acepte." },
  asAlready: { en: "{number} is already offered to {provider}. You'll hear here when they accept.", es: "{number} ya está ofrecido a {provider}. Te avisamos aquí cuando lo acepte." },
  asHasProvider: { en: "This job already has a provider or is past that step, so it can't be offered again here. Please use Lucha Portal.", es: "Este trabajo ya tiene proveedor o pasó ese paso, así que no se puede ofrecer otra vez aquí. Usa Lucha Portal, por favor." },
  asNotEnabled: { en: "That provider is not on Lucha's provider list.", es: "Ese proveedor no está en la lista de proveedores de Lucha." },
  asFailed: { en: "It could not be offered: {why}", es: "No se pudo ofrecer: {why}" },
  asCancelled: { en: "OK, nothing was sent.", es: "Bien, no se envió nada." },
  actDeadline: { en: "Deadline set for {when}.", es: "Fecha límite fijada para el {when}." },
  actDeadlineNotified: { en: "Deadline set for {when}. The provider has been told.", es: "Fecha límite fijada para el {when}. El proveedor ya está avisado." },
  actDeadlineNoTime: { en: "Deadline updated.", es: "Fecha límite actualizada." },
  actVisit: { en: "Visit scheduled for {window}. The provider has been told.", es: "Visita programada para el {window}. El proveedor ya está avisado." },
  actVisitNoWindow: { en: "Visit scheduled. The provider has been told.", es: "Visita programada. El proveedor ya está avisado." },
  actOfferAdmin: { en: "Sent {number} to Hasi's team to offer it to a provider.", es: "Enviado {number} al equipo de Hasi para ofrecerlo a un proveedor." },
  actMessage: { en: "Message sent to the provider.", es: "Mensaje enviado al proveedor." },
  actEvidence: { en: "Asked the provider for proof.", es: "Se pidieron pruebas al proveedor." },
  actAskStaff: { en: "Question sent to Lucha staff.", es: "Pregunta enviada al personal de Lucha." },
  actBlocked: { en: "Case marked as needing a person.", es: "Caso marcado: necesita a una persona." },
  actWaitDeadline: { en: "Deadline for {when}: a manager needs to approve it in Lucha Portal.", es: "Fecha límite para el {when}: un gerente debe aprobarla en Lucha Portal." },
  actWaitVisit: { en: "Visit for {window}: a manager needs to approve it in Lucha Portal.", es: "Visita para el {window}: un gerente debe aprobarla en Lucha Portal." },
  actWaitOffer: { en: "Offering {number}: a manager needs to approve it in Lucha Portal.", es: "Ofrecer {number}: un gerente debe aprobarlo en Lucha Portal." },
  actWait: { en: "This change needs a manager's approval in Lucha Portal.", es: "Este cambio necesita la aprobación de un gerente en Lucha Portal." },
  actFailDeadline: { en: "Could not set the deadline: {why}", es: "No se pudo fijar la fecha límite: {why}" },
  actFailVisit: { en: "Could not schedule the visit: {why}", es: "No se pudo programar la visita: {why}" },
  actFailMessage: { en: "Could not message the provider: {why}", es: "No se pudo enviar el mensaje al proveedor: {why}" },
  actFailGeneric: { en: "Could not make that change: {why}", es: "No se pudo hacer ese cambio: {why}" },
  actDecisionError: { en: "No change was saved: {why}", es: "No se guardó ningún cambio: {why}" },
  actDecisionStale: { en: "The case changed while Hasi AI was answering; ask again so Hasi uses the latest case state.", es: "El caso cambió mientras Hasi AI respondía; pregunta de nuevo para que Hasi use el estado actual." },
  actDecisionClosed: { en: "This case is already closed or cancelled.", es: "Este caso ya está cerrado o cancelado." },
  actDecisionAhead: { en: "The coordinator's decision sequence did not match the case state.", es: "La secuencia de la decisión no coincidió con el estado del caso." },
  njTooShort: { en: "Please describe the problem in a few words.", es: "Describe el problema en unas palabras, por favor." },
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
  okFixedApproved: { en: "Thank you. Fixed and AWG {total} confirmed: Hasi approved the work and the case closes.", es: "Gracias. Arreglado y AWG {total} confirmado: Hasi aprobó el trabajo y el caso se cierra." },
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

/** Type of work for a new job (the contract's trades that Hasi Direct has providers for). */
const TRADE_NAMES: Record<NewJobTrade, W> = {
  general: { en: "Handyman & repairs", es: "Mantenimiento y arreglos" }, ac: { en: "Air conditioning", es: "Aire acondicionado" },
  plumbing: { en: "Plumbing", es: "Plomería" }, electrical: { en: "Electrical", es: "Electricidad" },
  appliance: { en: "Appliances", es: "Electrodomésticos" }, cleaning: { en: "Cleaning", es: "Limpieza" }, pool: { en: "Pool & garden", es: "Piscina y jardín" },
};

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
/** "Give it to the handyman", "assign it to Gomes handymen", "asígnalo a Coolair" (accents already removed): the provider words. */
const ASSIGN_RE = /^(?:please |pls |can you |could you |ok |okay )?(?:assign|give|send|offer|pass)(?: it| this| the job| this job| that| that job| hd \d{1,6})? to (.{2,60}?)(?: please| pls)?$|^(?:por favor )?(?:asignalo|asignarlo|asigna(?: el trabajo)?|daselo|dale el trabajo|mandalo|envialo|ofrecelo)(?: hd \d{1,6})? a (.{2,60}?)(?: por favor)?$/;
/** Starting a job: "new job", "open a new case", "can we create a case", "nuevo trabajo", "abrir un caso"... (the whole message). */
const NEW_JOB_RE = /^(?:(?:can (?:we|i) |i want to |i would like to |please |lets |let s )?(?:open|create|start|make|add)(?: up)?(?: a| an)?(?: new)? (?:case|job|work order|ticket)|new (?:case|job)|(?:quiero |puedo |podemos )?(?:abrir|crear|empezar)(?: un| una)?(?: nuevo| nueva)? (?:caso|trabajo|orden)|nuevo (?:caso|trabajo))(?: please| por favor)?$/;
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

type NewJobDraft = { homeId?: string; home?: string; problem?: string; trade?: NewJobTrade; urgency?: NewJobUrgency };
type StaffState = { step?: string; actionId?: string; caseId?: string; at?: number; nj?: NewJobDraft };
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
    if (op === "new") return startNewJob(c, me);
    if (op === "nh" || op === "nt" || op === "nu" || op === "np") return newJobButton(c, me, st, op, id ?? "");
    if (op === "as") return assignTap(c, staff, id ?? "", rid.split(":")[3] ?? "");
    if (op === "ax") return void (await sendText(c.waId, L(lang(), T.asCancelled)));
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
      case "vp": {
        // "Fixed · AWG 65.00": the work is fixed and the price the card showed is right; Hasi approves at once.
        if (a.kind !== "verification" || !a.assignmentId) break;
        const cents = Number(rid.split(":")[3]);
        if (!Number.isInteger(cents) || cents <= 0) break;
        const r = await verifyVisit(me.orgId, a.assignmentId, actor, { result: "confirm", confirmTotal: cents / 100 }, "whatsapp");
        const waiting = r.ok && (r.body.approval as { approved?: boolean } | undefined)?.approved === false;
        return reply(c, me, r, waiting ? T.okFixedWaiting : T.okFixedApproved, { total: (cents / 100).toFixed(2) });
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

  // A new job being described (home, then the problem).
  if (st.step?.startsWith("nj_") && Date.now() - Number(st.at ?? 0) < STEP_MS) {
    if (CANCEL_RE.test(lower)) {
      await setStaffState(c, {});
      return void (await sendText(c.waId, L(lang(), T.njCancelled)));
    }
    if (st.step === "nj_home") return newJobHome(c, me, text);
    if (st.step === "nj_problem") {
      if (text.trim().length < 3) return void (await sendText(c.waId, L(lang(), T.njTooShort)));
      await setStaffState(c, { step: "nj_trade", at: Date.now(), nj: { ...st.nj, problem: text.trim().slice(0, 2000) } });
      return void (await sendList(c.waId, L(lang(), T.njTrade), L(lang(), T.njTradeButton),
        [{ rows: NEW_JOB_TRADES.map((t) => ({ id: `ls:nt:${t}`, title: L(lang(), TRADE_NAMES[t]) })) }], { header: STAFF_HEADER }));
    }
  }
  if (!st.step?.startsWith("nj_") && NEW_JOB_RE.test(lower)) return startNewJob(c, me);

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
    return void (await sendButtons(c.waId, L(lang(), T.menu, { name: me.name.split(/\s+/)[0] }), [
      { id: "ls:cases", title: L(lang(), T.btnCases) }, { id: "ls:new", title: L(lang(), T.btnNewJob) },
    ], { header: STAFF_HEADER }));
  }

  // "Give it to the handyman": a person names the provider; Hasi offers it after one confirmation tap.
  const named = ASSIGN_RE.exec(lower);
  if (named) {
    const who = (named[1] ?? named[2] ?? "").trim();
    const target = await caseFromText(staff, text) ?? (st.caseId && Date.now() - Number(st.at ?? 0) < CONTEXT_MS ? st.caseId : null);
    return assignAsk(c, staff, target, who);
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

const REASON_ES: Record<string, string> = {
  "The case is closed.": "El caso está cerrado.",
  "The visit changed meanwhile.": "La visita cambió mientras tanto.",
  "The deadline is in the past.": "La fecha límite está en el pasado.",
  "The deadline is more than 90 days away.": "La fecha límite es a más de 90 días.",
  "Only an open visit's deadline can change.": "Solo se puede cambiar la fecha límite de una visita abierta.",
  "The window is in the past.": "El horario está en el pasado.",
  "Only a visit the provider confirmed and has not started can be scheduled.": "Solo se puede programar una visita confirmada por el proveedor que aún no haya empezado.",
  "The window is outside the work windows Lucha gave for this case.": "El horario está fuera de las ventanas de trabajo que Lucha dio para este caso.",
  "Guests are staying then and entry is not approved for this window. A Lucha person approves entry first (the coordinator never does).": "Hay huéspedes en ese horario y la entrada no está aprobada. Un gerente debe aprobar la entrada primero.",
  "Hasi cannot tell whether guests are staying then (occupancy missing or not fresh) and entry is not approved for this window. A Lucha person approves entry first.": "Hasi no sabe si hay huéspedes en ese horario (faltan los datos de ocupación o no están al día) y la entrada no está aprobada. Un gerente debe aprobar la entrada primero.",
  "The case is not looking for a provider now (no draft visit without a live offer).": "Este caso no está buscando proveedor ahora.",
  "That provider is not on Lucha's enabled provider list (or not active for Hasi Direct).": "Ese proveedor no está en la lista habilitada de Lucha.",
};

function formatFailLine(lang: StaffLang, w: W, reason?: string): string {
  const raw = reason?.trim() ?? "";
  if (!raw) return `✗ ${L(lang, w, { why: "" }).replace(/:\s*$/, ".")}`;
  const why = lang === "es" ? (REASON_ES[raw] ?? raw) : raw;
  return `✗ ${L(lang, w, { why })}`;
}

function formatActionLine(lang: StaffLang, a: StaffActionResult): string {
  const when = a.completeBy ? staffWhen(lang, new Date(a.completeBy)) : "";
  const win = a.window ? staffWindow(lang, new Date(a.window.from), new Date(a.window.to)) : "";
  if (a.status === "applied") {
    switch (a.action) {
      case "offer_next_provider":
        return `✓ ${a.provider ? L(lang, T.asDone, { number: a.number ?? "", provider: a.provider }) : L(lang, T.actOfferAdmin, { number: a.number ?? "" })}`;
      case "set_deadline":
        return `✓ ${when ? L(lang, a.providerNotified ? T.actDeadlineNotified : T.actDeadline, { when }) : L(lang, T.actDeadlineNoTime)}`;
      case "schedule_visit":
        return `✓ ${win ? L(lang, T.actVisit, { window: win }) : L(lang, T.actVisitNoWindow)}`;
      case "message_provider":
        return `✓ ${L(lang, T.actMessage)}`;
      case "request_evidence":
        return `✓ ${L(lang, T.actEvidence)}`;
      case "ask_staff":
        return `✓ ${L(lang, T.actAskStaff)}`;
      case "mark_blocked":
        return `✓ ${L(lang, T.actBlocked)}`;
    }
  }
  if (a.status === "queued_for_approval") {
    switch (a.action) {
      case "set_deadline":
        return `⏳ ${when ? L(lang, T.actWaitDeadline, { when }) : L(lang, T.actWait)}`;
      case "schedule_visit":
        return `⏳ ${win ? L(lang, T.actWaitVisit, { window: win }) : L(lang, T.actWait)}`;
      case "offer_next_provider":
        return `⏳ ${L(lang, T.actWaitOffer, { number: a.number ?? "" })}`;
      default:
        return `⏳ ${L(lang, T.actWait)}`;
    }
  }
  switch (a.action) {
    case "set_deadline":
      return formatFailLine(lang, T.actFailDeadline, a.reason);
    case "schedule_visit":
      return formatFailLine(lang, T.actFailVisit, a.reason);
    case "offer_next_provider":
      return formatFailLine(lang, T.asFailed, a.reason);
    case "message_provider":
      return formatFailLine(lang, T.actFailMessage, a.reason);
    default:
      return formatFailLine(lang, T.actFailGeneric, a.reason);
  }
}

function formatActionLines(lang: StaffLang, r: Extract<StaffAnswer, { ok: true }>): string[] {
  const out: string[] = [];
  if (r.actions?.length) {
    for (const a of r.actions) out.push(formatActionLine(lang, a));
  } else if (r.offered?.length) {
    for (const o of r.offered) {
      if (o.provider) out.push(`✓ ${L(lang, T.asDone, { number: o.number, provider: o.provider })}`);
    }
  }
  if (r.decisionError) {
    const why = r.decisionError.kind === "stale" ? L(lang, T.actDecisionStale)
      : r.decisionError.kind === "closed" ? L(lang, T.actDecisionClosed)
      : r.decisionError.kind === "ahead" ? L(lang, T.actDecisionAhead)
      : r.decisionError.message;
    out.push(formatFailLine(lang, T.actDecisionError, why));
  }
  return out;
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
  const resolvedCaseId = r.caseId ?? caseId;
  const [cs] = resolvedCaseId ? await db.select().from(directCasesTable).where(eq(directCasesTable.id, resolvedCaseId)).limit(1) : [];
  const head = cs ? L(lang, T.answerFor, { label: (await caseLabel(cs)).label }) : L(lang, T.answerGeneral);
  // Actions the person asked for (set_deadline, schedule_visit, offer_next_provider, ...) and any refusals: say so plainly.
  const lines = formatActionLines(lang, r);
  await sendText(c.waId, `${head}\n${r.answer.trim() || L(lang, T.aiNoAnswer)}${lines.length ? `\n\n${lines.join("\n")}` : ""}`, { logAs: "[Hasi AI answer]" });
  if (cs) await setStaffState(c, { caseId: cs.id, at: Date.now() });
  // Answering the coordinator's question on WhatsApp is the answer in the Hasi AI conversation: done.
  if (answering) await completeStaffAction(me.orgId, answering.caseId, answering.id, actorOf(me), null, "whatsapp").catch(() => undefined);
}

/** A case number staff see (HD-0012, any of its visits), Lucha's own case id, or a home name with one open case. */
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
  if (tokens.length > 0) {
    const [row] = await db.select({ id: directCasesTable.id }).from(directCasesTable)
      .where(and(inArray(directCasesTable.orgId, orgs), inArray(directCasesTable.luchaCaseId, tokens))).limit(1);
    if (row?.id) return row.id;
  }
  const foldWords = (s: string) => strip(s).replace(/:/g, " ").replace(/\s+/g, " ").trim();
  const foldedText = ` ${foldWords(text)} `;
  const candidates: Array<{ orgId: string; extId: string; nameLen: number }> = [];
  for (const s of staff) {
    for (const h of await homesForStaff(s)) {
      const fh = foldWords(h.name);
      if (fh.length >= 3 && h.externalPropertyId && foldedText.includes(` ${fh} `)) {
        candidates.push({ orgId: s.orgId, extId: h.externalPropertyId, nameLen: fh.length });
      }
    }
  }
  const distinct = candidates.filter((x, i) => candidates.findIndex((y) => y.orgId === x.orgId && y.extId === x.extId) === i);
  distinct.sort((a, b) => b.nameLen - a.nameLen);
  if (distinct.length === 1 || (distinct.length > 1 && distinct[0].nameLen > distinct[1].nameLen)) {
    const pick = distinct[0];
    const rows = await db.select().from(directCasesTable)
      .where(and(eq(directCasesTable.orgId, pick.orgId), eq(directCasesTable.externalPropertyId, pick.extId), isNull(directCasesTable.cancelledAt)))
      .limit(20);
    const open: string[] = [];
    for (const cs of rows) {
      const stage = stageFor(cs, currentVisit(await caseVisits(cs.id)));
      if (stage !== "closed" && stage !== "cancelled") open.push(cs.id);
    }
    if (open.length === 1) return open[0];
  }
  return null;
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
    const { home, number, title } = await caseLabel(cs);
    // The row says what the job is ("Drawer in bathroom is loose · work reported"), not only the home.
    const stageWords = L(lang, STAGES[stage] ?? STAGES.received);
    open.push({ id: `ls:case:${cs.id}`, title: `${number} ${home}`.trim(), description: title ? `${title} · ${stageWords}` : stageWords });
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
  await sendText(c.waId, L(lang, T.casePicked, { label: (await caseLabel(cs)).full, stage: L(lang, STAGES[stage] ?? STAGES.received) }));
}

// ─── A new job on WhatsApp (lib/orgStaffNewJob) ───────────────────────────────

async function startNewJob(c: Contact, me: OrgStaffMember): Promise<void> {
  const lang = staffLang(me);
  if ((await homesForStaff(me)).length === 0) return void (await sendText(c.waId, `${L(lang, T.njNoHomes)}\n${await portalLine(lang, me.orgId)}`));
  await setStaffState(c, { step: "nj_home", at: Date.now(), nj: {} });
  await sendText(c.waId, L(lang, T.njHome));
}

async function newJobHome(c: Contact, me: OrgStaffMember, typed: string): Promise<void> {
  const lang = staffLang(me);
  const q = typed.trim().slice(0, 60);
  const found = matchHomes(await homesForStaff(me), q);
  if (found.length === 0) return void (await sendText(c.waId, L(lang, T.njHomeNone, { q })));
  if (found.length > 10) return void (await sendText(c.waId, L(lang, T.njHomeMany, { q })));
  if (found.length === 1) return askProblem(c, me, found[0].id, found[0].name);
  await setStaffState(c, { step: "nj_home", at: Date.now(), nj: {} });
  await sendList(c.waId, L(lang, T.njHomePick), L(lang, T.njHomeButton), [{ rows: found.map((h) => ({ id: `ls:nh:${h.id}`, title: h.name.slice(0, 24) })) }], { header: STAFF_HEADER });
}

async function askProblem(c: Contact, me: OrgStaffMember, homeId: string, home: string): Promise<void> {
  await setStaffState(c, { step: "nj_problem", at: Date.now(), nj: { homeId, home } });
  await sendText(c.waId, L(staffLang(me), T.njProblem, { home }));
}

/** Taps in the new-job flow: a home from the list (nh), the type of work (nt), when it is needed (nu). */
async function newJobButton(c: Contact, me: OrgStaffMember, st: StaffState, op: string, value: string): Promise<void> {
  const lang = staffLang(me);
  const live = st.step?.startsWith("nj_") && Date.now() - Number(st.at ?? 0) < STEP_MS;
  if (!live) return void (await sendText(c.waId, L(lang, T.gone)));
  if (op === "nh") {
    const home = (await homesForStaff(me)).find((h) => h.id === value);
    if (!home) return void (await sendText(c.waId, L(lang, T.gone)));
    return askProblem(c, me, home.id, home.name);
  }
  if (op === "nt") {
    if (!st.nj?.problem || !(NEW_JOB_TRADES as readonly string[]).includes(value)) return void (await sendText(c.waId, L(lang, T.gone)));
    await setStaffState(c, { step: "nj_urgency", at: Date.now(), nj: { ...st.nj, trade: value as NewJobTrade } });
    return void (await sendButtons(c.waId, L(lang, T.njUrgency), [
      { id: "ls:nu:urgent", title: L(lang, T.njToday) }, { id: "ls:nu:priority", title: L(lang, T.njSoon) }, { id: "ls:nu:routine", title: L(lang, T.njNoRush) },
    ], { header: STAFF_HEADER }));
  }
  if (op === "nu") {
    const nj = st.nj ?? {};
    if (st.step !== "nj_urgency" || !nj.homeId || !nj.problem || !nj.trade || !["urgent", "priority", "routine"].includes(value)) {
      return void (await sendText(c.waId, L(lang, T.gone)));
    }
    // Who should do it: one of Lucha's providers, or Hasi chooses (the hands-off offers).
    const providers = (await providersForOrg(me.orgId)).slice(0, 9);
    if (providers.length === 0) return openNewJob(c, me, { ...nj, urgency: value as NewJobUrgency }, null);
    await setStaffState(c, { step: "nj_provider", at: Date.now(), nj: { ...nj, urgency: value as NewJobUrgency } });
    return void (await sendList(c.waId, L(lang, T.njWho), L(lang, T.njWhoButton), [{ rows: [
      { id: "ls:np:any", title: L(lang, T.njAnyone), description: L(lang, T.njAnyoneDesc) },
      ...providers.map((p) => ({ id: `ls:np:${p.id}`, title: p.name.slice(0, 24) })),
    ] }], { header: STAFF_HEADER }));
  }
  // np: the job is opened (and offered to the chosen provider).
  const nj = st.nj ?? {};
  if (st.step !== "nj_provider" || !nj.homeId || !nj.problem || !nj.trade || !nj.urgency) return void (await sendText(c.waId, L(lang, T.gone)));
  const chosen = value === "any" ? null : (await providersForOrg(me.orgId)).find((p) => p.id === value) ?? null;
  if (value !== "any" && !chosen) return void (await sendText(c.waId, L(lang, T.asNotEnabled)));
  return openNewJob(c, me, nj, chosen);
}

async function openNewJob(c: Contact, me: OrgStaffMember, nj: NewJobDraft, chosen: { id: string; name: string } | null): Promise<void> {
  const lang = staffLang(me);
  await setStaffState(c, {});
  const r = await createStaffJob(me, { homeId: nj.homeId!, problem: nj.problem!, trade: nj.trade!, urgency: nj.urgency! });
  if (!r.ok) return void (await sendText(c.waId, L(lang, T.notAllowed)));
  const title = nj.problem!.split(/\n/)[0].slice(0, 80);
  if (r.caseId && chosen) {
    const a = await assignByStaff(me, r.caseId, chosen.id);
    await sendText(c.waId, a.ok
      ? L(lang, T.njDoneTo, { number: r.number, home: nj.home ?? "", title, provider: chosen.name })
      : `${L(lang, T.njDone, { number: r.number, home: nj.home ?? "", title })}\n${L(lang, T.asFailed, { why: a.detail ?? a.reason })}`);
  } else {
    await sendText(c.waId, L(lang, r.caseId ? T.njDone : T.njDoneAdmin, { number: r.number, home: nj.home ?? "", title }));
  }
  if (r.caseId) await setStaffState(c, { caseId: r.caseId, at: Date.now() });
}

// ─── "Give it to <provider>" ─────────────────────────────────────────────────

async function assignAsk(c: Contact, staff: OrgStaffMember[], caseId: string | null, who: string): Promise<void> {
  let me = staff[0];
  if (!caseId) return void (await sendText(c.waId, L(staffLang(me), T.asWhich)));
  const [cs] = await db.select().from(directCasesTable).where(and(eq(directCasesTable.id, caseId), inArray(directCasesTable.orgId, staff.map((s) => s.orgId)))).limit(1);
  if (!cs) return void (await sendText(c.waId, L(staffLang(me), T.asWhich)));
  me = staff.find((s) => s.orgId === cs.orgId) ?? me;
  const lang = staffLang(me);
  const list = await providersForOrg(me.orgId);
  const found = matchProviders(list, who);
  const { full } = await caseLabel(cs);
  if (found.length === 0) return void (await sendText(c.waId, L(lang, T.asNone, { q: who, names: list.map((p) => p.name).join(", ") || "-" })));
  await setStaffState(c, { caseId: cs.id, at: Date.now() });
  if (found.length === 1) {
    return void (await sendButtons(c.waId, L(lang, T.asConfirm, { label: full, provider: found[0].name }), [
      { id: `ls:as:${cs.id}:${found[0].id}`, title: L(lang, T.btnOffer) }, { id: "ls:ax", title: L(lang, T.btnNo) },
    ], { header: STAFF_HEADER }));
  }
  await sendList(c.waId, L(lang, T.asPick, { label: full }), L(lang, T.njWhoButton),
    [{ rows: found.slice(0, 10).map((p) => ({ id: `ls:as:${cs.id}:${p.id}`, title: p.name.slice(0, 24) })) }], { header: STAFF_HEADER });
}

async function assignTap(c: Contact, staff: OrgStaffMember[], caseId: string, providerId: string): Promise<void> {
  const [cs] = caseId ? await db.select().from(directCasesTable).where(and(eq(directCasesTable.id, caseId), inArray(directCasesTable.orgId, staff.map((s) => s.orgId)))).limit(1) : [];
  const me = staff.find((s) => s.orgId === cs?.orgId) ?? staff[0];
  const lang = staffLang(me);
  if (!cs || !providerId) return void (await sendText(c.waId, L(lang, T.gone)));
  const r = await assignByStaff(me, cs.id, providerId);
  if (r.ok) return void (await sendText(c.waId, L(lang, r.already ? T.asAlready : T.asDone, { number: r.number, provider: r.provider })));
  const msg = r.reason === "not_allowed" ? T.notAllowed : r.reason === "has_provider" ? T.asHasProvider : r.reason === "not_enabled" ? T.asNotEnabled : r.reason === "no_case" ? T.gone : null;
  await sendText(c.waId, msg ? L(lang, msg) : L(lang, T.asFailed, { why: r.detail ?? r.reason }));
}
