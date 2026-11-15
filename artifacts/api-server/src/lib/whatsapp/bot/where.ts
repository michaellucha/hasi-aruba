/**
 * "Do I have to wait?", "Who will help me?", "Any news?": a customer with an open request gets a
 * straight answer about where it stands and what happens next. The message still goes to the
 * Hasi team in the request's chat afterwards, so a person can follow up.
 */
import { pool } from "@workspace/db";
import { sendButtons, sendText } from "../cloudApi";
import { customerRequestsFor, saveState, type Contact } from "./contacts";
import { describesRepair } from "./intake";
import { t, type MessageKey } from "./messages";
import { langParam, publicUrl } from "./util";

const strip = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// Each pattern needs the waiting or my-request sense. Single everyday words ("espero" = I hope,
// "todavía", "how long", "nobody") are not enough: "Espero que puedas venir mañana" and
// "How long is the warranty?" are ordinary chat for the provider or the Hasi team.
const ASKS_ES = [
  /\b(tengo|tenemos|debo) que esperar\b/, /\bhay que esperar( (algo|mucho|mas|tanto)( tiempo)?)?$/, /\bsigo esperando\b/, /\bllevo .{0,20}esperando\b/, /\bhasta cuando\b/,
  /\bcuanto (tiempo )?((tengo|hay) que |debo )?(esperar|tarda|tardan|demora|demoran|falta)\b/,
  /\bcuando (me |nos )?(llaman|llama|vienen|viene|llegan|contestan|responden|avisan|empiezan|van a (venir|llamar|llegar|contestar|responder|empezar)|va a (venir|llamar|llegar|empezar))\b/,
  /\bquien (me |nos )(va|viene|ayuda|atiende|llama)\b/, /\bquien (viene|va a venir|lo va a hacer)\b/,
  /\b(me|nos) van a (llamar|contestar|responder|escribir|avisar|ayudar|atender|contactar)\b(?! del?\b)/,
  /\bcuando (me |nos )?(mandan|envian|dan|llegan) (los |el )?precios?\b/, /\bhay (novedad|novedades|noticias)\b/,
  /\b(me|nos) olvidaron\b/, /\bsigue en pie\b/,
  /^(hola |buenas )?(hay )?alguien( ahi| aqui| alli)?$/,
  /\bnadie (me |nos )?(responde|contesta|ayuda|atiende|viene|vino|llama|llamo|ha (venido|respondido|contestado|llamado))\b/,
  /\bno (me|nos) (han )?(ayud|respond|contest|llam|atend)\w*/,
  /\b(que paso|que pasa|como va|que hay|y) (con |de )?(mi|la|el) (solicitud|pedido|trabajo|reparacion|arreglo)\b/,
  /\bestado de (mi|la) (solicitud|pedido)\b/, /^(estado|status)$/,
  /\balgun[ao]? (noticia|novedad|respuesta)\b/,
  /^(y )?ahora que( hago| sigue)?$/, /^que sigue( ahora)?$/, /^(y )?que hago ahora$/,
];
const ASKS_EN = [
  /\bdo i (have|need) to wait\b/, /\bstill waiting\b/,
  /\bhow long (do i|will it|does it|will this|until|till|before|to wait|is the wait)\b/,
  /\bwhen (will|is|are) (someone|somebody|anyone|they|you|he|she|the provider|a provider|the technician) (come|coming|call|contact|arrive|reply|answer|be here|going to)\b/,
  /\bwho (is|will|s) (coming|helping|going to help)\b/, /\bwho will (help|come|call)\b/,
  /\bis (someone|somebody|anyone|anybody) (coming|going to (come|help|call))\b/, /\b(someone|somebody|anyone|anybody) there$/,
  /\bwhen (will|do) i get (the |my |a )?(prices?|quotes?)\b/, /\bany progress\b/,
  /\b(has|did) (anyone|someone|somebody|anybody) (looked at|look at|seen|see|get|got|received) my (request|message)\b/,
  /\bwhat (s|is) (happening|going on|up) with\b/, /\b(what about|any news on|update on|status of) (my|the) (request|job|repair|order)\b/,
  /^(and )?my (request|job|order)$/, /^status$/, /\bany (news|update|updates)\b/,
  /^what (now|next)$/, /\bwhat happens (now|next)\b/, /\bwhat (do|should) i do (now|next)\b/, /\bwhat s next\b/,
  /\b(nobody|no one) (has |is |have )?(answered|answering|replied|replying|responded|called|came|come|helped|helping|contacted)\b/,
  /\b(didn t|did not|haven t|have not) (help|helped|answer|answered|reply|replied)\b/,
];
const ASKS_PAP = [
  /\b(tin cu|mester|ta) (warda|spera)\b/, /\b(sperando|wardando)\b/, /\bcuanto tempo\b/,
  /^(kon|con) ta ba[iy]( cu (mi|e) (trabou|pedido))?$/,
  /\bta bin (un )?(hende|tecnico)\b(?! di\b)/, /\bkiko ta pasa (cu|ku) (mi|e) (pedido|trabou)\b/, /\bainda no tin (hende|contesta)\b/, /\bki ora .{0,12}ta bin\b/, /\bken (lo|ta|por) (yuda|bin|haci)\b/,
  /\b(ningun|niun) hende (no )?a (contesta|yuda|bin|yama)\b/, /\btin (noticia|contesta)\b/, /^(kico|kiko|kiku) awor$/, /^awor (kico|kiko|kiku)$/, /\b(kico|kiko|kiku) (mi )?(mester|tin cu|por) haci\b/,
];
/** "Hello?", "Hola?": someone checking whether anybody is there. */
const ANYONE_RE = /^(hello|hi|hey|hola|halo|alo|buenas)\s*\?+$/i;

const PERSON_RE = /\b(papia|combersa|habla|hablar|hablo|talk|speak|chat|chatear|praat)\b.{0,30}\b(hende|persona|alguien|someone|somebody|person|human|humano|agente|agent|operador|operator|ekipo|equipo|team)\b/;

const TEAM_RE = /\b(human|humano|agente|agent|operador|operator|ekipo|equipo|team|bo ekipo|tu equipo|your team)\b/;
const WISH_RE = /\b(kier|ker|kiero|quiero|quisiera|kisas|want|wanna|would like|can i|could i|may i|puedo|podria|por fabor|por favor|please|pls|necesito|need|mester|deseo|kon mi por|unda mi por)\b/;

/** "Mi kier papia cu un hende", "quiero hablar con una persona", "can I talk to someone": asking for a person. */
export function wantsPerson(text: string): boolean {
  const s = strip(text).replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  // A wish ("mi kier", "quiero", "can I", "por favor"), not a story ("el técnico habló con alguien").
  if (!s || s.split(" ").length > 15 || !PERSON_RE.test(s)) return false;
  // A wish ("mi kier", "quiero", "can I"), or a short request for Hasi's people ("talk to a human",
  // "hablar con un agente", "papia cu bo ekipo"): those words are not used in a story about the job.
  return WISH_RE.test(s) || (s.split(" ").length <= 6 && TEAM_RE.test(s));
}

/** A short question about waiting, who helps, or what happened to their request (not ordinary chat, not a repair). */
export function asksWhatNow(text: string): boolean {
  if (ANYONE_RE.test(text.trim())) return true;
  const s = strip(text).replace(/[’']/g, " ").replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  if (!s || s.split(" ").length > 20 || describesRepair(text)) return false;
  return [...ASKS_ES, ...ASKS_EN, ...ASKS_PAP].some((re) => re.test(s));
}

const KEY: Record<string, MessageKey> = {
  received: "where.finding", request_received: "where.finding", under_review: "where.finding",
  providers_contacted: "where.finding", responses_received: "where.finding", looking_for_more_providers: "where.finding",
  options_available: "where.prices",
  provider_selected: "where.chosen", inspection_scheduled: "where.chosen",
  inspection_completed: "where.final_price",
  work_in_progress: "where.working",
  completion_pending: "where.confirm",
  issue_reported: "where.issue",
};

/** Not more than once in this many ms: a second question right after gets the Hasi team, not a repeat. */
const REPEAT_MS = 45_000;

/** Answer for the newest open request. False when there is none (or it was answered a moment ago). */
export async function answerWhatNow(c: Contact): Promise<boolean> {
  const last = Number(c.state.data?.["whereAt"] ?? 0);
  if (Date.now() - last < REPEAT_MS) return false;
  const [req] = await customerRequestsFor(c.waId, 1);
  const key = req ? KEY[req.status] : undefined;
  if (!req || !key) return false;

  const lang = c.language;
  const r = await pool.query(
    `SELECT j.id, p.display_name FROM jobs j JOIN provider_profiles p ON p.id = j.provider_id
     WHERE j.request_id = $1 AND j.status <> 'cancelled' ORDER BY j.created_at DESC LIMIT 1`, [req.id],
  ).catch(() => ({ rows: [] as { id: string; display_name: string }[] }));
  const job = r.rows[0] as { id: string; display_name: string } | undefined;
  const body = t(lang, key, { ref: req.requestNumber, provider: job?.display_name || t(lang, "where.your_provider") });
  const link = t(lang, "where.link", { link: `${await publicUrl()}/status/${req.statusToken}${langParam(lang)}` });

  c.state = { ...c.state, data: { ...(c.state.data ?? {}), whereAt: Date.now() } };
  await saveState(c.waId, c.state);

  if (key === "where.prices") {
    await sendButtons(c.waId, body, [{ id: `cq:list:${req.id}`, title: t(lang, "where.btn_prices") }]);
  } else if (key === "where.confirm" && job) {
    await sendButtons(c.waId, body, [{ id: `cd:card:${job.id}`, title: t(lang, "where.btn_confirm") }]);
  } else {
    await sendText(c.waId, `${body}\n\n${link}`);
  }
  return true;
}
