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
 * The language to send a template in. A template only exists in the languages Meta approved
 * (WHATSAPP_TEMPLATE_LANGS, default "en"; e.g. "en,es,pap" once those versions are approved).
 * Anything else gets English, including the words filled into it. Meta has no Papiamento: like
 * Aruba Theory on this number, Hasi's Papiamento versions sit in the "Dutch (BEL)" slot (nl_BE).
 */
export function templateLang<L extends string>(lang: L): L | "en" {
  const approved = (process.env["WHATSAPP_TEMPLATE_LANGS"] || "en").split(",").map((s) => s.trim()).filter(Boolean);
  return approved.includes(lang) ? lang : "en";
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

/** The template name to send in this language (the replacement where Meta filed the original as Marketing). */
export function templateNameFor(name: string, language: string): string {
  return UTILITY_REPLACEMENT[name]?.[language] ?? name;
}

/** True when this template must go out as hasi_notice in this (already approved) language. */
export function templateViaNotice(name: string, language: string): boolean {
  return NOT_UTILITY[name]?.includes(language) ?? false;
}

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
