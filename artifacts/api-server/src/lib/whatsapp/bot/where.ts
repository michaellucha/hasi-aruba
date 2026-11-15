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

const ASKS_ES = /\b(esperar|espero|esperando|cuanto (tiempo|tarda|tardan|demora|demoran|falta)|cuando (viene|vienen|llega|llegan|me|van|va|sera)|quien (me |nos )?(va|viene|ayuda|atiende|lo hace)|que (hago|sigue|pasa|debo|tengo que hacer)|y ahora|ahora que|algun[ao]? (noticia|novedad|respuesta)|como va|nadie (me )?(responde|contesta|ayuda|viene|ha)|no me (ayud\w*|respond\w*|contest\w*)|ya (viene|vienen|respondieron|hay)|sigo esperando|todavia)\b/;
const ASKS_EN = /\b(do i (have|need) to wait|how long|when (will|is|are|do|does)|who (is|will|s) (coming|going|helping|doing)|who will help|what (now|next|happens|do i do|should i do)|any (news|update|updates)|still waiting|nobody|no one|is anyone|didn t help|did not help)\b/;
const ASKS_PAP = /\b(warda|spera|sperando|cuanto tempo|ki ora|ki dia|ken ta (bin|yuda|haci)|kico (awor|mi mester haci|ta pasa)|awor kico|tin (noticia|contesta)|ainda|niun hende)\b/;

/** A short question about waiting, timing or who helps (not a description of something to repair). */
export function asksWhatNow(text: string): boolean {
  const s = strip(text).replace(/[’']/g, " ").replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  if (!s || s.split(" ").length > 20 || describesRepair(text)) return false;
  return ASKS_ES.test(s) || ASKS_EN.test(s) || ASKS_PAP.test(s);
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
