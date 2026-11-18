/**
 * Hasi's WhatsApp bot: receives Meta payloads from the front door (in-process), logs each
 * message once, and moves the person through the right flow.
 */
import { pool, platformSettingsTable, db, customerRequestsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "../../logger";
import { logAudit } from "../../audit";
import { notifyAdmin } from "../../notify";
import { markRead, sendButtons, sendText } from "../cloudApi";
import { menuLangOfLabel, normalizeWaId, whatsappConfig } from "../config";
import { messageText, replyId, type WaInboundMessage, type WaPayload } from "../frontDoor";
import { customerRequestsFor, ownedRequestIds, requestLinkCode, saveState, setLanguage, touchInbound, type Contact, type BotState } from "./contacts";
import { describesRepair, handleIntake, problemWords, startIntake, startIntakeWith } from "./intake";
import { handleProvider, sendProviderMenu } from "./provider";
import { handleQuoteTap } from "./quotes";
import { handleChat } from "./chat";
import { answerOpenCard, handleJobs } from "./jobs";
import { handleStatementTap } from "../statements";
import { asLang, guessLang, pick, t, type Lang } from "./messages";
import { STATUS_LABELS_PAP } from "./messages.pap";
import { answerWhatNow, asksWhatNow, wantsPerson } from "./where";
import { langParam } from "./util";
import { ensureAccount, handleAccount, isVerifyMessage, sendAccountLink } from "./account";
import { handleDirect } from "./direct";
import { handleStaff, handleStaffCode, isStaffCodeMessage } from "./staff";
import { verifiedStaffForWa } from "../../orgStaffWhatsapp";

const STATUS_LABELS: Record<string, { en: string; es: string; pap?: string }> = {
  received: { en: "received", es: "recibida" },
  under_review: { en: "under review", es: "en revisión" },
  providers_contacted: { en: "providers contacted", es: "proveedores contactados" },
  responses_received: { en: "quotes coming in", es: "llegando cotizaciones" },
  options_available: { en: "quotes ready", es: "cotizaciones listas" },
  looking_for_more_providers: { en: "finding more providers", es: "buscando más proveedores" },
  provider_selected: { en: "provider chosen", es: "proveedor elegido" },
  inspection_scheduled: { en: "inspection booked", es: "inspección programada" },
  inspection_completed: { en: "inspection done", es: "inspección hecha" },
  work_in_progress: { en: "work in progress", es: "trabajo en progreso" },
  completion_pending: { en: "waiting for your confirmation", es: "esperando tu confirmación" },
  issue_reported: { en: "issue reported", es: "problema reportado" },
};

/**
 * Update delivery receipts and handle every message in one Meta payload. `forget`: a message in it was
 * handled by the Lucha staff flow, so the front door keeps no copy of the payload (events.md
 * ai.staff_exchange: Hasi keeps no copy of a staff member's question).
 */
export async function handleHasiPayload(payload: WaPayload): Promise<{ forget: boolean }> {
  let forget = false;
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      for (const st of value.statuses ?? []) {
        if (!st.id || !st.status) continue;
        await pool.query(
          `UPDATE wa_messages SET status = $2, error = COALESCE($3, error)
           WHERE wamid = $1 AND direction = 'out'
             AND NOT (status = 'read' AND $2 IN ('sent', 'delivered'))`,
          [st.id, st.status, st.errors?.length ? JSON.stringify(st.errors).slice(0, 400) : null],
        );
      }
      for (const m of value.messages ?? []) {
        const profile = (value.contacts ?? []).find((c) => c.wa_id === m.from)?.profile?.name ?? null;
        if (await handleMessage(m, profile)) forget = true;
      }
    }
  }
  return { forget };
}

/** Did (or would) this message go to the Lucha staff flow? Same order as `dispatch`. */
async function isStaffFlowMessage(m: WaInboundMessage, waId: string): Promise<boolean> {
  if (m.type === "reaction") return false;
  if (!replyId(m) && isStaffCodeMessage(messageText(m).trim())) return true;
  return (await verifiedStaffForWa(waId).catch(() => [])).length > 0;
}

function logBody(m: WaInboundMessage): string {
  const text = messageText(m);
  if (text) return text.slice(0, 2000);
  if (m.type === "image") return `[image] ${m.image?.caption ?? ""}`.trim();
  if (m.type === "video") return `[video] ${m.video?.caption ?? ""}`.trim();
  if (m.type === "document") return `[document] ${m.document?.filename ?? ""}`.trim();
  if (m.type === "audio") return "[voice note]";
  if (m.type === "location") return "[location]";
  return `[${m.type}]`;
}

/** An unfinished handling attempt older than this is taken over by a retried delivery. */
// Longer than the bot's slowest handling (its outbound timeouts add up past 90 s), so a second
// process (deploy overlap) never takes over a handling that is still running.
export const INBOUND_CLAIM_MS = 180_000;

/** A retried delivery arrived while an earlier attempt may still be handling the message. */
export class InboundBusyError extends Error {}

/** Handles one message once; true when the Lucha staff flow handled it. */
async function handleMessage(m: WaInboundMessage, profileName: string | null): Promise<boolean> {
  const waId = normalizeWaId(m.from);
  // Meta and the front door retry a delivery until it succeeds, so the same wamid can arrive again.
  // Handle it once: a new message is claimed on insert; a repeat is handled only when an earlier
  // attempt never finished (the server stopped mid-way) and its claim has expired.
  const inserted = await pool.query(
    `INSERT INTO wa_messages (wamid, wa_id, direction, msg_type, body, status, claimed_at)
     VALUES ($1, $2, 'in', $3, $4, 'received', now())
     ON CONFLICT (wamid) DO NOTHING RETURNING id`,
    [m.id, waId, m.type, logBody(m)],
  );
  if (inserted.rowCount === 0) {
    const retry = await pool.query(
      `UPDATE wa_messages SET claimed_at = now()
       WHERE wamid = $1 AND direction = 'in' AND handled_at IS NULL
         -- Rows without a claim were written by an older version (e.g. during a deploy), which
         -- handled messages without marking them: never handle those again.
         AND claimed_at IS NOT NULL AND claimed_at < now() - make_interval(secs => $2)
       RETURNING id`,
      [m.id, INBOUND_CLAIM_MS / 1000],
    );
    if (retry.rowCount === 0) {
      const open = await pool.query(
        "SELECT 1 FROM wa_messages WHERE wamid = $1 AND direction = 'in' AND handled_at IS NULL AND claimed_at IS NOT NULL", [m.id]);
      // Still being handled by an earlier attempt: fail this delivery so the queue tries again later.
      if ((open.rowCount ?? 0) > 0) throw new InboundBusyError(`message ${m.id} is still being handled`);
      // Already handled (a repeated delivery): still tell the front door whether it was a staff message.
      return isStaffFlowMessage(m, waId);
    }
    logger.warn({ waId: "…" + waId.slice(-4) }, "WhatsApp bot: handling a message again after an unfinished attempt");
  }

  const contact = await touchInbound(waId, profileName);
  markRead(m.id).catch(() => {});
  const seen = { staffFlow: false };
  try {
    await dispatch(contact, m, seen);
  } catch (err) {
    logger.error({ err, waId: "…" + waId.slice(-4) }, "WhatsApp bot: handling failed");
    await sendText(waId, t(contact.language, "fallback.not_understood")).catch(() => {});
  }
  await pool.query("UPDATE wa_messages SET handled_at = now() WHERE wamid = $1 AND direction = 'in'", [m.id]);
  return seen.staffFlow;
}

/** Timestamp (ms) of the message being handled; see sendMainMenu. */
let menuMsgTs = 0;

/** Messages waiting in the front door for this person (released to Hasi right after a menu tap). */
async function waitingMessages(waId: string): Promise<WaInboundMessage[]> {
  const r = await pool.query("SELECT payload FROM wa_router_held WHERE wa_id = $1 ORDER BY created_at", [waId]).catch(() => ({ rows: [] }));
  const out: WaInboundMessage[] = [];
  for (const row of r.rows as { payload: string }[]) {
    try {
      const p = JSON.parse(row.payload) as WaPayload;
      for (const e of p.entry ?? []) for (const ch of e.changes ?? []) out.push(...(ch.value?.messages ?? []));
    } catch { /* not a payload we can read */ }
  }
  return out;
}

/** A photo, video or voice message: something a new job can start from. */
function isJobMedia(m: WaInboundMessage): boolean {
  return m.type === "audio" || m.type === "image" || m.type === "video";
}

/** Words that describe a problem (not "hi" or "ok"): a new job can start from them. */
function looksLikeProblem(text: string): boolean {
  // Only a message that names something to repair starts a job by itself ("mi airco ta core awa",
  // "Hola, necesito ayuda con mi aire"). "Hello how are you", "Who is this?" or "any news?" do not.
  return describesRepair(text) && problemWords(text).length > 0;
}

async function linkRequest(c: Contact, requestNumber: string, code: string): Promise<void> {
  const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.requestNumber, requestNumber)).limit(1);
  if (!req || requestLinkCode(req.id) !== code) return void sendText(c.waId, t(c.language, "link.bad"));
  await logAudit({
    actor: `whatsapp:${c.waId}`, actorRole: "customer", action: "whatsapp_link_request", entityType: "request",
    entityId: req.id, description: `Request ${req.requestNumber} linked to a WhatsApp number (…${c.waId.slice(-4)})`,
  });
  // Someone who chose Papiamento keeps it (the website request itself is English or Spanish).
  const lang: Lang = c.state.langSet && c.language === "pap" ? "pap" : asLang(req.preferredLanguage);
  await setLanguage(c.waId, lang);
  c.language = lang;
  c.state = { langSet: true };
  await saveState(c.waId, c.state);
  // The linked request joins this number's account (unless it already belongs to one).
  await ensureAccount(c);
  await sendText(c.waId, t(lang, "link.done", { requestNumber: req.requestNumber }));
}

async function hasOpenConversation(c: Contact): Promise<boolean> {
  const owned = await ownedRequestIds(c.waId);
  if (owned.length) {
    const r = await pool.query(
      `SELECT 1 FROM job_conversations WHERE conversation_side = 'customer' AND conversation_status = 'active' AND request_id = ANY($1) LIMIT 1`, [owned]);
    if (r.rowCount) return true;
  }
  if (!c.providerId) return false;
  const p = await pool.query(
    `SELECT 1 FROM job_conversation_participants p JOIN job_conversations jc ON jc.id = p.conversation_id
     WHERE p.participant_type = 'provider' AND p.user_id = $1 AND p.removed_at IS NULL
       AND jc.conversation_side = 'provider' AND jc.conversation_status = 'active' LIMIT 1`, [c.providerId]);
  return (p.rowCount ?? 0) > 0;
}

async function resetState(c: Contact, extra: BotState = {}): Promise<void> {
  const state: BotState = { langSet: c.state.langSet, ...extra };
  c.state = state;
  await saveState(c.waId, state);
}

async function askLanguage(c: Contact): Promise<void> {
  c.state = { ...c.state, flow: "lang" };
  await saveState(c.waId, c.state);
  await sendButtons(c.waId, t(guessLang(c.profileName ?? "") ?? "pap", "lang.ask"), [
    { id: "lang:pap", title: t("pap", "lang.btn_pap") },
    { id: "lang:en", title: t("en", "lang.btn_en") },
    { id: "lang:es", title: t("es", "lang.btn_es") },
  ]);
}

export async function sendMainMenu(c: Contact): Promise<void> {
  // Someone with no jobs yet goes straight to "What's the problem?" (one step less, easier for everyone).
  if (!c.providerId && (await customerRequestsFor(c.waId, 1)).length === 0) {
    const started = Number(c.state.data?.["startedAt"] ?? 0);
    if (c.state.flow === "intake" && c.state.step === "problem" && Date.now() - started < 60_000) return;
    await startIntake(c);
    // auto: started by the bot, not by "New request"; an open job chat goes first (see dispatch).
    c.state = { ...c.state, data: { ...(c.state.data ?? {}), startedAt: Date.now(), auto: true } };
    return saveState(c.waId, c.state);
  }
  // Several messages in a row (e.g. released by the front door) get one menu, not one each.
  // Messages that were waiting (sent before the menu went out) don't get a menu each.
  const last = Number(c.state.data?.["menuAt"] ?? 0);
  if (c.state.flow === "menu" && menuMsgTs > 0 && menuMsgTs <= last && Date.now() - last < 60_000) return;
  await resetState(c, { flow: "menu", data: { menuAt: Date.now() } });
  await sendButtons(c.waId, t(c.language, "menu.body"), [
    { id: "menu:new", title: t(c.language, "menu.btn_new") },
    { id: "menu:mine", title: t(c.language, "menu.btn_mine") },
    { id: "menu:help", title: t(c.language, "menu.btn_help") },
  ]);
}

async function publicUrl(): Promise<string> {
  const [s] = await db.select({ url: platformSettingsTable.hasiPublicUrl }).from(platformSettingsTable)
    .where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => []);
  return (s?.url ?? "https://hasiaruba.com").replace(/\/+$/, "");
}

async function sendMyRequests(c: Contact): Promise<void> {
  const list = await customerRequestsFor(c.waId, 5);
  if (list.length === 0) {
    await sendText(c.waId, t(c.language, "mine.none"));
    return sendMainMenu(c);
  }
  const base = await publicUrl();
  const lines = list.map((r) => {
    const label = STATUS_LABELS[r.status] ? pick(c.language, { ...STATUS_LABELS[r.status], pap: STATUS_LABELS_PAP[r.status] }) : r.status;
    return `• ${r.requestNumber} · ${r.title} · ${label}\n  ${base}/status/${r.statusToken}${langParam(c.language)}`;
  }).join("\n");
  await sendText(c.waId, t(c.language, "mine.list", { lines }));
  // And the way to see them all on the website: their account, opened with a one-time link.
  await sendAccountLink(c).catch(() => false);
}

async function askForPerson(c: Contact, text: string, m?: WaInboundMessage): Promise<void> {
  // With an open request or job, their next message goes into that job's chat, which Hasi staff
  // read and answer in the admin messaging hub (the answer comes back here on WhatsApp).
  if (await hasOpenConversation(c)) {
    await resetState(c, { flow: "help_msg" });
    return void sendText(c.waId, t(c.language, "help.ask_message"));
  }
  // In the middle of describing a job: keep it, say how they reach a person, and ask the open question again.
  if (c.state.flow === "intake" && !c.providerId) {
    await sendText(c.waId, t(c.language, "help.in_intake"));
    if (m && c.state.step && c.state.step !== "problem") {
      await handleIntake({ contact: c, lang: c.language, text: "", rid: "", msg: { ...m, type: "text", text: { body: "" } } });
    }
    return;
  }
  await sendText(c.waId, t(c.language, "help.body"));
  await notifyAdmin({
    eventKey: `whatsapp:help:${c.waId}:${new Date().toISOString().slice(0, 13)}`,
    title: "WhatsApp: someone asked for a person",
    body: `A WhatsApp contact (…${c.waId.slice(-4)}) asked to talk to a person.${text ? " Their last message is in the WhatsApp log." : ""}`,
    linkPath: "/admin",
  }).catch(() => {});
}

const LANG_WORDS: Record<string, Lang> = {
  papiamento: "pap", papiamentu: "pap", "na papiamento": "pap", english: "en", ingles: "en", "inglés": "en",
  "español": "es", espanol: "es", spanish: "es", "en español": "es",
};
// Spellings people type in Aruba (Hasi Design, pap-aruba-theory-review.md): with and without spaces or accents.
const HELP_WORDS = new Set(["help", "ayuda", "agent", "person", "persona", "human", "yudami", "yuda", "mi mester yuda", "yuda mi"]);
const START_WORDS = new Set(["hasi", "start", "inicio", "hi", "hello", "hola", "bon dia", "bon tardi", "bon nochi", "bondia", "bontardi", "bonochi", "bon nochi?",
  "hala", "halo", "hello?", "hola?", "hi?"]);
const CANCEL_RE = /^(cancel|cancelar|cancela|stop|kanselá|kansela)\b/i;
const THANKS_RE = /^(gracias|thanks|thank you|thx|danki|danki bo|masha danki|mashá danki|hopi danki|ok|okay|oki|oke|ta bon|tabon|perfect|perfecto|great|👍|🙏|🙂|😊)[.! ]*$/i;

async function dispatch(c: Contact, m: WaInboundMessage, seen: { staffFlow: boolean }): Promise<void> {
  const text = messageText(m).trim();
  const lower = text.toLowerCase();
  const rid = replyId(m);
  let flow = c.state.flow;

  // A 👍 or other reaction on one of our messages needs no answer.
  if (m.type === "reaction") return;

  // Lucha staff (slice D): "Hasi: staff CODE" proves a listed staff phone from any number; a verified
  // staff number then gets only the staff flow, before every customer or provider flow.
  if (!rid && isStaffCodeMessage(text)) { seen.staffFlow = true; return handleStaffCode(c, text); }
  // "Hasi: verify CODE" (a provider connecting this number) comes before the staff flow: a Lucha manager who
  // is also a Hasi provider connects their WhatsApp from the same phone (Michael, 18 Nov).
  if (!rid && isVerifyMessage(text) && (await handleAccount(c, text))) return;
  const staff = await verifiedStaffForWa(c.waId);
  if (staff.length > 0) { seen.staffFlow = true; return handleStaff(c, staff, m, text, rid); }

  // "Hasi: link HA-1234 ABCD1234" from the status page: this number may now follow that request.
  const link = /\blink\s+([A-Z]{1,4}-\d+)\s+([A-F0-9]{8})\b/i.exec(text);
  if (link) return linkRequest(c, link[1].toUpperCase(), link[2].toUpperCase());

  // "Hasi: verify CODE" (a provider proving this number) works in any step, like the link above.
  if (!rid && isVerifyMessage(text) && (await handleAccount(c, text))) return;

  // "account" / "mi cuenta": the one-time link to their account; "connect CODE": connect this
  // number to their email account. Not while a job step waits for an answer.
  // (Also in the middle of a new request: "mi cuenta" is answered and the request carries on.)
  if (!rid && (!flow || ["menu", "lang", "provider_menu", "intake"].includes(flow)) && (await handleAccount(c, text))) return;

  menuMsgTs = Number(m.timestamp ?? 0) * 1000;

  // Typing a language name switches to it (e.g. someone who started in English but speaks Papiamento).
  const langWord = LANG_WORDS[lower.replace(/[.!¡?¿]+/g, "").trim()];
  // Not in the middle of a job step (proposing a time, a price, a chat reply): there the word is an answer.
  if (!rid && langWord && (!flow || ["menu", "intake", "lang", "provider_menu"].includes(flow))) {
    await setLanguage(c.waId, langWord);
    c.language = langWord;
    // Ask the current question again, now in the new language.
    c.state = { ...c.state, langSet: true, data: { ...(c.state.data ?? {}), askedAt: 0 } };
    await saveState(c.waId, c.state);
    if (flow === "intake") return handleIntake({ contact: c, lang: langWord, text: "", rid: "", msg: { ...m, type: "text", text: { body: "" } } });
    return c.providerId ? sendProviderMenu(c) : sendMainMenu(c);
  }

  // "New problem" under a chat confirmation: the photo or voice message they sent starts a new job.
  if (rid === "chat:newjob" || rid.startsWith("chat:newjob:")) {
    // Only customers start jobs; a provider keeps their own menu and flow.
    if (c.providerId) return sendProviderMenu(c);
    const kept = (c.state.data?.["chatMsgs"] as Record<string, WaInboundMessage> | undefined) ?? {};
    const last = kept[rid.slice("chat:newjob:".length)] ?? Object.values(kept).pop();
    c.state = { ...c.state, data: {} };
    if (last && !c.providerId) return startIntakeWith(c, last, messageText(last).trim());
    return startIntake(c);
  }

  // "Show me" on a link template (review, the anti-bypass question, completion reminder): the link.
  const go = /^go:(\/(?:confirm|review|anti-bypass|status)\/[A-Za-z0-9_-]{8,128})$/.exec(rid);
  if (go) return void sendText(c.waId, t(c.language, "cust.link_open", { link: `${await publicUrl()}${go[1]}` }));

  // The person picked "Home repairs" in the front door's menu.
  if (rid.startsWith("route:")) {
    await resetState(c);
    // What they sent before choosing arrives right after this tap (the front door releases it next).
    const waiting = await waitingMessages(c.waId);
    if (!c.state.langSet) {
      // What they wrote first ("Hola", "Bon dia"), else the language of the menu label they tapped.
      const guess = waiting.map((w) => guessLang(messageText(w))).find((g) => g) ?? menuLangOfLabel(whatsappConfig().services, text);
      if (guess) {
        await setLanguage(c.waId, guess);
        c.language = guess;
        c.state = { ...c.state, langSet: true };
        await saveState(c.waId, c.state);
      }
    }
    // Their waiting message already describes the problem: it starts the job, no menu first.
    const startsJob = !c.providerId && waiting.some((w) => isJobMedia(w) || looksLikeProblem(messageText(w)));
    if (!c.state.langSet) return askLanguage(c);
    if (startsJob) return;
    return c.providerId ? sendProviderMenu(c) : sendMainMenu(c);
  }

  if (rid === "lang:en" || rid === "lang:es" || rid === "lang:pap") {
    const lang: Lang = asLang(rid.slice(5));
    await setLanguage(c.waId, lang);
    c.language = lang;
    const pending = c.state.data?.["pendingMsg"] as WaInboundMessage | undefined;
    c.state = { ...c.state, langSet: true, data: {} };
    await saveState(c.waId, c.state);
    // What they wrote or said before choosing the language becomes their job.
    if (pending && !c.providerId) return startIntakeWith(c, pending, messageText(pending).trim());
    return c.providerId ? sendProviderMenu(c) : sendMainMenu(c);
  }

  // First contact: guess the language from the words, otherwise ask.
  // A button tap (e.g. on a job alert) keeps the stored language and carries on.
  if (!c.state.langSet) {
    const guess = guessLang(text);
    const pending = c.state.data?.["pendingMsg"] as WaInboundMessage | undefined;
    const jobLike = !c.providerId && (isJobMedia(m) || looksLikeProblem(text)) && !(await hasOpenConversation(c));
    if (!guess && !rid && flow !== "lang") {
      // Ask once, and keep their problem (words, photo or voice message) for after the answer.
      if (jobLike) c.state = { ...c.state, data: { ...(c.state.data ?? {}), pendingMsg: m } };
      return askLanguage(c);
    }
    if (!guess && !rid && flow === "lang" && jobLike && !pending) {
      // Their problem came after the question (e.g. released by the front door): keep it and wait.
      c.state = { ...c.state, data: { ...(c.state.data ?? {}), pendingMsg: m } };
      return saveState(c.waId, c.state);
    }
    if (!guess && !rid && flow === "lang" && pending) {
      // They keep typing instead of tapping: carry on in English with everything they wrote.
      c.state = { ...c.state, langSet: true, data: {} };
      await saveState(c.waId, c.state);
      await startIntakeWith(c, pending, messageText(pending).trim());
      return handleIntake({ contact: c, lang: c.language, text, rid: "", msg: m });
    }
    // Ask once; if they keep typing instead of tapping, carry on in English.
    if (guess) {
      await setLanguage(c.waId, guess);
      c.language = guess;
    }
    c.state = { ...c.state, langSet: true };
    await saveState(c.waId, c.state);
    if (flow !== "intake" && !rid && !jobLike) {
      return c.providerId ? sendProviderMenu(c) : sendMainMenu(c);
    }
  }

  // A job the bot started on its own ("Hello" → "What's the problem?") gives way to an open job chat.
  if (flow === "intake" && c.state.step === "problem" && c.state.data?.["auto"] && !c.state.data?.["description"] && !rid && (await hasOpenConversation(c))) {
    await resetState(c);
    flow = undefined;
  }

  if (!rid && (HELP_WORDS.has(lower) || wantsPerson(text))) return askForPerson(c, text, m);
  // Only a short "cancel" message cancels (not a sentence that happens to start with the word).
  if (!rid && CANCEL_RE.test(lower) && lower.split(/\s+/).length <= 3 && flow && !["menu", "provider_menu", "lang"].includes(flow)) {
    await resetState(c);
    return void sendText(c.waId, t(c.language, "intake.cancelled"));
  }
  // "Do I have to wait?", "Who will help me?", "Hola?": say where their request stands and what
  // happens next. A real question still goes to the Hasi team in the request's chat (further down).
  const answered = !rid && !c.providerId && (!flow || flow === "menu") && asksWhatNow(text) && (await answerWhatNow(c));
  if (!rid && START_WORDS.has(lower) && flow !== "intake") {
    if (answered) return;
    return c.providerId ? sendProviderMenu(c) : sendMainMenu(c);
  }
  // "ok" / "thanks" in an open job chat is a real message for the other side; otherwise a short reply.
  if (!rid && THANKS_RE.test(text) && flow !== "intake" && flow !== "help_msg" && !(await hasOpenConversation(c))) {
    return void sendText(c.waId, t(c.language, "fallback.thanks"));
  }

  // "Talk to a person": the next message goes to the Hasi team in the job chat.
  if (flow === "help_msg" && !rid) {
    await resetState(c);
    if (await handleChat(c, m, text, "", { hasiOnly: true })) return;
  }

  // Providers: Hasi Direct assignments (accept, start, photos, problem, finish).
  if (c.providerId && flow !== "intake" && (await handleDirect({ contact: c, lang: c.language, text, rid, msg: m }))) return;

  // Providers: alerts, open jobs, quotes, inspections, declines.
  if (c.providerId && flow !== "intake" && (await handleProvider({ contact: c, lang: c.language, text, rid }))) return;

  // Customers: compare and choose quotes (cq:/cs:/cy: buttons and list rows).
  if (/^(cq|cs|cy):/.test(rid) && (await handleQuoteTap(c, rid))) return;

  // Monthly statement: show it again, or "I've paid".
  if (rid.startsWith("st:") && (await handleStatementTap(c, rid))) return;

  // Booking and completion (provider: propose time / mark done; customer: confirm visit / job).
  // A tap on a job card works even while a new job is being described.
  if ((flow !== "intake" || rid) && (await handleJobs(c, text, rid))) return;

  // Job chat: "Read it" / "Which job?" taps.
  if (rid.startsWith("chat:") && (await handleChat(c, m, text, rid))) return;

  if (rid === "menu:new") return startIntake(c);
  if (rid === "menu:mine") return sendMyRequests(c);
  if (rid === "menu:help") return askForPerson(c, "", m);

  if (flow === "intake") return handleIntake({ contact: c, lang: c.language, text, rid, msg: m });

  // A typed "yes" while a visit or the "is this what you paid?" card waits is the answer to that
  // card (older customers type instead of tapping), not a chat message for the provider.
  if (!rid && (!flow || flow === "menu") && !c.providerId && (await answerOpenCard(c, text))) return;

  // Free text, photos and voice notes from people with an open job go into that job's chat.
  if (!rid && (await handleChat(c, m, text, ""))) return;
  if (answered) return;

  // Customers often just write or say the problem: start a new job with it, no menu first.
  if (!c.providerId && !rid && (isJobMedia(m) || looksLikeProblem(text))) return startIntakeWith(c, m, text);

  // Things the bot can't read (voice notes outside a job chat, locations, stickers, contacts):
  // say so at most every 10 minutes instead of resending the menu.
  if (!["text", "interactive", "button", "image", "video"].includes(m.type)) {
    const lastAt = Number(c.state.data?.["unsupportedAt"] ?? 0);
    if (Date.now() - lastAt < 10 * 60_000) return;
    c.state = { ...c.state, data: { ...(c.state.data ?? {}), unsupportedAt: Date.now() } };
    await saveState(c.waId, c.state);
    return void sendText(c.waId, t(c.language, "fallback.unsupported"));
  }
  return c.providerId ? sendProviderMenu(c) : sendMainMenu(c);
}
