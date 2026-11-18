/**
 * Meta WhatsApp Cloud API client for Hasi. Every outbound message is logged in wa_messages.
 * When WhatsApp is not configured, sends are logged with status 'skipped' and nothing leaves.
 */
import { db, pool, waMessagesTable } from "@workspace/db";
import { logger } from "../logger";
import { whatsappConfig, whatsappEnabled } from "./config";

type Fetch = typeof fetch;
let fetchImpl: Fetch = (...args) => fetch(...args);

/** Tests replace the network with a fake. */
export function setWhatsappFetch(f: Fetch | null): void {
  fetchImpl = f ?? ((...args) => fetch(...args));
}
export function whatsappFetch(): Fetch { return fetchImpl; }

export type Button = { id: string; title: string };
export type ListRow = { id: string; title: string; description?: string };
export type ListSection = { title?: string; rows: ListRow[] };
export type SendResult = { ok: boolean; wamid?: string; error?: string; skipped?: boolean };

const LIMITS = { button: 20, row: 24, rowDescription: 72, body: 1024, listButton: 20, section: 24 };

export function clip(s: string, n: number): string {
  const t = String(s ?? "").trim();
  return t.length <= n ? t : t.slice(0, n - 1).trimEnd() + "…";
}

async function logOut(waId: string, msgType: string, body: string, res: SendResult, extra: { conversationId?: string; jobMessageId?: string } = {}) {
  try {
    await db.insert(waMessagesTable).values({
      wamid: res.wamid ?? null,
      waId,
      direction: "out",
      msgType,
      body: body.slice(0, 2000),
      status: res.skipped ? "skipped" : res.ok ? "sent" : "failed",
      error: res.error ?? null,
      conversationId: extra.conversationId ?? null,
      jobMessageId: extra.jobMessageId ?? null,
    });
    if (res.ok) {
      await pool.query("UPDATE wa_contacts SET last_outbound_at = now(), updated_at = now() WHERE wa_id = $1", [waId]);
    }
  } catch (err) {
    logger.warn({ err }, "WhatsApp: could not log outbound message");
  }
}

async function graphPost(path: string, payload: unknown): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  const c = whatsappConfig();
  const r = await fetchImpl(`https://graph.facebook.com/${c.graphVersion}/${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${c.accessToken}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15e3),
  });
  const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: r.ok, status: r.status, json };
}

async function send(waId: string, msgType: string, logBody: string, message: Record<string, unknown>, extra: { conversationId?: string; jobMessageId?: string } = {}): Promise<SendResult> {
  if (!whatsappEnabled()) {
    const res = { ok: false, skipped: true, error: "WhatsApp not configured" };
    await logOut(waId, msgType, logBody, res, extra);
    return res;
  }
  const c = whatsappConfig();
  let res: SendResult;
  try {
    const r = await graphPost(`${c.phoneNumberId}/messages`, { messaging_product: "whatsapp", recipient_type: "individual", to: waId, ...message });
    if (!r.ok) {
      const err = (r.json["error"] as { message?: string; code?: number } | undefined);
      res = { ok: false, error: `Graph ${r.status}${err?.code ? ` (${err.code})` : ""}: ${err?.message ?? "error"}`.slice(0, 400) };
    } else {
      const msgs = r.json["messages"] as Array<{ id?: string }> | undefined;
      res = { ok: true, wamid: msgs?.[0]?.id };
    }
  } catch (err) {
    res = { ok: false, error: String((err as Error)?.message ?? err).slice(0, 400) };
  }
  if (!res.ok) logger.warn({ waId: "…" + waId.slice(-4), msgType, error: res.error }, "WhatsApp: send failed");
  await logOut(waId, msgType, logBody, res, extra);
  return res;
}

/** `logAs`: what wa_messages keeps instead of the text (e.g. Hasi AI answers to Lucha staff, which Hasi does not keep). */
export function sendText(waId: string, body: string, extra: { replyTo?: string; conversationId?: string; jobMessageId?: string; previewUrl?: boolean; logAs?: string } = {}) {
  const text = clip(body, 4096);
  return send(waId, "text", extra.logAs ?? text, {
    type: "text",
    text: { body: text, preview_url: extra.previewUrl ?? false },
    ...(extra.replyTo ? { context: { message_id: extra.replyTo } } : {}),
  }, extra);
}

/** Up to 3 reply buttons. */
/** Every button/list message carries the brand, unless its text already starts with it. */
function brandHeader(body: string, header?: string): string | undefined {
  if (header) return header;
  return /^\s*Hasi Aruba/i.test(body) ? undefined : "Hasi Aruba";
}

export function sendButtons(waId: string, body: string, buttons: Button[], opts: { header?: string; footer?: string } = {}) {
  opts = { ...opts, header: brandHeader(body, opts.header) };
  const b = buttons.slice(0, 3).map((x) => ({ type: "reply", reply: { id: x.id, title: clip(x.title, LIMITS.button) } }));
  const text = clip(body, LIMITS.body);
  return send(waId, "interactive", `${text}\n[${b.map((x) => x.reply.title).join("] [")}]`, {
    type: "interactive",
    interactive: {
      type: "button",
      ...(opts.header ? { header: { type: "text", text: clip(opts.header, 60) } } : {}),
      body: { text },
      ...(opts.footer ? { footer: { text: clip(opts.footer, 60) } } : {}),
      action: { buttons: b },
    },
  });
}

/** A list with up to 10 rows in total. */
export function sendList(waId: string, body: string, buttonLabel: string, sections: ListSection[], opts: { header?: string; footer?: string } = {}) {
  opts = { ...opts, header: brandHeader(body, opts.header) };
  let left = 10;
  const secs = sections.map((s) => {
    const rows = s.rows.slice(0, Math.max(0, left)).map((r) => {
      // A title cut to 24 characters keeps its full text in the description line.
      const description = r.description || (r.title.trim().length > LIMITS.row ? r.title : "");
      return { id: r.id, title: clip(r.title, LIMITS.row), ...(description ? { description: clip(description, LIMITS.rowDescription) } : {}) };
    });
    left -= rows.length;
    return { ...(s.title ? { title: clip(s.title, LIMITS.section) } : {}), rows };
  }).filter((s) => s.rows.length > 0);
  const text = clip(body, LIMITS.body);
  return send(waId, "interactive", `${text}\n{${secs.flatMap((s) => s.rows.map((r) => r.title)).join(" | ")}}`, {
    type: "interactive",
    interactive: {
      type: "list",
      ...(opts.header ? { header: { type: "text", text: clip(opts.header, 60) } } : {}),
      body: { text },
      ...(opts.footer ? { footer: { text: clip(opts.footer, 60) } } : {}),
      action: { button: clip(buttonLabel, LIMITS.listButton), sections: secs },
    },
  });
}

/**
 * The language to send a template in. A template version is used only when Meta approved it as
 * Utility; anything else gets English, including the words filled into it. Meta has no Papiamento:
 * like Aruba Theory on this number, Hasi's Papiamento versions sit in the "Dutch (BEL)" slot (nl_BE).
 *
 * Which versions are approved comes from Meta itself (refreshTemplateStatus, every 30 minutes), so a
 * version starts being used as soon as Meta approves it and stops if Meta pauses it or moves it to
 * Marketing. WHATSAPP_TEMPLATE_LANGS (e.g. "en,es,pap") overrides that with a fixed list.
 * Pass the template name; without it only the fixed list counts.
 */
export function templateLang<L extends string>(lang: L, name?: string): L | "en" {
  if (name) {
    const ch = chooseTemplate(name, lang);
    return ch.name === name ? ch.lang : "en";
  }
  return envLangs()?.includes(lang) ? lang : "en";
}

const metaCode = (lang: string) => (lang === "pap" ? "nl_BE" : lang);

/** Meta's list of this account's templates, "name|language code" → status and category. */
const live = new Map<string, { status: string; category: string }>();
let liveAt = 0;
let liveError: string | null = null;

function envLangs(): string[] | null {
  const v = process.env["WHATSAPP_TEMPLATE_LANGS"];
  return v && v.trim() ? v.split(",").map((s) => s.trim()).filter(Boolean) : null;
}

function usable(name: string, lang: string): boolean {
  const i = live.get(`${name}|${metaCode(lang)}`);
  return !!i && i.status === "APPROVED" && i.category === "UTILITY";
}

/**
 * Read the account's templates from Meta (at most every 30 minutes unless forced). Keeps the last good
 * list when Meta cannot be reached. WHATSAPP_BUSINESS_ACCOUNT_ID: the WhatsApp Business Account that
 * owns the number (Sync Technologies by default).
 */
export async function refreshTemplateStatus(force = false): Promise<boolean> {
  if (!whatsappEnabled()) return false;
  if (!force && liveAt && Date.now() - liveAt < 30 * 60e3) return true;
  const c = whatsappConfig();
  const waba = process.env["WHATSAPP_BUSINESS_ACCOUNT_ID"] || "1474797974558850";
  const next = new Map<string, { status: string; category: string }>();
  let url = `https://graph.facebook.com/${c.graphVersion}/${waba}/message_templates?fields=name,language,status,category&limit=200`;
  try {
    for (let page = 0; url && page < 20; page++) {
      const r = await fetchImpl(url, { headers: { authorization: `Bearer ${c.accessToken}` }, signal: AbortSignal.timeout(15e3) });
      const j = (await r.json().catch(() => ({}))) as { data?: Array<{ name?: string; language?: string; status?: string; category?: string }>; paging?: { next?: string }; error?: { message?: string } };
      if (!r.ok || !Array.isArray(j.data)) {
        liveError = `Meta ${r.status}: ${j.error?.message ?? "no template list"}`.slice(0, 200);
        logger.warn({ status: r.status, error: j.error?.message }, "WhatsApp: could not read template status from Meta");
        return false;
      }
      for (const t of j.data) {
        if (t.name && t.language) next.set(`${t.name}|${t.language}`, { status: String(t.status ?? "").toUpperCase(), category: String(t.category ?? "").toUpperCase() });
      }
      url = j.paging?.next ?? "";
    }
  } catch (err) {
    liveError = String(err).slice(0, 200);
    logger.warn({ err: String(err) }, "WhatsApp: template status check failed");
    return false;
  }
  live.clear();
  for (const [k, v] of next) live.set(k, v);
  liveAt = Date.now();
  liveError = null;
  return true;
}

/** For the admin status page: when Meta's list was last read, the Hasi versions in use, the last error. */
export function templateStatusSummary(): { checkedAt: string | null; usable: string[]; notUsable: string[]; error: string | null } {
  const hasi = [...live.entries()].filter(([k]) => k.startsWith("hasi_"));
  return {
    checkedAt: liveAt ? new Date(liveAt).toISOString() : null,
    usable: hasi.filter(([, v]) => v.status === "APPROVED" && v.category === "UTILITY").map(([k]) => k).sort(),
    notUsable: hasi.filter(([, v]) => !(v.status === "APPROVED" && v.category === "UTILITY")).map(([k, v]) => `${k} (${v.status.toLowerCase()}, ${v.category.toLowerCase()})`).sort(),
    error: liveError,
  };
}

/** For tests: set Meta's template list directly (null forgets it). */
export function setTemplateStatusForTests(entries: Array<{ name: string; language: string; status: string; category: string }> | null): void {
  live.clear();
  liveAt = entries ? Date.now() : 0;
  for (const e of entries ?? []) live.set(`${e.name}|${e.language}`, { status: e.status, category: e.category });
}

/**
 * The template to send for this name and language. In order: a Utility replacement under another
 * name, the template itself, the universal hasi_notice (only where the caller can fill it,
 * allowNotice), else the English template. Never a version Meta filed as Marketing.
 */
export function chooseTemplate<L extends string>(name: string, lang: L, opts: { allowNotice?: boolean } = {}): { name: string; lang: L | "en"; viaNotice: boolean } {
  const english = { name, lang: "en" as const, viaNotice: false };
  if (lang === "en") return english;
  const fixed = envLangs();
  if (fixed) {
    if (!fixed.includes(lang)) return english;
    if (NOT_UTILITY[name]?.includes(lang)) return opts.allowNotice ? { name: NOTICE_TEMPLATE, lang, viaNotice: true } : english;
    return { name: UTILITY_REPLACEMENT[name]?.[lang] ?? name, lang, viaNotice: false };
  }
  if (!liveAt) return english;
  const replacement = UTILITY_REPLACEMENT[name]?.[lang];
  if (replacement && usable(replacement, lang)) return { name: replacement, lang, viaNotice: false };
  if (usable(name, lang)) return { name, lang, viaNotice: false };
  if (opts.allowNotice && usable(NOTICE_TEMPLATE, lang)) return { name: NOTICE_TEMPLATE, lang, viaNotice: true };
  return english;
}

/**
 * Universal Utility template, one body variable: "There's an update for you from Hasi Aruba: {{1}}.
 * Tap below to see it." with one quick-reply button. Used where Meta would only take a template
 * version as Marketing (never accepted for Hasi): see templateViaNotice().
 */
export const NOTICE_TEMPLATE = "hasi_notice";

/**
 * Template versions Meta files as Marketing (18 Nov 2026): Spanish hasi_quotes_ready was moved to
 * Marketing, and the Papiamento hasi_quotes_ready and hasi_request_update were refused as Utility.
 * These go out as hasi_notice in the same language instead.
 */
const NOT_UTILITY: Record<string, readonly string[]> = {
  hasi_quotes_ready: ["pap"],
  hasi_request_update: ["pap"],
};

/**
 * A Utility template under another name that replaces a Marketing-filed version, same variables
 * and button: Spanish quotes go out as hasi_quotes_update ("Hay una novedad en tu solicitud de
 * Hasi Aruba {{1}}: ya llegaron los precios. Toca abajo para verlos.", Utility, 18 Nov 2026).
 */
const UTILITY_REPLACEMENT: Record<string, Readonly<Record<string, string>>> = {
  hasi_quotes_ready: { es: "hasi_quotes_update" },
};

/** An approved template; needed when the person has not written in the last 24 hours. */
export function sendTemplate(waId: string, name: string, language: string, bodyParams: string[], opts: { buttonUrlSuffix?: string; quickReplyPayloads?: string[]; extra?: { conversationId?: string } } = {}) {
  const components: unknown[] = [];
  if (bodyParams.length) components.push({ type: "body", parameters: bodyParams.map((t) => ({ type: "text", text: clip(t, 900) })) });
  if (opts.buttonUrlSuffix) components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: opts.buttonUrlSuffix }] });
  // Quick-reply buttons come back as a "button" message carrying this payload (our button id).
  (opts.quickReplyPayloads ?? []).forEach((payload, i) => {
    components.push({ type: "button", sub_type: "quick_reply", index: String(i), parameters: [{ type: "payload", payload }] });
  });
  return send(waId, "template", `template:${name} ${bodyParams.join(" | ")}`, {
    type: "template",
    template: { name, language: { code: language === "pap" ? "nl_BE" : language }, ...(components.length ? { components } : {}) },
  }, opts.extra ?? {});
}

export function sendDocument(waId: string, doc: { link?: string; mediaId?: string; filename: string; caption?: string }) {
  return send(waId, "document", `document:${doc.filename} ${doc.caption ?? ""}`, {
    type: "document",
    document: { ...(doc.mediaId ? { id: doc.mediaId } : { link: doc.link }), filename: doc.filename, ...(doc.caption ? { caption: clip(doc.caption, 1024) } : {}) },
  });
}

export function sendImage(waId: string, img: { link?: string; mediaId?: string; caption?: string }, extra: { conversationId?: string; jobMessageId?: string } = {}) {
  return send(waId, "image", `image ${img.caption ?? ""}`, {
    type: "image",
    image: { ...(img.mediaId ? { id: img.mediaId } : { link: img.link }), ...(img.caption ? { caption: clip(img.caption, 1024) } : {}) },
  }, extra);
}

/** Upload bytes to Meta so they can be sent as a document or image. */
export async function uploadMedia(bytes: Buffer, mimeType: string, filename: string): Promise<string | null> {
  if (!whatsappEnabled()) return null;
  const c = whatsappConfig();
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mimeType);
  form.append("file", new Blob([new Uint8Array(bytes)], { type: mimeType }), filename);
  try {
    const r = await fetchImpl(`https://graph.facebook.com/${c.graphVersion}/${c.phoneNumberId}/media`, {
      method: "POST", headers: { authorization: `Bearer ${c.accessToken}` }, body: form, signal: AbortSignal.timeout(30e3),
    });
    const j = (await r.json().catch(() => ({}))) as { id?: string };
    return r.ok && j.id ? j.id : null;
  } catch (err) {
    logger.warn({ err: String(err) }, "WhatsApp: media upload failed");
    return null;
  }
}

/** Download a media file the person sent (Meta keeps it only for a limited time). */
export async function downloadMedia(mediaId: string): Promise<{ bytes: Buffer; mimeType: string } | null> {
  if (!whatsappEnabled()) return null;
  const c = whatsappConfig();
  try {
    const meta = await fetchImpl(`https://graph.facebook.com/${c.graphVersion}/${encodeURIComponent(mediaId)}`, {
      headers: { authorization: `Bearer ${c.accessToken}` }, signal: AbortSignal.timeout(15e3),
    });
    const info = (await meta.json().catch(() => ({}))) as { url?: string; mime_type?: string; file_size?: number };
    if (!meta.ok || !info.url) return null;
    if ((info.file_size ?? 0) > 100 * 1024 * 1024) return null;
    const file = await fetchImpl(info.url, { headers: { authorization: `Bearer ${c.accessToken}` }, signal: AbortSignal.timeout(60e3) });
    if (!file.ok) return null;
    return { bytes: Buffer.from(await file.arrayBuffer()), mimeType: info.mime_type ?? file.headers.get("content-type") ?? "application/octet-stream" };
  } catch (err) {
    logger.warn({ err: String(err) }, "WhatsApp: media download failed");
    return null;
  }
}

/** Blue ticks: tell the person their message was read. */
export async function markRead(wamid: string): Promise<void> {
  if (!whatsappEnabled() || !wamid) return;
  const c = whatsappConfig();
  try {
    await graphPost(`${c.phoneNumberId}/messages`, { messaging_product: "whatsapp", status: "read", message_id: wamid });
  } catch { /* best effort */ }
}

/** True when the person wrote to us in the last 24 hours, so free-form messages are allowed. */
export function windowOpen(lastInboundAt: Date | string | null | undefined, now = new Date()): boolean {
  if (!lastInboundAt) return false;
  return +now - +new Date(lastInboundAt) < 24 * 3600e3 - 60e3;
}
