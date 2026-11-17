/**
 * Customer intake on WhatsApp, made for everyone including older customers: four steps.
 *   1. What's the problem?  (typed, a photo with a caption, or a voice message)
 *   2. Which area?          (one list)
 *   3. Urgent or not?       (two buttons)
 *   4. Check and send       (Send / Change something)
 * The category is guessed by Hasi Assist from their words (General handyman when it can't), the name
 * comes from the WhatsApp profile, an inspection visit is allowed, AC jobs start at 1 unit, and no
 * email is asked: updates come on WhatsApp. Submitted through POST /api/requests like the website.
 */
import { GREETING_START } from "./jobs";
import { db, pool, serviceCategoriesTable, arubaAreasTable, platformSettingsTable } from "@workspace/db";
import { and, asc, eq } from "drizzle-orm";
import { logger } from "../../logger";
import { logAudit } from "../../audit";
import { sendButtons, sendList, sendText, downloadMedia, type ListRow } from "../cloudApi";
import { callApi, uploadRequestMedia } from "../internalApi";
import type { WaInboundMessage } from "../frontDoor";
import { saveState, type Contact, type BotState } from "./contacts";
import { categoryShortName, dbName, siteLang, t, type Lang } from "./messages";
import { guessCategory, MAX_VOICE_BYTES, tidyVoiceText, transcribeVoice } from "./assist";
import { normalizeWaId as normalizeFrom } from "../config";
import { langParam } from "./util";
import { ensureAccount } from "./account";
import { CATEGORY_HINTS } from "../../serviceCategories";

const AC_CATEGORY_ID = "cat-003"; // same rule as POST /api/requests: AC jobs need a unit count
const GENERAL_CATEGORY_ID = "cat-000"; // when Hasi Assist can't tell
const PAGE = 9; // 9 choices + "More…" fits WhatsApp's 10-row list
const MAX_MEDIA = 10;
const MAX_VOICE_PER_DAY = 15;

export type IntakeData = {
  categoryId?: string; categoryName?: string;
  areaId?: string; areaName?: string;
  description?: string;
  uploadTokenIds?: string[];
  timing?: "urgent" | "week";
  /** Set while the person changes one thing from the summary: go back to the summary after it. */
  changing?: boolean;
  /** A photo arrived without words: we asked for the words once. */
  askedAfterPhoto?: boolean;
  submittingAt?: number;
  /** The voice message as first transcribed, before the spelling clean-up (kept for the Hasi team). */
  voiceRaw?: string;
  /** The customer picked the type of work themselves: keep it. */
  categoryManual?: boolean;
  /** When "What's the problem?" was last asked (no repeat within 2 minutes). */
  askedAt?: number;
};

type Ctx = { contact: Contact; lang: Lang; text: string; rid: string; msg: WaInboundMessage };

async function setStep(c: Contact, step: string, data: IntakeData): Promise<void> {
  const state: BotState = { ...c.state, flow: "intake", step, data: data as Record<string, unknown> };
  c.state = state;
  await saveState(c.waId, state);
}

async function publicUrl(): Promise<string> {
  const [s] = await db.select({ url: platformSettingsTable.hasiPublicUrl }).from(platformSettingsTable)
    .where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => []);
  return (s?.url ?? "https://hasiaruba.com").replace(/\/+$/, "");
}

async function activeCategories() {
  return db.select().from(serviceCategoriesTable)
    .where(eq(serviceCategoriesTable.isActive, true))
    .orderBy(asc(serviceCategoriesTable.sortOrder), asc(serviceCategoriesTable.name));
}

async function categoryRows(lang: Lang): Promise<ListRow[]> {
  // Short list names from Hasi Design (≤24 characters); the full name goes underneath when different.
  return (await activeCategories()).map((r) => {
    const full = dbName(lang, r.name, r.nameEs);
    const short = categoryShortName(lang, r.id, r.name, r.nameEs);
    return { id: `cat:${r.id}`, title: short, ...(short.toLowerCase() !== full.toLowerCase() ? { description: full } : {}) };
  });
}

async function areaRows(lang: Lang): Promise<ListRow[]> {
  const rows = await db.select().from(arubaAreasTable)
    .where(eq(arubaAreasTable.isActive, true))
    .orderBy(asc(arubaAreasTable.name));
  return rows.map((r) => ({ id: `area:${r.id}`, title: dbName(lang, r.name, r.nameEs) }));
}

function plain(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** The active area whose name matches what they typed, or null. */
async function areaByName(text: string): Promise<string | null> {
  const typed = plain(text);
  const count = typed.split(" ").length;
  if (!typed || count > 25) return null;
  const rows = await db.select().from(arubaAreasTable).where(eq(arubaAreasTable.isActive, true));
  if (count <= 4) {
    const hit = rows.find((r) => [r.name, r.nameEs].some((n) => n && plain(n) === typed))
      ?? rows.find((r) => [r.name, r.nameEs].some((n) => n && typed.length >= 4 && plain(n).split(" ").includes(typed)));
    if (hit) return hit.id;
  }
  // A place name inside a sentence ("santa cruz, pariba di e misa"): the longest name that is in it.
  // Names of several places in one row ("Eagle Beach / Manchebo") count by each part.
  let best: { id: string; len: number } | null = null;
  const found = new Set<string>();
  for (const r of rows) {
    for (const n of [r.name, r.nameEs]) {
      for (const part of (n ?? "").split("/")) {
        const p = plain(part);
        if (p.length >= 5 && ` ${typed} `.includes(` ${p} `)) {
          found.add(r.id);
          if (!best || p.length > best.len) best = { id: r.id, len: p.length };
        }
      }
    }
  }
  // Two places in one sentence ("el trabajo es en Noord, yo vivo en Oranjestad"): ask.
  return found.size === 1 ? best?.id ?? null : null;
}

async function sendPagedList(waId: string, lang: Lang, body: string, all: ListRow[], page: number, morePrefix: string) {
  const start = page * PAGE;
  const rows = [...all.slice(start, start + PAGE)];
  if (start + PAGE < all.length) rows.push({ id: `${morePrefix}:${page + 1}`, title: t(lang, "intake.more") });
  else if (page > 0 && all.length > PAGE) rows.push({ id: `${morePrefix}:0`, title: t(lang, "intake.more") });
  await sendList(waId, body, t(lang, "intake.list_button"), [{ rows }], { header: "Hasi Aruba" });
}

/** Greeting and filler words; a message made only of these does not describe a problem. */
const FILLER = new Set([
  "hi", "hello", "hey", "good", "morning", "afternoon", "evening", "i", "need", "help", "please", "thanks", "thank", "you",
  "anyone", "there", "someone", "is", "a", "an", "the", "with", "my", "me", "problem", "ok", "okay", "yes", "no",
  "how", "are", "doing", "what", "who", "this", "that", "night", "day", "fine", "kon", "bai", "ki", "nan", "esaki", "ken", "como", "estas", "quien", "es",
  "hola", "buenos", "buenas", "dias", "días", "tardes", "noches", "necesito", "ayuda", "por", "favor", "gracias", "alguien",
  "hay", "con", "un", "una", "tengo", "problema", "si", "sí",
  "sir", "madam", "señor", "señora", "shon", "bon", "dia", "tardi", "nochi", "danki", "masha", "mashá", "hopi", "tabon", "oke",
  "hala", "halo", "bondia", "bontardi", "bonochi", "yudami", "mi", "tin", "mester", "yuda", "ku", "bo", "por", "fabor", "ta", "e",
]);

/** Repair words in Papiamento, English, Spanish and Dutch: a message with one of them describes a job. */
// Whole words (so "acá", "portal", "awaiting" or "cerca" do not count) and word stems (any ending).
const REPAIR_WORDS = ["ac", "a/c", "aire", "agua", "water", "awa", "core", "kore", "drip", "tap", "lek", "wc", "luz", "light", "power",
  "roof", "dak", "wall", "door", "porta", "window", "lock", "slot", "tile", "floor", "piso", "pool", "fix", "laba", "oven", "solar",
  "gate", "sink", "pipe", "tubo", "paint", "mold", "moho", "daña", "roto", "kibra", "kapot", "stuck", "fence"];
const REPAIR_STEMS = ["airco", "aircon", "frig", "nevera", "koelkast", "refri", "leak", "gotea", "toilet", "baño", "bano", "ducha",
  "shower", "fregadero", "lababo", "kraan", "plumb", "plomer", "electric", "stroom", "corriente", "socket", "enchufe", "breaker",
  "techo", "pinta", "muraya", "pared", "puerta", "bentana", "ventana", "cerradura", "tegel", "vloer", "garden", "hardin", "jardin",
  "piscina", "limpi", "clean", "termite", "plaga", "pest", "cucaracha", "broken", "drecha", "repair", "repara", "install", "instala",
  "washing", "lavadora", "fogon", "estufa", "heater", "boiler", "porton", "humedad", "dripping"];
const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const REPAIR_RE = new RegExp(
  `(?:^|[^\\p{L}])(?:(?:${REPAIR_WORDS.map(esc).join("|")})(?![\\p{L}])|(?:${REPAIR_STEMS.map(esc).join("|")}))`, "iu");

/** Questions about an existing request ("any news?"), not a new problem. */
const STATUS_RE = /(?:^|[^\p{L}])(news|update|status|my request|solicitud|pedido|noticia|website|web)(?:[^\p{L}]|$)/iu;

/** True when the words name something to repair (used to start a job from a message on its own). */
export function describesRepair(text: string): boolean {
  return REPAIR_RE.test(text);
}

/** The words that say something about the problem (greetings and fillers removed). */
export function problemWords(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !FILLER.has(w));
}

const askProblem = async (c: Contact): Promise<void> => {
  // One button for people who would rather talk to someone; typing the problem works as well.
  await sendButtons(c.waId, t(c.language, "intake.ask_problem"), [{ id: "menu:help", title: t(c.language, "menu.btn_help") }]);
};
const askArea = async (c: Contact) => sendPagedList(c.waId, c.language, t(c.language, "intake.ask_area"), await areaRows(c.language), 0, "areapage");
const askCategory = async (c: Contact) => sendPagedList(c.waId, c.language, t(c.language, "intake.ask_category"), await categoryRows(c.language), 0, "catpage");
const askUrgency = (c: Contact, hint = false) => sendButtons(c.waId, `${hint ? `${t(c.language, "intake.hint_urgency")}\n\n` : ""}${t(c.language, "intake.ask_urgency")}`, [
  { id: "urg:yes", title: t(c.language, "intake.btn_urgent") },
  { id: "urg:no", title: t(c.language, "intake.btn_not_urgent") },
]);

export async function startIntake(c: Contact): Promise<void> {
  await setStep(c, "problem", { askedAt: Date.now() });
  await askProblem(c);
}

/** Start a new job from a message they already sent (their problem, a photo or a voice message). */
export async function startIntakeWith(c: Contact, msg: WaInboundMessage, text: string): Promise<void> {
  await setStep(c, "problem", {});
  await handleIntake({ contact: c, lang: c.language, text, rid: "", msg });
}

/** Save a photo or video; "none" when the message has no picture. */
async function takeMedia(msg: WaInboundMessage, data: IntakeData): Promise<"saved" | "failed" | "none" | "full"> {
  const media = msg.type === "image" ? msg.image : msg.type === "video" ? msg.video : undefined;
  if (!media?.id) return "none";
  const tokens = data.uploadTokenIds ?? [];
  if (tokens.length >= MAX_MEDIA) return "full";
  const file = await downloadMedia(media.id);
  if (!file) return "failed";
  const ext = (file.mimeType.split("/")[1] ?? "bin").split(";")[0];
  const tokenId = await uploadRequestMedia(file.bytes, file.mimeType, `whatsapp-${msg.id.slice(-8)}.${ext}`).catch((err) => {
    logger.warn({ err: String(err) }, "WhatsApp intake: media upload failed");
    return null;
  });
  if (!tokenId) return "failed";
  data.uploadTokenIds = [...tokens, tokenId];
  return "saved";
}

/** A voice message as text: the text, "too_long", or "failed". */
async function takeVoice(msg: WaInboundMessage, lang: Lang): Promise<string | "too_long" | "failed" | "limit" | "none"> {
  if (msg.type !== "audio" || !msg.audio?.id) return "none";
  const file = await downloadMedia(msg.audio.id);
  if (!file) return "failed";
  if (file.bytes.length > MAX_VOICE_BYTES) return "too_long";
  // A daily cap per number keeps the transcription cost bounded.
  const today = await pool.query(
    "SELECT count(*)::int AS n FROM wa_messages WHERE wa_id = $1 AND direction = 'in' AND msg_type = 'audio' AND created_at > now() - interval '24 hours'",
    [normalizeFrom(msg.from)],
  ).catch(() => ({ rows: [{ n: 0 }] }));
  if (Number(today.rows[0]?.n ?? 0) > MAX_VOICE_PER_DAY) return "limit";
  return (await transcribeVoice(file.bytes, file.mimeType, lang)) ?? "failed";
}

/** Hasi Assist's category, else General handyman, else the first active category. */
async function chooseCategory(c: Contact, d: IntakeData): Promise<void> {
  const cats = await activeCategories();
  // What each category covers goes with its name (Handyman now includes painting, tiling, carpentry…).
  const guessed = await guessCategory(d.description ?? "", cats.map((x) => ({ id: x.id, name: CATEGORY_HINTS[x.id] ? `${x.name} (${CATEGORY_HINTS[x.id]})` : x.name })));
  const cat = cats.find((x) => x.id === guessed) ?? cats.find((x) => x.id === GENERAL_CATEGORY_ID) ?? cats[0];
  if (!cat) return;
  d.categoryId = cat.id;
  d.categoryName = categoryShortName(c.language, cat.id, cat.name, cat.nameEs);
}

async function sendSummary(c: Contact, d: IntakeData) {
  const photos = (d.uploadTokenIds ?? []).length;
  const body = t(c.language, "intake.summary_simple", {
    category: d.categoryName ?? "", area: d.areaName ?? "",
    timing: t(c.language, d.timing === "urgent" ? "intake.btn_urgent" : "intake.timing_week"),
    description: (d.description ?? "").slice(0, 400),
    photos: photos ? `${t(c.language, "intake.summary_photos", { count: photos })}\n` : "",
    termsUrl: `${await publicUrl()}/terms${langParam(c.language)}`,
  });
  await sendButtons(c.waId, body, [
    { id: "confirm:send", title: t(c.language, "intake.btn_send") },
    { id: "confirm:change", title: t(c.language, "intake.btn_change") },
  ]);
}

/** After a step: back to the summary when they were changing one thing, otherwise the next step. */
async function afterProblem(c: Contact, d: IntakeData) {
  if (d.changing) {
    if (!d.categoryManual) await chooseCategory(c, d); // new words can mean another type of work
    d.changing = false;
    await setStep(c, "confirm", d);
    return sendSummary(c, d);
  }
  await setStep(c, "area", d);
  return askArea(c);
}

const GREETING_RE = /^(?:(?:bon dia|bon tardi|bon nochi|hola|buenos d[ií]as|buen d[ií]a|buenas tardes|buenas noches|buenas|hello|hi|hey|good morning|good afternoon|good evening|saludos|danki|gracias|thanks|por fabor|por favor|please|con ta|kon ta)\b[\s,!.]*(?:mi yu|mi amigo|mi amiga|amigo|amiga|se[ñn]ora?|shon|dushi|hasi|mi hermano)?[\s,!.]*)+/i;
// "Ami ta Andres", "me llamo Rosa": an introduction (any case for the first words; a capital name).
const INTRO_RE = /^(?:[Aa]mi ta|[Mm]i ta|[Mm]i nomber ta|[Mm]e llamo|[Ss]oy|[Mm]i nombre es|[Mm]y name is|I am|I'm|[Tt]his is)\s+\p{Lu}/u;

/** The job title providers see: the first sentence that says something about the problem (not "Bon dia mi yu"). */
export function titleFrom(d: IntakeData): string {
  const sentences = (d.description ?? "").split(/[.!?\n]+/).map((x) => x.trim().replace(GREETING_RE, "").trim()).filter(Boolean);
  const first = sentences.find((x) => x.length >= 8 && !INTRO_RE.test(x)) ?? "";
  const base = first.length >= 8 ? first : `${d.categoryName ?? "Repair"} – ${d.areaName ?? "Aruba"}`;
  return base.length > 80 ? base.slice(0, 79).trimEnd() + "…" : base;
}

/** The same job from this number in the last 15 minutes (a Send that went through despite an error). */
async function recentSameRequest(c: Contact, d: IntakeData): Promise<{ id: string; requestNumber: string; statusToken: string } | null> {
  const r = await pool.query(
    `SELECT id, request_number, status_token FROM customer_requests
     WHERE whatsapp = $1 AND description = $2 AND area_id = $3 AND status <> 'cancelled' AND created_at > now() - interval '15 minutes'
     ORDER BY created_at DESC LIMIT 1`,
    [`+${c.waId}`, d.description ?? "", d.areaId ?? ""],
  ).catch(() => ({ rows: [] as Record<string, string>[] }));
  const x = r.rows[0] as { id: string; request_number: string; status_token: string } | undefined;
  return x ? { id: x.id, requestNumber: x.request_number, statusToken: x.status_token } : null;
}

/** Mark the request as this number's (WhatsApp ownership), clear the flow and confirm. */
async function finishSubmit(c: Contact, requestId: string, requestNumber: string, statusUrl: string, voiceRaw?: string): Promise<void> {
  await logAudit({
    actor: "whatsapp", actorRole: "system", action: "submit_request_whatsapp", entityType: "request",
    entityId: requestId, description: `Request ${requestNumber} submitted through WhatsApp`,
  }).catch(() => {});
  // The voice message word for word, before the spelling clean-up, for the Hasi team (audit log).
  if (voiceRaw) {
    await logAudit({
      actor: "whatsapp", actorRole: "system", action: "whatsapp_voice_original", entityType: "request",
      entityId: requestId, description: `Voice message as transcribed: ${voiceRaw.slice(0, 1500)}`,
    }).catch(() => {});
  }
  const state: BotState = { langSet: c.state.langSet };
  c.state = state;
  await saveState(c.waId, state);
  // Their account is this WhatsApp number: this request (and earlier ones from this number) go into it.
  await ensureAccount(c);
  // The link opens in the language they use here.
  const link = statusUrl && !statusUrl.includes("?") ? `${statusUrl}${langParam(c.language)}` : statusUrl;
  await sendText(c.waId, t(c.language, "intake.sent", { requestNumber, statusUrl: link }));
}

async function submit(c: Contact, d: IntakeData): Promise<void> {
  // A Send after an error: the first one may have gone through. Never make the same job twice.
  const already = await recentSameRequest(c, d);
  if (already) return finishSubmit(c, already.id, already.requestNumber, `${await publicUrl()}/status/${already.statusToken}`, d.voiceRaw);

  const profile = (c.profileName ?? "").trim();
  const fullName = profile.length >= 2 && profile.length <= 80 ? profile : t(c.language, "intake.customer_fallback_name");
  const res = await callApi<{ requestNumber?: string; requestId?: string; statusUrl?: string; error?: string }>("POST", "/requests", {
    body: {
      fullName,
      whatsapp: `+${c.waId}`,
      // No email on WhatsApp: the API accepts this only from the bot (updates go to WhatsApp).
      categoryId: d.categoryId,
      areaId: d.areaId,
      title: titleFrom(d),
      description: d.description,
      isUrgent: d.timing === "urgent",
      isFlexibleDate: false,
      inspectionAccepted: true,
      preferredLanguage: siteLang(c.language),
      timingType: "standard",
      uploadTokenIds: d.uploadTokenIds ?? [],
      ...(d.categoryId === AC_CATEGORY_ID ? { numAcUnits: 1 } : {}),
    },
  }).catch((err) => ({ ok: false, status: 0, data: { error: String(err) } as { requestNumber?: string; requestId?: string; statusUrl?: string; error?: string } }));
  if (!res.ok || !res.data.requestNumber) {
    logger.error({ status: res.status, error: res.data.error }, "WhatsApp intake: request submission failed");
    const made = await recentSameRequest(c, d);
    if (made) return finishSubmit(c, made.id, made.requestNumber, `${await publicUrl()}/status/${made.statusToken}`, d.voiceRaw);
    await setStep(c, "confirm", d);
    await sendButtons(c.waId, t(c.language, "intake.failed"), [
      { id: "confirm:send", title: t(c.language, "intake.btn_send") },
      { id: "confirm:cancel", title: t(c.language, "intake.btn_cancel") },
    ]);
    return;
  }
  // Mark where the request came from (the website and WhatsApp share POST /api/requests).
  await finishSubmit(c, res.data.requestId ?? res.data.requestNumber, res.data.requestNumber, res.data.statusUrl ?? "", d.voiceRaw);
}

/**
 * Typed answers people use instead of tapping, mapped to the button ids. Older people answer in a
 * sentence ("si urgente pls, ta hasi calor"), so the yes or no word may stand anywhere in a short answer.
 */
export function typedChoice(step: string, text: string): string {
  const s = plain(text);
  const words = s.split(" ").filter(Boolean);
  if (!s || words.length > 14) return "";
  const has = (...w: string[]) => w.some((x) => (x.includes(" ") ? ` ${s} `.includes(` ${x} `) : words.includes(x)));
  const asks = /\?/.test(text);
  // "mi no sa", "no estoy seguro", "depende": not a yes or a no, at any step.
  const unsure = has("no sa", "no se", "not sure", "unsure", "no ta sigur", "no estoy seguro", "no estoy segura", "depende", "depends");
  if (step === "urgency") {
    // Unsure, a question, or "si" meaning "if" ("si e no por bin awe"): ask again with the hint.
    if (asks || unsure) return "";
    const yesWords = words.filter((w, i) => !(w === "si" && /^(e|bo|nan|mi|el|ella|ellos|usted|tu|no)$/.test(words[i + 1] ?? "")));
    const yesText = yesWords.join(" ");
    // "hoy no puedo, mejor mañana": a "no" after a yes word makes it unclear.
    if (words[0] !== "no" && words.slice(1).includes("no")) return "";
    if (words[0] === "no" || has("no urgente", "not urgent", "no ta urgente", "siman", "semana", "week", "no hurry", "sin prisa", "sin purei")) return "urg:no";
    const hasYes = (...w: string[]) => w.some((x) => (x.includes(" ") ? ` ${yesText} `.includes(` ${x} `) : yesWords.includes(x)));
    if (s === "y" || hasYes("si", "yes", "urgent", "urgente", "hoy", "awe", "today", "awor mes", "awor aki", "ahora mismo", "right now", "mesora", "rapido", "lihe", "pronto", "asap", "emergencia", "emergency")) return "urg:yes";
  }
  if (step === "confirm") {
    // Only a yes at the start of the answer sends: not a greeting ("bon nochi"), not a question
    // ("listo?"), not "ok un momento" / "esta bien, una pregunta" / "si y tambien … otro".
    if (asks || unsure || words.length > 8 || words[0] === "no" || GREETING_START.test(s)
      || has("cambia", "cambiar", "change", "pero", "but", "cancel", "cancela", "cancelar", "warda", "espera", "wait",
        "pregunta", "question", "momento", "moment", "rato", "otro", "otra", "another", "tambien", "also")) return "";
    const first = words[0], two = words.slice(0, 2).join(" ");
    if (["send", "yes", "ok", "okay", "si", "enviar", "envia", "envialo", "manda", "mande", "confirm", "confirmar", "confirmo", "bon", "correcto", "correct", "dale", "listo", "tabon", "oke"].includes(first)
      || ["mand e", "ta bon", "esta bien"].includes(two)) return "confirm:send";
  }
  return "";
}

/** Handle one message while the person is in the intake flow. */
export async function handleIntake(ctx: Ctx): Promise<void> {
  const { contact: c, lang, text, msg } = ctx;
  const step = c.state.step ?? "problem";
  const rid = ctx.rid || typedChoice(step, text);
  const d: IntakeData = { ...((c.state.data ?? {}) as IntakeData) };

  // A photo can arrive at any step: keep it for the job.
  const media = await takeMedia(msg, d);
  if (media === "failed") return void sendText(c.waId, t(lang, "intake.photo_failed"));
  const caption = (msg.image?.caption ?? msg.video?.caption ?? "").trim();
  if ((media === "saved" || media === "full") && !(step === "problem" && caption.length >= 3)) {
    if (step === "problem" && !d.askedAfterPhoto) {
      d.askedAfterPhoto = true;
      await setStep(c, step, d);
      return void sendText(c.waId, t(lang, "intake.ask_problem_after_photo"));
    }
    await setStep(c, step, d);
    return void sendText(c.waId, t(lang, "intake.photo_ok"));
  }

  switch (step) {
    case "problem": {
      // A voice message, a photo caption, or typed words.
      const voice = await takeVoice(msg, lang);
      if (voice === "too_long") return void sendText(c.waId, t(lang, "intake.voice_too_long"));
      if (voice === "limit") return void sendText(c.waId, t(lang, "intake.voice_limit"));
      if (voice === "failed") return void sendText(c.waId, t(lang, "intake.voice_failed"));
      let words = voice !== "none" ? voice : caption.length >= 3 ? caption : rid ? "" : text.trim();
      if (voice !== "none") words = `🎤 ${await tidyVoiceText(voice, lang)}`;
      // "Any news about my request?" is not a new problem.
      if (voice === "none" && !describesRepair(words) && STATUS_RE.test(words)) {
        return void sendText(c.waId, t(lang, "mine.none"));
      }
      if (words.length < 3 || (voice === "none" && problemWords(words).length === 0)) {
        // "hello?" or "thanks" while we wait: ask again, but not twice in a row within 2 minutes.
        if (Date.now() - Number(d.askedAt ?? 0) < 2 * 60_000) return;
        d.askedAt = Date.now();
        await setStep(c, "problem", d);
        return askProblem(c);
      }
      d.description = words.slice(0, 2000);
      // The words as first transcribed, for the Hasi team; typed text replaces an earlier voice note.
      if (voice !== "none") d.voiceRaw = voice;
      else delete d.voiceRaw;
      return afterProblem(c, d);
    }
    case "area": {
      if (rid.startsWith("areapage:")) {
        return sendPagedList(c.waId, lang, t(lang, "intake.ask_area"), await areaRows(lang), Number(rid.slice(9)) || 0, "areapage");
      }
      if (rid.startsWith("area:")) {
        const [area] = await db.select().from(arubaAreasTable)
          .where(and(eq(arubaAreasTable.id, rid.slice(5)), eq(arubaAreasTable.isActive, true))).limit(1);
        if (area) {
          d.areaId = area.id;
          d.areaName = dbName(lang, area.name, area.nameEs);
          if (d.changing) {
            d.changing = false;
            await setStep(c, "confirm", d);
            return sendSummary(c, d);
          }
          await setStep(c, "urgency", d);
          return void askUrgency(c);
        }
      }
      // A typed place name ("Noord", "san nicolas") picks that area.
      if (!rid && text.trim()) {
        const typed = await areaByName(text);
        if (typed) {
          // Directions that came with the place ("… pariba di e misa") stay with the job.
          if (plain(text).split(" ").length > 4) {
            d.description = `${d.description ?? ""}\n${text.trim()}`.trim().slice(0, 2000);
            c.state = { ...c.state, data: d as Record<string, unknown> };
          }
          return handleIntake({ ...ctx, rid: `area:${typed}`, text: "" });
        }
      }
      // More words about the problem while we wait for the area: keep them.
      if (!rid && text.trim().length >= 3) d.description = `${d.description ?? ""}\n${text.trim()}`.trim().slice(0, 2000);
      await setStep(c, "area", d);
      return askArea(c);
    }
    case "urgency": {
      if (rid === "urg:yes" || rid === "urg:no") {
        d.timing = rid === "urg:yes" ? "urgent" : "week";
        await chooseCategory(c, d);
        await setStep(c, "confirm", d);
        return sendSummary(c, d);
      }
      // Words that are neither yes nor no: ask again and say how to answer.
      return void askUrgency(c, !rid && text.trim().length > 0);
    }
    case "category": {
      // Only from "Change something" → "Type of work".
      if (rid.startsWith("catpage:")) {
        return sendPagedList(c.waId, lang, t(lang, "intake.ask_category"), await categoryRows(lang), Number(rid.slice(8)) || 0, "catpage");
      }
      if (rid.startsWith("cat:")) {
        const [cat] = await db.select().from(serviceCategoriesTable)
          .where(and(eq(serviceCategoriesTable.id, rid.slice(4)), eq(serviceCategoriesTable.isActive, true))).limit(1);
        if (cat) {
          d.categoryId = cat.id;
          d.categoryName = categoryShortName(lang, cat.id, cat.name, cat.nameEs);
          d.categoryManual = true;
          d.changing = false;
          await setStep(c, "confirm", d);
          return sendSummary(c, d);
        }
      }
      return askCategory(c);
    }
    case "change": {
      if (rid === "chg:problem") { d.changing = true; await setStep(c, "problem", d); return askProblem(c); }
      if (rid === "chg:area") { d.changing = true; await setStep(c, "area", d); return askArea(c); }
      if (rid === "chg:type") { d.changing = true; await setStep(c, "category", d); return askCategory(c); }
      await setStep(c, "confirm", d);
      return sendSummary(c, d);
    }
    case "submitting": {
      // A second tap while sending is ignored; a send interrupted (e.g. by a restart) is offered again.
      if (Date.now() - Number(d.submittingAt ?? 0) < 2 * 60_000) return;
      await setStep(c, "confirm", d);
      return sendSummary(c, d);
    }
    case "confirm": {
      if (rid === "confirm:send") {
        await setStep(c, "submitting", { ...d, submittingAt: Date.now() });
        return submit(c, d);
      }
      if (rid === "confirm:change") {
        await setStep(c, "change", d);
        return void sendButtons(c.waId, t(lang, "intake.ask_change"), [
          { id: "chg:problem", title: t(lang, "intake.btn_change_problem") },
          { id: "chg:area", title: t(lang, "intake.btn_change_area") },
          { id: "chg:type", title: t(lang, "intake.btn_change_type") },
        ]);
      }
      if (rid === "confirm:cancel") {
        const state: BotState = { langSet: c.state.langSet };
        c.state = state;
        await saveState(c.waId, state);
        return void sendText(c.waId, t(lang, "intake.cancelled"));
      }
      // Words that are not a clear yes: the summary is still above, so only say how to send it.
      if (!rid && text.trim()) return void sendText(c.waId, t(lang, "intake.hint_confirm"));
      return sendSummary(c, d);
    }
    default:
      return startIntake(c);
  }
}
