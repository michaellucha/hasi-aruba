/**
 * Hasi's WhatsApp bot: receives Meta payloads from the front door (in-process), logs each
 * message once, and moves the person through the right flow.
 */
import { pool, platformSettingsTable, db } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "../../logger";
import { notifyAdmin } from "../../notify";
import { markRead, sendButtons, sendText } from "../cloudApi";
import { normalizeWaId } from "../config";
import { messageText, replyId, type WaInboundMessage, type WaPayload } from "../frontDoor";
import { customerRequestsFor, saveState, setLanguage, touchInbound, type Contact, type BotState } from "./contacts";
import { handleIntake, startIntake } from "./intake";
import { handleProvider, sendProviderMenu } from "./provider";
import { handleQuoteTap } from "./quotes";
import { handleChat } from "./chat";
import { handleJobs } from "./jobs";
import { handleStatementTap } from "../statements";
import { guessLang, t, type Lang } from "./messages";

const STATUS_LABELS: Record<string, { en: string; es: string }> = {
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

/** Update delivery receipts and handle every message in one Meta payload. */
export async function handleHasiPayload(payload: WaPayload): Promise<void> {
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
        await handleMessage(m, profile);
      }
    }
  }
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

async function handleMessage(m: WaInboundMessage, profileName: string | null): Promise<void> {
  const waId = normalizeWaId(m.from);
  // Log once: Meta retries a webhook until it is acknowledged, so the same wamid can arrive twice.
  const inserted = await pool.query(
    `INSERT INTO wa_messages (wamid, wa_id, direction, msg_type, body, status)
     VALUES ($1, $2, 'in', $3, $4, 'received')
     ON CONFLICT (wamid) DO NOTHING RETURNING id`,
    [m.id, waId, m.type, logBody(m)],
  );
  if (inserted.rowCount === 0) return;

  const contact = await touchInbound(waId, profileName);
  markRead(m.id).catch(() => {});
  try {
    await dispatch(contact, m);
  } catch (err) {
    logger.error({ err, waId: "…" + waId.slice(-4) }, "WhatsApp bot: handling failed");
    await sendText(waId, t(contact.language, "fallback.not_understood")).catch(() => {});
  }
}

async function resetState(c: Contact, extra: BotState = {}): Promise<void> {
  const state: BotState = { langSet: c.state.langSet, ...extra };
  c.state = state;
  await saveState(c.waId, state);
}

async function askLanguage(c: Contact): Promise<void> {
  await saveState(c.waId, { ...c.state, flow: "lang" });
  await sendButtons(c.waId, `${t("en", "lang.ask")}\n${t("es", "lang.ask").split("\n")[1]}`, [
    { id: "lang:en", title: t("en", "lang.btn_en") },
    { id: "lang:es", title: t("es", "lang.btn_es") },
  ]);
}

export async function sendMainMenu(c: Contact): Promise<void> {
  await resetState(c, { flow: "menu" });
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
    const label = STATUS_LABELS[r.status]?.[c.language] ?? r.status;
    return `• ${r.requestNumber} · ${r.title} · ${label}\n  ${base}/status/${r.statusToken}`;
  }).join("\n");
  await sendText(c.waId, t(c.language, "mine.list", { lines }));
}

async function askForPerson(c: Contact, text: string): Promise<void> {
  await sendText(c.waId, t(c.language, "help.body"));
  await notifyAdmin({
    eventKey: `whatsapp:help:${c.waId}:${new Date().toISOString().slice(0, 13)}`,
    title: "WhatsApp: someone asked for a person",
    body: `A WhatsApp contact (…${c.waId.slice(-4)}) asked to talk to a person.${text ? " Their last message is in the WhatsApp log." : ""}`,
    linkPath: "/admin",
  }).catch(() => {});
}

const HELP_WORDS = new Set(["help", "ayuda", "agent", "person", "persona", "human"]);
const START_WORDS = new Set(["hasi", "start", "inicio", "hi", "hello", "hola", "bon dia", "bon tardi", "bon nochi"]);
const CANCEL_WORDS = new Set(["cancel", "cancelar", "stop"]);

async function dispatch(c: Contact, m: WaInboundMessage): Promise<void> {
  const text = messageText(m).trim();
  const lower = text.toLowerCase();
  const rid = replyId(m);
  const flow = c.state.flow;

  // The person picked "Home repairs" in the front door's menu.
  if (rid.startsWith("route:")) {
    await resetState(c);
    if (!c.state.langSet) return askLanguage(c);
    return c.providerId ? sendProviderMenu(c) : sendMainMenu(c);
  }

  if (rid === "lang:en" || rid === "lang:es") {
    const lang: Lang = rid === "lang:es" ? "es" : "en";
    await setLanguage(c.waId, lang);
    c.language = lang;
    c.state = { ...c.state, langSet: true };
    await saveState(c.waId, c.state);
    return c.providerId ? sendProviderMenu(c) : sendMainMenu(c);
  }

  // First contact: guess the language from the words, otherwise ask.
  // A button tap (e.g. on a job alert) keeps the stored language and carries on.
  if (!c.state.langSet) {
    const guess = guessLang(text);
    if (!guess && !rid) return askLanguage(c);
    if (guess) {
      await setLanguage(c.waId, guess);
      c.language = guess;
    }
    c.state = { ...c.state, langSet: true };
    await saveState(c.waId, c.state);
    if (flow !== "intake" && !rid) return c.providerId ? sendProviderMenu(c) : sendMainMenu(c);
  }

  if (!rid && HELP_WORDS.has(lower)) return askForPerson(c, text);
  if (!rid && CANCEL_WORDS.has(lower) && flow === "intake") {
    await resetState(c);
    return void sendText(c.waId, t(c.language, "intake.cancelled"));
  }
  if (!rid && START_WORDS.has(lower) && flow !== "intake") return c.providerId ? sendProviderMenu(c) : sendMainMenu(c);

  // Providers: alerts, open jobs, quotes, inspections, declines.
  if (c.providerId && flow !== "intake" && (await handleProvider({ contact: c, lang: c.language, text, rid }))) return;

  // Customers: compare and choose quotes (cq:/cs:/cy: buttons and list rows).
  if (/^(cq|cs|cy):/.test(rid) && (await handleQuoteTap(c, rid))) return;

  // Monthly statement: show it again, or "I've paid".
  if (rid.startsWith("st:") && (await handleStatementTap(c, rid))) return;

  // Booking and completion (provider: propose time / mark done; customer: confirm visit / job).
  if (flow !== "intake" && (await handleJobs(c, text, rid))) return;

  // Job chat: "Read it" / "Which job?" taps.
  if (rid.startsWith("chat:") && (await handleChat(c, m, text, rid))) return;

  if (rid === "menu:new") return startIntake(c);
  if (rid === "menu:mine") return sendMyRequests(c);
  if (rid === "menu:help") return askForPerson(c, "");

  if (flow === "intake") return handleIntake({ contact: c, lang: c.language, text, rid, msg: m });

  // Free text, photos and voice notes from people with an open job go into that job's chat.
  if (!rid && (await handleChat(c, m, text, ""))) return;

  if (m.type === "unsupported" || m.type === "sticker" || m.type === "contacts") {
    return void sendText(c.waId, t(c.language, "fallback.unsupported"));
  }
  // Later phases (quotes to customers, chat relay) hook in here.
  return c.providerId ? sendProviderMenu(c) : sendMainMenu(c);
}
