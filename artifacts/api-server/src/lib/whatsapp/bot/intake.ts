/**
 * Customer intake on WhatsApp: the same request the website form creates, asked one question
 * at a time with buttons and lists, then submitted through POST /api/requests.
 */
import { db, serviceCategoriesTable, arubaAreasTable, platformSettingsTable } from "@workspace/db";
import { and, asc, eq } from "drizzle-orm";
import { logger } from "../../logger";
import { logAudit } from "../../audit";
import { sendButtons, sendList, sendText, downloadMedia, type ListRow } from "../cloudApi";
import { callApi, uploadRequestMedia } from "../internalApi";
import type { WaInboundMessage } from "../frontDoor";
import { saveState, type Contact, type BotState } from "./contacts";
import { CATEGORY_LIST_NAMES, t, type Lang } from "./messages";

const AC_CATEGORY_ID = "cat-003"; // same rule as POST /api/requests
const PAGE = 9; // 9 choices + "More…" fits WhatsApp's 10-row list
const MAX_MEDIA = 10;

export type IntakeData = {
  categoryId?: string; categoryName?: string;
  areaId?: string; areaName?: string;
  numAcUnits?: number;
  description?: string;
  uploadTokenIds?: string[];
  timing?: "urgent" | "week" | "flex";
  inspectionAccepted?: boolean;
  fullName?: string;
  email?: string;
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

async function categories(lang: Lang): Promise<ListRow[]> {
  const rows = await db.select().from(serviceCategoriesTable)
    .where(eq(serviceCategoriesTable.isActive, true))
    .orderBy(asc(serviceCategoriesTable.sortOrder), asc(serviceCategoriesTable.name));
  // Short list names from Hasi Design (≤24 characters); the full name goes underneath when different.
  return rows.map((r) => {
    const full = lang === "es" ? r.nameEs : r.name;
    const short = CATEGORY_LIST_NAMES[r.id]?.[lang] ?? full;
    return { id: `cat:${r.id}`, title: short, ...(short !== full ? { description: full } : {}) };
  });
}

async function areas(lang: Lang): Promise<ListRow[]> {
  const rows = await db.select().from(arubaAreasTable)
    .where(eq(arubaAreasTable.isActive, true))
    .orderBy(asc(arubaAreasTable.name));
  return rows.map((r) => ({ id: `area:${r.id}`, title: lang === "es" ? r.nameEs : r.name }));
}

async function sendPagedList(waId: string, lang: Lang, body: string, all: ListRow[], page: number, morePrefix: string) {
  const start = page * PAGE;
  const slice = all.slice(start, start + PAGE);
  const rows = [...slice];
  if (start + PAGE < all.length) rows.push({ id: `${morePrefix}:${page + 1}`, title: t(lang, "intake.more") });
  else if (page > 0 && all.length > PAGE) rows.push({ id: `${morePrefix}:0`, title: t(lang, "intake.more") });
  await sendList(waId, body, t(lang, "intake.list_button"), [{ rows }], { header: "Hasi Aruba" });
}

export async function startIntake(c: Contact): Promise<void> {
  await setStep(c, "category", {});
  await sendPagedList(c.waId, c.language, t(c.language, "intake.ask_category"), await categories(c.language), 0, "catpage");
}

/** Save a photo or video the person sent; returns true when it was a media message. */
async function takeMedia(ctx: Ctx, data: IntakeData): Promise<"saved" | "failed" | "none" | "full"> {
  const m = ctx.msg;
  const media = m.type === "image" ? m.image : m.type === "video" ? m.video : undefined;
  if (!media?.id) return "none";
  const tokens = data.uploadTokenIds ?? [];
  if (tokens.length >= MAX_MEDIA) return "full";
  const file = await downloadMedia(media.id);
  if (!file) return "failed";
  const ext = (file.mimeType.split("/")[1] ?? "bin").split(";")[0];
  const tokenId = await uploadRequestMedia(file.bytes, file.mimeType, `whatsapp-${m.id.slice(-8)}.${ext}`).catch((err) => {
    logger.warn({ err: String(err) }, "WhatsApp intake: media upload failed");
    return null;
  });
  if (!tokenId) return "failed";
  data.uploadTokenIds = [...tokens, tokenId];
  return "saved";
}

function timingLabel(lang: Lang, timing: IntakeData["timing"]): string {
  if (timing === "urgent") return t(lang, "intake.timing_urgent");
  if (timing === "flex") return t(lang, "intake.timing_flexible");
  return t(lang, "intake.timing_week");
}

async function askPhotos(c: Contact) {
  await sendButtons(c.waId, t(c.language, "intake.ask_photos"), [
    { id: "photos:done", title: t(c.language, "intake.btn_done") },
    { id: "photos:skip", title: t(c.language, "intake.btn_skip") },
  ]);
}

async function askTiming(c: Contact) {
  await sendButtons(c.waId, t(c.language, "intake.ask_timing"), [
    { id: "timing:urgent", title: t(c.language, "intake.timing_urgent") },
    { id: "timing:week", title: t(c.language, "intake.timing_week") },
    { id: "timing:flex", title: t(c.language, "intake.timing_flexible") },
  ]);
}

async function askName(c: Contact) {
  const name = (c.profileName ?? "").trim();
  if (name) {
    await sendButtons(c.waId, t(c.language, "intake.ask_name"), [{ id: "name:profile", title: t(c.language, "intake.btn_use_name", { name }) }]);
  } else {
    await sendText(c.waId, t(c.language, "intake.ask_name"));
  }
}

async function sendSummary(c: Contact, d: IntakeData) {
  const body = t(c.language, "intake.summary", {
    category: d.categoryName ?? "", area: d.areaName ?? "", timing: timingLabel(c.language, d.timing),
    description: (d.description ?? "").slice(0, 300), photos: (d.uploadTokenIds ?? []).length,
    name: d.fullName ?? "", email: d.email ?? "", termsUrl: `${await publicUrl()}/terms`,
  });
  await sendButtons(c.waId, body, [
    { id: "confirm:send", title: t(c.language, "intake.btn_send") },
    { id: "confirm:restart", title: t(c.language, "intake.btn_restart") },
    { id: "confirm:cancel", title: t(c.language, "intake.btn_cancel") },
  ]);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function titleFrom(d: IntakeData): string {
  const first = (d.description ?? "").split(/[.!?\n]/)[0].trim();
  const base = first.length >= 8 ? first : `${d.categoryName ?? "Repair"} – ${d.areaName ?? "Aruba"}`;
  return base.length > 80 ? base.slice(0, 79).trimEnd() + "…" : base;
}

async function submit(c: Contact, d: IntakeData): Promise<void> {
  const res = await callApi<{ requestNumber?: string; requestId?: string; statusUrl?: string; error?: string }>("POST", "/requests", {
    body: {
      fullName: d.fullName,
      whatsapp: `+${c.waId}`,
      email: d.email,
      categoryId: d.categoryId,
      areaId: d.areaId,
      title: titleFrom(d),
      description: d.description,
      isUrgent: d.timing === "urgent",
      isFlexibleDate: d.timing === "flex",
      inspectionAccepted: d.inspectionAccepted ?? true,
      preferredLanguage: c.language,
      timingType: "standard",
      uploadTokenIds: d.uploadTokenIds ?? [],
      ...(d.categoryId === AC_CATEGORY_ID ? { numAcUnits: d.numAcUnits ?? 1 } : {}),
    },
  }).catch((err) => ({ ok: false, status: 0, data: { error: String(err) } as { requestNumber?: string; requestId?: string; statusUrl?: string; error?: string } }));
  if (!res.ok || !res.data.requestNumber) {
    logger.error({ status: res.status, error: res.data.error }, "WhatsApp intake: request submission failed");
    await setStep(c, "confirm", d);
    await sendButtons(c.waId, t(c.language, "intake.failed"), [
      { id: "confirm:send", title: t(c.language, "intake.btn_send") },
      { id: "confirm:cancel", title: t(c.language, "intake.btn_cancel") },
    ]);
    return;
  }
  // Mark where the request came from (the website and WhatsApp share POST /api/requests).
  await logAudit({
    actor: "whatsapp", actorRole: "system", action: "submit_request_whatsapp", entityType: "request",
    entityId: res.data.requestId ?? res.data.requestNumber, description: `Request ${res.data.requestNumber} submitted through WhatsApp`,
  }).catch(() => {});
  const state: BotState = { langSet: c.state.langSet };
  c.state = state;
  await saveState(c.waId, state);
  await sendText(c.waId, t(c.language, "intake.sent", { requestNumber: res.data.requestNumber, statusUrl: res.data.statusUrl ?? "" }));
}

/** Handle one message while the person is in the intake flow. */
/** Typed answers people use instead of tapping, mapped to the button ids. */
function typedChoice(step: string, text: string): string {
  const s = text.trim().toLowerCase().replace(/[.!¡¿?]+/g, "");
  if (!s) return "";
  const any = (...w: string[]) => w.includes(s);
  if (step === "photos") {
    if (any("done", "ready", "finished", "listo", "lista", "terminé", "termine", "ya")) return "photos:done";
    if (any("no", "skip", "none", "no photos", "sin fotos", "ninguna", "no tengo")) return "photos:skip";
  }
  if (step === "timing") {
    if (any("urgent", "today", "now", "asap", "urgente", "hoy", "ahora", "awe")) return "timing:urgent";
    if (any("this week", "week", "esta semana", "semana")) return "timing:week";
    if (any("flexible", "flex", "anytime", "whenever", "cuando sea", "flexibel")) return "timing:flex";
  }
  if (step === "inspection") {
    if (any("yes", "y", "ok", "okay", "si", "sí", "claro", "sure", "bon")) return "insp:yes";
    if (any("no", "nope", "quotes only", "solo precios")) return "insp:no";
  }
  if (step === "confirm") {
    if (any("send", "yes", "ok", "si", "sí", "enviar", "confirm", "confirmar", "manda")) return "confirm:send";
  }
  if (step === "ac_units" && /^\d{1,2}$/.test(s)) return "";
  return "";
}

export async function handleIntake(ctx: Ctx): Promise<void> {
  const { contact: c, lang, text } = ctx;
  const rid = ctx.rid || typedChoice(c.state.step ?? "", text);
  const d: IntakeData = { ...((c.state.data ?? {}) as IntakeData) };
  const step = c.state.step ?? "category";

  // A photo can arrive at any step; keep it for the request.
  if (step !== "photos") {
    const media = await takeMedia(ctx, d);
    if (media === "saved") {
      if (step === "description" && ctx.msg.image?.caption && ctx.msg.image.caption.trim().length >= 8) {
        d.description = ctx.msg.image.caption.trim();
        await setStep(c, "photos", d);
        await sendText(c.waId, t(lang, "intake.photo_saved", { count: d.uploadTokenIds?.length ?? 1 }));
        return askPhotos(c);
      }
      await setStep(c, step, d);
      await sendText(c.waId, t(lang, "intake.photo_saved", { count: d.uploadTokenIds?.length ?? 1 }));
      return;
    }
    if (media === "failed") { await sendText(c.waId, t(lang, "intake.photo_failed")); return; }
  }

  switch (step) {
    case "category": {
      if (rid.startsWith("catpage:")) {
        return sendPagedList(c.waId, lang, t(lang, "intake.ask_category"), await categories(lang), Number(rid.slice(8)) || 0, "catpage");
      }
      if (rid.startsWith("cat:")) {
        const id = rid.slice(4);
        const [cat] = await db.select().from(serviceCategoriesTable)
          .where(and(eq(serviceCategoriesTable.id, id), eq(serviceCategoriesTable.isActive, true))).limit(1);
        if (cat) {
          d.categoryId = cat.id;
          d.categoryName = lang === "es" ? cat.nameEs : cat.name;
          await setStep(c, "area", d);
          return sendPagedList(c.waId, lang, t(lang, "intake.ask_area"), await areas(lang), 0, "areapage");
        }
      }
      return sendPagedList(c.waId, lang, t(lang, "intake.ask_category"), await categories(lang), 0, "catpage");
    }
    case "area": {
      if (rid.startsWith("areapage:")) {
        return sendPagedList(c.waId, lang, t(lang, "intake.ask_area"), await areas(lang), Number(rid.slice(9)) || 0, "areapage");
      }
      if (rid.startsWith("area:")) {
        const id = rid.slice(5);
        const [area] = await db.select().from(arubaAreasTable)
          .where(and(eq(arubaAreasTable.id, id), eq(arubaAreasTable.isActive, true))).limit(1);
        if (area) {
          d.areaId = area.id;
          d.areaName = lang === "es" ? area.nameEs : area.name;
          if (d.categoryId === AC_CATEGORY_ID) {
            await setStep(c, "ac_units", d);
            return void sendButtons(c.waId, t(lang, "intake.ask_ac_units"), [
              { id: "ac:1", title: "1" }, { id: "ac:2", title: "2" }, { id: "ac:3plus", title: t(lang, "intake.ac_more") },
            ]);
          }
          await setStep(c, "description", d);
          return void sendText(c.waId, t(lang, "intake.ask_description"));
        }
      }
      return sendPagedList(c.waId, lang, t(lang, "intake.ask_area"), await areas(lang), 0, "areapage");
    }
    case "ac_units": {
      let n = 0;
      if (rid === "ac:1") n = 1; else if (rid === "ac:2") n = 2;
      else if (rid === "ac:3plus") { await sendText(c.waId, t(lang, "intake.ask_ac_units_number")); return; }
      else if (/^\d{1,2}$/.test(text)) n = Number(text);
      if (n >= 1 && n <= 50) {
        d.numAcUnits = n;
        await setStep(c, "description", d);
        return void sendText(c.waId, t(lang, "intake.ask_description"));
      }
      return void sendText(c.waId, t(lang, "intake.ask_ac_units_number"));
    }
    case "description": {
      const words = text.split(/\s+/).filter(Boolean);
      if (!text || rid) return void sendText(c.waId, t(lang, "intake.ask_description"));
      if (text.length < 8 || words.length < 2) return void sendText(c.waId, t(lang, "intake.description_short"));
      d.description = text.slice(0, 2000);
      await setStep(c, "photos", d);
      return askPhotos(c);
    }
    case "photos": {
      const media = await takeMedia(ctx, d);
      if (media === "saved" || media === "full") {
        await setStep(c, "photos", d);
        if (media === "full") { await setStep(c, "timing", d); return askTiming(c); }
        return void sendButtons(c.waId, t(lang, "intake.photo_saved", { count: d.uploadTokenIds?.length ?? 1 }), [
          { id: "photos:done", title: t(lang, "intake.btn_done") },
        ]);
      }
      if (media === "failed") return void sendText(c.waId, t(lang, "intake.photo_failed"));
      if (rid === "photos:done" || rid === "photos:skip") {
        await setStep(c, "timing", d);
        return askTiming(c);
      }
      // Extra words at the photo step add to the description instead of being lost.
      if (!rid && text.length >= 3) {
        d.description = `${d.description ?? ""}\n${text}`.trim().slice(0, 2000);
        await setStep(c, "photos", d);
        return void sendButtons(c.waId, t(lang, "intake.added_to_description"), [
          { id: "photos:done", title: t(lang, "intake.btn_done") },
          { id: "photos:skip", title: t(lang, "intake.btn_skip") },
        ]);
      }
      return askPhotos(c);
    }
    case "timing": {
      if (rid === "timing:urgent" || rid === "timing:week" || rid === "timing:flex") {
        d.timing = rid.slice(7) as IntakeData["timing"];
        await setStep(c, "inspection", d);
        return void sendButtons(c.waId, t(lang, "intake.ask_inspection"), [
          { id: "insp:yes", title: t(lang, "intake.btn_yes") },
          { id: "insp:no", title: t(lang, "intake.btn_no") },
        ]);
      }
      return askTiming(c);
    }
    case "inspection": {
      if (rid === "insp:yes" || rid === "insp:no") {
        d.inspectionAccepted = rid === "insp:yes";
        await setStep(c, "name", d);
        return askName(c);
      }
      return void sendButtons(c.waId, t(lang, "intake.ask_inspection"), [
        { id: "insp:yes", title: t(lang, "intake.btn_yes") },
        { id: "insp:no", title: t(lang, "intake.btn_no") },
      ]);
    }
    case "name": {
      const name = rid === "name:profile" ? (c.profileName ?? "").trim() : (rid ? "" : text.trim());
      if (name.length >= 2 && name.length <= 80) {
        d.fullName = name;
        await setStep(c, "email", d);
        return void sendText(c.waId, t(lang, "intake.ask_email"));
      }
      return askName(c);
    }
    case "email": {
      const email = text.trim().toLowerCase();
      if (!rid && EMAIL_RE.test(email) && email.length <= 200) {
        d.email = email;
        await setStep(c, "confirm", d);
        return sendSummary(c, d);
      }
      return void sendText(c.waId, t(lang, "intake.email_invalid"));
    }
    case "submitting": {
      // A second tap while sending is ignored; a send interrupted (e.g. by a restart) is offered again.
      const since = Number((c.state.data as Record<string, unknown> | undefined)?.["submittingAt"] ?? 0);
      if (Date.now() - since < 2 * 60_000) return;
      await setStep(c, "confirm", d);
      return sendSummary(c, d);
    }
    case "confirm": {
      if (rid === "confirm:send") {
        await setStep(c, "submitting", { ...d, submittingAt: Date.now() } as IntakeData);
        return submit(c, d);
      }
      if (rid === "confirm:restart") return startIntake(c);
      if (rid === "confirm:cancel") {
        const state: BotState = { langSet: c.state.langSet };
        c.state = state;
        await saveState(c.waId, state);
        return void sendText(c.waId, t(lang, "intake.cancelled"));
      }
      return sendSummary(c, d);
    }
    default:
      return startIntake(c);
  }
}
