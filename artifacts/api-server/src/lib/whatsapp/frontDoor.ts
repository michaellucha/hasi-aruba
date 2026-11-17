/**
 * Front door for the shared Sync Technologies WhatsApp number (ported from
 * C:\GitHub\sync-whatsapp-router, where the routing rules are tested in isolation).
 *
 * Decides, per person, which bot gets each message:
 *   1. tap on the menu ("route:<service>")        2. "menu" starts over
 *   3. pre-filled link text ("Hasi:", "ArubaTheory PRO")
 *   3b. a priority claim (Hasi: a verified Lucha staff number) wins over everything below
 *   4. menu open and they type 1, 2, …            5. earlier choice (90 days)
 *   6. exactly one bot already knows the number   7. otherwise: hold the message, send the menu
 * Hasi's messages are delivered in-process; other bots get Meta's payload re-signed over HTTPS.
 * Deliveries go through wa_router_outbox and are retried for about a day.
 */
import crypto from "node:crypto";
import { pool } from "@workspace/db";
import { logger } from "../logger";
import { type FrontDoorService, type MenuLang, type WhatsappConfig, HASI_INTERNAL_URL, MENU_CHOOSE, MENU_TEXTS, menuLabel } from "./config";
import { guessLang } from "./bot/messages";

type Fetch = typeof fetch;

export type WaInboundMessage = {
  from: string; id: string; type: string; timestamp?: string;
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: { type?: string; button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
  image?: { id?: string; mime_type?: string; caption?: string };
  document?: { id?: string; mime_type?: string; filename?: string; caption?: string };
  audio?: { id?: string; mime_type?: string; voice?: boolean };
  video?: { id?: string; mime_type?: string; caption?: string };
  location?: { latitude?: number; longitude?: number; name?: string; address?: string };
  context?: { id?: string; from?: string };
  [k: string]: unknown;
};
export type WaValue = {
  messaging_product?: string;
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
  messages?: WaInboundMessage[];
  statuses?: Array<{ id?: string; status?: string; recipient_id?: string; errors?: unknown[] }>;
  errors?: unknown[];
  [k: string]: unknown;
};
type Change = { field?: string; value?: WaValue };
export type WaPayload = { object?: string; entry?: Array<{ id?: string; changes?: Change[] }> };

/**
 * In-process consumers: service id → handler for one Meta-format payload. `forget`: keep no copy of the
 * payload once it is handled (Hasi: a Lucha staff member's message, see bot/index.ts).
 */
export type InternalHandler = (payload: WaPayload) => Promise<void | { forget?: boolean }>;
/** In-process claim: does this bot already know the number? */
export type InternalClaim = (waId: string) => Promise<boolean>;

const MENU_RESEND_MS = 60 * 1000;
const CLAIM_TIMEOUT_MS = 2500;
const RETRY_DELAYS_MS = [10e3, 30e3, 120e3, 600e3, 1800e3, 3600e3, 7200e3, 21600e3, 43200e3];

export function sign(secret: string, body: string | Buffer): string {
  return "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
}

export function signatureValid(secret: string, raw: Buffer | undefined, header: string | undefined): boolean {
  if (!secret || !raw || !header || !header.startsWith("sha256=")) return false;
  const expected = sign(secret, raw).slice(7);
  const given = header.slice(7);
  if (given.length !== expected.length || !/^[0-9a-f]+$/i.test(given)) return false;
  return crypto.timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"));
}

function mask(waId: string): string { return "…" + waId.slice(-4); }

export function messageText(m: WaInboundMessage): string {
  if (m.type === "text") return m.text?.body ?? "";
  if (m.type === "button") return m.button?.text ?? "";
  if (m.type === "interactive") return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "";
  return "";
}

export function replyId(m: WaInboundMessage): string {
  if (m.type === "interactive") return m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id ?? "";
  if (m.type === "button") return m.button?.payload ?? "";
  return "";
}

// ── Storage (Hasi's Postgres) ───────────────────────────────────────────────────

export type OutboxItem = { id: number; serviceId: string; url: string; body: string; attempts: number };

const store = {
  async getAssignment(waId: string) {
    const r = await pool.query("SELECT service_id, updated_at FROM wa_router_assignments WHERE wa_id = $1", [waId]);
    return r.rows[0] ? { serviceId: r.rows[0].service_id as string, updatedAt: new Date(r.rows[0].updated_at) } : null;
  },
  async setAssignment(waId: string, serviceId: string, now: Date) {
    await pool.query(
      `INSERT INTO wa_router_assignments (wa_id, service_id, updated_at) VALUES ($1, $2, $3)
       ON CONFLICT (wa_id) DO UPDATE SET service_id = EXCLUDED.service_id, updated_at = EXCLUDED.updated_at`,
      [waId, serviceId, now]);
  },
  async clearAssignment(waId: string) { await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [waId]); },
  async getMenuSentAt(waId: string) {
    const r = await pool.query("SELECT menu_sent_at FROM wa_router_menus WHERE wa_id = $1", [waId]);
    return r.rows[0] ? new Date(r.rows[0].menu_sent_at) : null;
  },
  async setMenuSentAt(waId: string, at: Date) {
    await pool.query(
      `INSERT INTO wa_router_menus (wa_id, menu_sent_at) VALUES ($1, $2)
       ON CONFLICT (wa_id) DO UPDATE SET menu_sent_at = EXCLUDED.menu_sent_at`, [waId, at]);
  },
  async clearMenu(waId: string) { await pool.query("DELETE FROM wa_router_menus WHERE wa_id = $1", [waId]); },
  /** The texts of what this person sent while the menu is open, oldest first. */
  async heldTexts(waId: string): Promise<string[]> {
    const r = await pool.query("SELECT payload FROM wa_router_held WHERE wa_id = $1 ORDER BY created_at", [waId]);
    const out: string[] = [];
    for (const row of r.rows as { payload: string }[]) {
      try {
        const p = JSON.parse(row.payload) as WaPayload;
        for (const e of p.entry ?? []) for (const ch of e.changes ?? []) for (const m of ch.value?.messages ?? []) out.push(messageText(m));
      } catch { /* not a payload we can read */ }
    }
    return out;
  },
  /** The language this person chose in Hasi before, if any. */
  async knownLanguage(waId: string): Promise<string | null> {
    const r = await pool.query("SELECT language FROM wa_contacts WHERE wa_id = $1 AND state->>'langSet' = 'true'", [waId]).catch(() => ({ rows: [] }));
    return (r.rows[0]?.language as string | undefined) ?? null;
  },
  async hold(waId: string, wamid: string, payload: string, now: Date) {
    await pool.query(
      "INSERT INTO wa_router_held (wamid, wa_id, payload, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (wamid) DO NOTHING",
      [wamid, waId, payload, now]);
  },
  async takeHeld(waId: string): Promise<string[]> {
    const r = await pool.query("DELETE FROM wa_router_held WHERE wa_id = $1 RETURNING payload, created_at", [waId]);
    return r.rows
      .sort((a: { created_at: string }, b: { created_at: string }) => +new Date(a.created_at) - +new Date(b.created_at))
      .map((x: { payload: string }) => x.payload);
  },
  async enqueue(serviceId: string, url: string, body: string, now: Date) {
    await pool.query("INSERT INTO wa_router_outbox (service_id, url, body, next_attempt_at) VALUES ($1, $2, $3, $4)",
      [serviceId, url, body, now]);
  },
  async claimDue(now: Date, limit: number, leaseMs: number): Promise<OutboxItem[]> {
    const r = await pool.query(
      `UPDATE wa_router_outbox SET next_attempt_at = $2
       WHERE id IN (SELECT id FROM wa_router_outbox
                    WHERE delivered_at IS NULL AND next_attempt_at <= $1
                    ORDER BY id LIMIT $3 FOR UPDATE SKIP LOCKED)
       RETURNING id, service_id, url, body, attempts`,
      [now, new Date(+now + leaseMs), limit]);
    return r.rows
      .map((x: { id: string; service_id: string; url: string; body: string; attempts: number }) =>
        ({ id: Number(x.id), serviceId: x.service_id, url: x.url, body: x.body, attempts: x.attempts }))
      .sort((a: OutboxItem, b: OutboxItem) => a.id - b.id);
  },
  async markDelivered(id: number, now: Date, forget = false) {
    // forget: the payload (with the message text) is blanked at once instead of kept for 7 days.
    await pool.query(
      forget
        ? "UPDATE wa_router_outbox SET delivered_at = $2, attempts = attempts + 1, last_error = NULL, body = '' WHERE id = $1"
        : "UPDATE wa_router_outbox SET delivered_at = $2, attempts = attempts + 1, last_error = NULL WHERE id = $1",
      [id, now]);
  },
  async markFailed(id: number, nextAttemptAt: Date | null, error: string) {
    await pool.query("UPDATE wa_router_outbox SET attempts = attempts + 1, next_attempt_at = $2, last_error = $3 WHERE id = $1",
      [id, nextAttemptAt, error.slice(0, 500)]);
  },
  async pendingCount(): Promise<number> {
    const r = await pool.query("SELECT count(*)::int AS n FROM wa_router_outbox WHERE delivered_at IS NULL AND next_attempt_at IS NOT NULL");
    return r.rows[0].n as number;
  },
};

// ── Router ─────────────────────────────────────────────────────────────────────

export type FrontDoorDeps = {
  cfg: WhatsappConfig;
  internal: Record<string, InternalHandler>;
  internalClaims?: Record<string, InternalClaim>;
  /** Claims that win over the menu, an earlier choice and other claims (a verified Lucha staff number → Hasi). */
  priorityClaims?: Record<string, InternalClaim>;
  fetch?: Fetch;
  now?: () => Date;
};

export class FrontDoor {
  cfg: WhatsappConfig;
  internal: Record<string, InternalHandler>;
  internalClaims: Record<string, InternalClaim>;
  priorityClaims: Record<string, InternalClaim>;
  fetch: Fetch;
  now: () => Date;

  constructor(d: FrontDoorDeps) {
    this.cfg = d.cfg;
    this.internal = d.internal;
    this.internalClaims = d.internalClaims ?? {};
    this.priorityClaims = d.priorityClaims ?? {};
    this.fetch = d.fetch ?? fetch;
    this.now = d.now ?? (() => new Date());
  }

  service(id: string): FrontDoorService | undefined { return this.cfg.services.find((s) => s.id === id); }

  verify(query: Record<string, unknown>): { status: number; body: string } {
    const ok = query["hub.mode"] === "subscribe" && !!this.cfg.verifyToken && query["hub.verify_token"] === this.cfg.verifyToken;
    return ok ? { status: 200, body: String(query["hub.challenge"] ?? "") } : { status: 403, body: "Forbidden" };
  }

  async receive(raw: Buffer | undefined, signatureHeader: string | undefined): Promise<{ status: number; body: string }> {
    if (!signatureValid(this.cfg.appSecret, raw, signatureHeader)) return { status: 401, body: "Bad signature" };
    let payload: WaPayload;
    try { payload = JSON.parse(raw!.toString("utf8")); } catch { return { status: 400, body: "Bad JSON" }; }
    if (payload.object !== "whatsapp_business_account" || !Array.isArray(payload.entry)) return { status: 200, body: "ignored" };
    for (const entry of payload.entry) {
      for (const change of entry.changes ?? []) await this.handleChange(payload.object, entry.id ?? "", change);
    }
    return { status: 200, body: "ok" };
  }

  wrap(object: string, entryId: string, field: string, value: WaValue): string {
    return JSON.stringify({ object, entry: [{ id: entryId, changes: [{ field, value }] }] });
  }

  async forward(svc: FrontDoorService, body: string) {
    await store.enqueue(svc.id, svc.webhookUrl, body, this.now());
  }

  async handleChange(object: string, entryId: string, change: Change) {
    const field = change.field ?? "";
    const value = change.value ?? {};
    if (field !== "messages") {
      for (const s of this.cfg.services) await this.forward(s, this.wrap(object, entryId, field, value));
      return;
    }
    if (value.metadata?.phone_number_id !== this.cfg.phoneNumberId) {
      logger.info({ phoneNumberId: value.metadata?.phone_number_id ?? null }, "WhatsApp: ignored message for another number");
      return;
    }
    const base: WaValue = { messaging_product: value.messaging_product ?? "whatsapp", metadata: value.metadata };
    for (const st of value.statuses ?? []) {
      const who = st.recipient_id ?? "";
      const a = who ? await store.getAssignment(who) : null;
      const svc = a ? this.service(a.serviceId) : undefined;
      const body = this.wrap(object, entryId, field, { ...base, statuses: [st] });
      // A receipt for someone not assigned yet (e.g. a bot messaged them first) goes to every bot;
      // each one ignores message ids it did not send.
      if (svc) await this.forward(svc, body);
      else for (const s of this.cfg.services) await this.forward(s, body);
    }
    if (value.errors?.length && !value.messages?.length) {
      for (const s of this.cfg.services) await this.forward(s, this.wrap(object, entryId, field, { ...base, errors: value.errors }));
    }
    for (const m of value.messages ?? []) {
      const contact = (value.contacts ?? []).find((c) => c.wa_id === m.from) ?? (value.contacts ?? [])[0];
      const single = this.wrap(object, entryId, field, { ...base, contacts: contact ? [contact] : [], messages: [m] });
      await this.routeMessage(m, single);
    }
  }

  async routeMessage(m: WaInboundMessage, single: string) {
    const waId = m.from;
    const now = this.now();
    const text = messageText(m).trim();
    const lower = text.toLowerCase();

    const rid = replyId(m);
    if (rid.startsWith("route:")) {
      const svc = this.service(rid.slice(6));
      if (svc) return this.chooseFromMenu(waId, svc, m, single, "menu tap");
    }

    if (lower && this.cfg.menuCommands.includes(lower)) {
      await store.clearAssignment(waId);
      await store.takeHeld(waId);
      await this.sendMenu(waId, lower === "menú" ? "es" : await this.menuLang(waId, ""));
      return;
    }

    const byLink = this.cfg.services.find((s) =>
      (s.prefixes ?? []).some((p) => p && lower.startsWith(p.toLowerCase())) ||
      (s.contains ?? []).some((p) => p && lower.includes(p.toLowerCase())));
    if (byLink) {
      await this.choose(waId, byLink, "link text");
      await this.forward(byLink, single);
      return;
    }

    for (const [id, claim] of Object.entries(this.priorityClaims)) {
      const svc = this.service(id);
      if (svc && (await claim(waId).catch(() => false))) {
        await this.choose(waId, svc, "priority");
        await this.forward(svc, single);
        return;
      }
    }

    const menuAt = await store.getMenuSentAt(waId);
    if (menuAt) {
      const n = /^\d{1,2}$/.test(lower) ? Number(lower) : 0;
      // A number, or words like "home repairs" typed instead of tapping.
      const svc = (n >= 1 ? this.cfg.services[n - 1] : undefined)
        ?? this.cfg.services.find((s) => [s.label, ...Object.values(s.labels ?? {}), ...(s.keywords ?? [])].some((k) => k && lower.replace(/[?!.¡¿]/g, "").trim() === k.toLowerCase()));
      if (svc) return this.chooseFromMenu(waId, svc, m, single, "menu typed");
      await store.hold(waId, m.id, single, now);
      if (+now - +menuAt > MENU_RESEND_MS) await this.sendMenu(waId, await this.menuLang(waId, text));
      return;
    }

    const a = await store.getAssignment(waId);
    const assigned = a && +now - +a.updatedAt < this.cfg.stickyDays * 86400e3 ? this.service(a.serviceId) : undefined;
    if (assigned) {
      await store.setAssignment(waId, assigned.id, now);
      await this.forward(assigned, single);
      return;
    }

    const claimed = await this.claims(waId);
    if (claimed.length === 1) {
      await this.choose(waId, claimed[0], "claimed");
      await this.forward(claimed[0], single);
      return;
    }

    if (this.cfg.services.length === 1) {
      await this.choose(waId, this.cfg.services[0], "only service");
      await this.forward(this.cfg.services[0], single);
      return;
    }

    await store.hold(waId, m.id, single, now);
    await this.sendMenu(waId, await this.menuLang(waId, text));
  }

  /**
   * The menu's language: what the person just wrote ("Hola" → Spanish, "Bon dia" → Papiamento),
   * else what they wrote while the menu was open, else the language they chose in Hasi before.
   */
  async menuLang(waId: string, text: string): Promise<MenuLang> {
    const fromWords = guessLang(text) ?? (await store.heldTexts(waId).catch(() => [] as string[])).map((x) => guessLang(x)).find((g) => g);
    if (fromWords) return fromWords;
    const known = await store.knownLanguage(waId);
    return known === "es" || known === "pap" ? known : "en";
  }

  /**
   * A choice made in the menu. In-process bots (Hasi) first get the choice itself as a menu tap,
   * so they start fresh, then anything that waited. Other bots get what waited, or the tap if nothing did.
   */
  async chooseFromMenu(waId: string, svc: FrontDoorService, m: WaInboundMessage, single: string, why: string) {
    const internal = svc.webhookUrl.startsWith("internal:");
    // The label as the menu showed it: the tapped one, else the one in the menu's language (the
    // person typed "drecha cas" or "2"). It tells the bot which language to carry on in.
    const shown = await this.menuLang(waId, "");
    const label = (replyId(m).startsWith("route:") && messageText(m)) || (shown === "en" ? svc.label : menuLabel(svc, shown));
    const tapOnly: WaInboundMessage = {
      from: m.from, id: m.id, timestamp: m.timestamp, type: "interactive",
      // The label they tapped (it tells the bot which language the menu was in), else the English one.
      interactive: { type: "button_reply", button_reply: { id: `route:${svc.id}`, title: label } },
    };
    const parsed = JSON.parse(single) as WaPayload;
    const value = parsed.entry?.[0]?.changes?.[0]?.value ?? {};
    const tapBody = this.wrap(parsed.object ?? "whatsapp_business_account", parsed.entry?.[0]?.id ?? "", "messages", { ...value, messages: [tapOnly] });
    if (internal) await this.forward(svc, tapBody);
    const released = await this.choose(waId, svc, why);
    if (!internal && released === 0) await this.forward(svc, tapBody);
  }

  /** Remember the choice and release what waited; returns how many messages were released. */
  async choose(waId: string, svc: FrontDoorService, why: string): Promise<number> {
    const now = this.now();
    await store.setAssignment(waId, svc.id, now);
    await store.clearMenu(waId);
    const held = await store.takeHeld(waId);
    for (const body of held) await this.forward(svc, body);
    logger.info({ waId: mask(waId), service: svc.id, why, released: held.length }, "WhatsApp: routed");
    return held.length;
  }

  async claims(waId: string): Promise<FrontDoorService[]> {
    const results = await Promise.all(this.cfg.services.map(async (s) => {
      try {
        const internal = this.internalClaims[s.id];
        if (internal) return (await internal(waId)) ? s : null;
        if (!s.claimUrl) return null;
        const url = new URL(s.claimUrl);
        url.searchParams.set("wa_id", waId);
        const r = await this.fetch(url, {
          headers: s.claimSecret ? { authorization: `Bearer ${s.claimSecret}` } : {},
          signal: AbortSignal.timeout(CLAIM_TIMEOUT_MS),
        });
        if (!r.ok) return null;
        const j = (await r.json()) as { claimed?: boolean };
        return j.claimed === true ? s : null;
      } catch (err) {
        logger.warn({ service: s.id, err: String((err as Error)?.message ?? err) }, "WhatsApp: claim check failed");
        return null;
      }
    }));
    return results.filter((s): s is FrontDoorService => s !== null);
  }

  menuBody(lang: MenuLang = "en"): string {
    const lines = this.cfg.services.map((s, i) => `${i + 1}. ${menuLabel(s, lang)}`);
    return `${lang === "en" ? this.cfg.menuText : MENU_TEXTS[lang]}\n\n${lines.join("\n")}`;
  }

  async sendMenu(waId: string, lang: MenuLang = "en"): Promise<boolean> {
    const svcs = this.cfg.services;
    const interactive = svcs.length <= 3
      ? { type: "button", body: { text: this.menuBody(lang) },
          action: { buttons: svcs.map((s) => ({ type: "reply", reply: { id: `route:${s.id}`, title: menuLabel(s, lang) } })) } }
      : { type: "list", body: { text: this.menuBody(lang) },
          action: { button: MENU_CHOOSE[lang].button, sections: [{ title: MENU_CHOOSE[lang].section, rows: svcs.map((s) => ({ id: `route:${s.id}`, title: menuLabel(s, lang) })) }] } };
    try {
      const r = await this.fetch(`https://graph.facebook.com/${this.cfg.graphVersion}/${this.cfg.phoneNumberId}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${this.cfg.accessToken}`, "content-type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: waId, type: "interactive", interactive }),
        signal: AbortSignal.timeout(10e3),
      });
      if (!r.ok) throw new Error(`Graph ${r.status}: ${(await r.text()).slice(0, 300)}`);
      await store.setMenuSentAt(waId, this.now());
      return true;
    } catch (err) {
      logger.warn({ waId: mask(waId), err: String((err as Error)?.message ?? err) }, "WhatsApp: menu send failed");
      return false;
    }
  }

  async handoff(waId: string, serviceId: string): Promise<boolean> {
    const svc = this.service(serviceId);
    if (!svc || !/^\d{6,20}$/.test(waId)) return false;
    await this.choose(waId, svc, "handoff");
    return true;
  }

  /** Mark a person as Hasi's because Hasi starts a conversation with them (alert, reminder). */
  async claimForHasi(waId: string): Promise<void> {
    await store.setAssignment(waId, "hasi", this.now());
  }

  async deliverDue(limit = 20): Promise<number> {
    const items = await store.claimDue(this.now(), limit, 60e3);
    let delivered = 0;
    for (const it of items) if (await this.deliverOne(it)) delivered++;
    return delivered;
  }

  /** Delivers one queued item; true when delivered (a failure is scheduled for a retry). */
  async deliverOne(it: OutboxItem): Promise<boolean> {
    let forget = false;
    try {
      if (it.url === HASI_INTERNAL_URL || it.url.startsWith("internal:")) {
        const handler = this.internal[it.serviceId];
        if (!handler) throw new Error(`No internal handler for ${it.serviceId}`);
        const r = await handler(JSON.parse(it.body) as WaPayload);
        forget = Boolean(r && r.forget);
      } else {
        const r = await this.fetch(it.url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-hub-signature-256": sign(this.cfg.appSecret, it.body) },
          body: it.body,
          signal: AbortSignal.timeout(15e3),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
      }
      await store.markDelivered(it.id, this.now(), forget);
      return true;
    } catch (err) {
      const delay = RETRY_DELAYS_MS[it.attempts];
      const next = delay === undefined ? null : new Date(+this.now() + delay);
      const error = String((err as Error)?.message ?? err);
      await store.markFailed(it.id, next, error);
      logger.warn({ service: it.serviceId, id: it.id, attempt: it.attempts + 1, error, giveUp: !next }, "WhatsApp: delivery failed");
      return false;
    }
  }

  pendingCount() { return store.pendingCount(); }
}
