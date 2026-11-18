/**
 * Hasi Direct assignments on WhatsApp (jobs a property company gives to a provider).
 * A provider can do the whole job from the chat: accept or decline, start, add photos, report a
 * problem, and finish it. The bot asks for what is still missing, one question at a time.
 *
 * Everything goes through the provider's own endpoints under /api/provider/direct (the same ones
 * the provider portal uses), with a short-lived provider token, so the access rules, checks,
 * audit rows and notifications of the portal apply unchanged.
 *
 * Reply ids: dj:<action>:<assignmentId>, djr:<reason>, djm:<yes|no|more>, djs:<send|change>.
 * dj:call:<id> = "Call Lucha" on a Lucha case (lib/orgCalls: Lucha's number rings the provider, then staff).
 * Flows: dj_decline, dj_problem, dj_photos (also right after Start), dj_done (steps photos → desc →
 * price (only when no price was agreed) → materials → receipt → receipt_amount → confirm). One flow at a time, always tied to one assignment id in the state.
 */
import { pool } from "@workspace/db";
import { logger } from "../../logger";
import { downloadMedia, sendButtons, sendText, whatsappFetch } from "../cloudApi";
import { callApi } from "../internalApi";
import type { WaInboundMessage } from "../frontDoor";
import { saveState, type BotState, type Contact } from "./contacts";
import { fmtDate, t, type Lang } from "./messages";
import { providerSession } from "./provider";
import { money, parseAwg, publicUrl } from "./util";

type Ctx = { contact: Contact; lang: Lang; text: string; rid: string; msg: WaInboundMessage };

/** What the provider's own endpoint returns for one assignment (the fields used here). */
type Assignment = {
  id: string; inviteStatus: string; status?: string; assignmentNumber: string; title?: string; propertyName?: string;
  labourPrice?: number | null; approvedLabourPrice?: number | null; requestedCompletionDate?: string | null;
  clientOrg?: { name?: string } | null;
  // Given by the server only once the job is theirs (accepted and later):
  address?: string | null; mapLink?: string | null; locationNote?: string | null;
  operations?: { guestInHouse?: boolean; occupancy?: string; serviceWindow?: string | null; isStale?: boolean } | null;
  progressNotes?: Array<{ imagesJson?: Array<{ url: string }> }>;
  completionImagesJson?: string | null;
  changesRequestedNotes?: string | null; rejectionNotes?: string | null;
};
type Photo = { objectPath: string; tokenId: string };

const ARUBA = "America/Aruba";
/** Today in Aruba as YYYY-MM-DD. */
export const arubaToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: ARUBA }).format(now);

/** Statuses in which the provider still has something to do. */
export const DIRECT_ACTIVE = ["accepted", "in_progress", "changes_requested", "completion_rejected"];
const CAN_FINISH = ["in_progress", "changes_requested", "completion_rejected"];

// Same rule as the server (routes/provider-direct.ts): too short or a stock phrase is refused.
const VAGUE = ["work completed", "job done", "all done", "work done", "task completed", "task done", "finished", "complete", "done", "job complete",
  "trabajo terminado", "trabajo hecho", "listo", "terminado", "todo listo", "trabou cla", "cla", "caba"];
export function tooVague(text: string): boolean {
  const s = text.trim().toLowerCase();
  if (s.split(/\s+/).filter(Boolean).length <= 5) return true;
  return VAGUE.some((p) => s === p || s.startsWith(`${p}.`) || s.startsWith(`${p},`) || s.includes(`. ${p}`) || s.includes(`, ${p}`));
}

/** An open Direct step stops catching messages after this long (the provider went on to something else). */
const FLOW_MAX_MS = 2 * 60 * 60_000;

async function setFlow(c: Contact, flow: string | undefined, step?: string, data?: Record<string, unknown>) {
  const state: BotState = { langSet: c.state.langSet, ...(flow ? { flow, step, data: { ...data, flowAt: Date.now() } } : { data: { flowEndedAt: Date.now() } }) };
  c.state = state;
  await saveState(c.waId, state);
}

const path = (id: string, action = "") => `/provider/direct/assignments/${encodeURIComponent(id)}${action ? `/${action}` : ""}`;
const portalLink = async (id: string) => `${await publicUrl()}/provider/direct/${id}`;

async function api<T = { error?: string }>(providerId: string, method: "GET" | "POST", p: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const session = await providerSession(providerId);
  if (!session) return { ok: false, status: 0, data: { error: "no provider account" } as T & { error?: string } };
  return callApi<T & { error?: string }>(method, p, { bearer: session.bearer, ...(method === "POST" ? { body: body ?? {} } : {}) })
    .catch((err) => ({ ok: false, status: 0, data: { error: String(err) } as T & { error?: string } }));
}

async function load(providerId: string, id: string): Promise<Assignment | null> {
  const res = await api<Assignment>(providerId, "GET", path(id));
  return res.ok && res.data?.id ? res.data : null;
}

/** Object paths of the photos already saved on the assignment (progress notes and an earlier completion). */
function savedPhotos(a: Assignment): string[] {
  const out = new Set<string>();
  for (const n of a.progressNotes ?? []) for (const i of n.imagesJson ?? []) if (i?.url) out.add(i.url);
  try {
    for (const i of JSON.parse(a.completionImagesJson ?? "[]") as Array<string | { url?: string }>) {
      const u = typeof i === "string" ? i : i?.url;
      if (u) out.add(u);
    }
  } catch { /* not JSON: no earlier completion photos */ }
  return [...out];
}

const price = (a: Assignment) => Number(a.approvedLabourPrice ?? a.labourPrice ?? 0);
/**
 * The labour amount sent with the completion: the agreed price, or (a job reported without a
 * price: the price comes after the work) what the provider typed in the finish step. The server
 * uses the provider's amount only when no price was agreed (routes/admin-direct.ts approval).
 */
const finishPrice = (a: Assignment, data: Record<string, unknown>) => (price(a) > 0 ? price(a) : Number(data["price"] ?? 0));

function dueLine(lang: Lang, a: Assignment): string {
  if (!a.requestedCompletionDate) return "";
  const d = new Date(`${a.requestedCompletionDate}T12:00:00-04:00`);
  const date = fmtDate(lang, d, { weekday: "short", day: "numeric", month: "short", timeZone: ARUBA });
  const closed = !DIRECT_ACTIVE.includes(a.status ?? "") && a.status !== "invited";
  return t(lang, !closed && a.requestedCompletionDate < arubaToday() ? "dj.l_overdue" : "dj.l_due", { date });
}

/** Where to go and whether guests are staying: shown once the job is theirs (the server sends these fields only then). */
export function placeLines(lang: Lang, a: Assignment): string[] {
  const open = DIRECT_ACTIVE.includes(a.status ?? "");
  if (!open) return [];
  const ops = a.operations;
  const guests = ops?.guestInHouse || ops?.occupancy === "occupied";
  return [
    a.address ? `🏠 ${a.address}` : "",
    a.mapLink ? t(lang, "dj.l_map", { link: a.mapLink }) : "",
    a.locationNote ? `📝 ${a.locationNote}` : "",
    guests ? t(lang, "dj.l_guests", { org: a.clientOrg?.name ?? "Hasi" }) : ops?.serviceWindow ? t(lang, "dj.l_window", { window: ops.serviceWindow }) : "",
  ];
}

function header(lang: Lang, a: Assignment): string {
  return [
    `*${a.assignmentNumber}*${a.clientOrg?.name ? ` · ${a.clientOrg.name}` : ""}`,
    a.title ?? "",
    a.propertyName ? `📍 ${a.propertyName}` : "",
    ...placeLines(lang, a),
    dueLine(lang, a),
    price(a) > 0 ? t(lang, "dj.l_price", { price: `AWG ${money(price(a))}` }) : "",
  ].filter(Boolean).join("\n");
}

/** The job card: where the job stands and the buttons for the next step. */
export async function sendDirectCard(waId: string, lang: Lang, providerId: string, id: string): Promise<boolean> {
  const a = await load(providerId, id);
  if (!a || !a.status || ["declined", "locked_out"].includes(a.inviteStatus)) {
    await sendText(waId, t(lang, "dj.not_found"));
    return false;
  }
  const head = header(lang, a);
  const say = (key: Parameters<typeof t>[1], vars: Record<string, string | number> = {}) => `${head}\n\n${t(lang, key, vars)}`;
  const org = a.clientOrg?.name ?? "Hasi";
  switch (a.status) {
    case "invited":
      await sendButtons(waId, say("dj.s_invited"), [
        { id: `dj:acc:${a.id}`, title: t(lang, "dj.b_accept") }, { id: `dj:dec:${a.id}`, title: t(lang, "dj.b_decline") },
      ]);
      break;
    case "accepted":
      await sendButtons(waId, say("dj.s_accepted"), [
        { id: `dj:start:${a.id}`, title: t(lang, "dj.b_start") }, { id: `dj:prob:${a.id}`, title: t(lang, "dj.b_problem") },
        // A Lucha case: the provider can talk to Lucha through Lucha's number (never a staff phone).
        ...(await isLuchaCase(a.id) ? [{ id: `dj:call:${a.id}`, title: t(lang, "dj.b_call") }] : []),
      ]);
      break;
    case "in_progress":
      await sendButtons(waId, say("dj.s_in_progress"), [
        { id: `dj:done:${a.id}`, title: t(lang, "dj.b_done") }, { id: `dj:photo:${a.id}`, title: t(lang, "dj.b_photos") },
        { id: `dj:prob:${a.id}`, title: t(lang, "dj.b_problem") },
      ]);
      break;
    case "changes_requested":
    case "completion_rejected":
      await sendButtons(waId, say(a.status === "changes_requested" ? "dj.s_changes" : "dj.s_rejected",
        { org, notes: String((a.status === "changes_requested" ? a.changesRequestedNotes : a.rejectionNotes) ?? "").slice(0, 500) }), [
        { id: `dj:done:${a.id}`, title: t(lang, "dj.b_fix") }, { id: `dj:prob:${a.id}`, title: t(lang, "dj.b_problem") },
      ]);
      break;
    case "provider_marked_complete":
      await sendText(waId, say("dj.s_review"));
      break;
    case "admin_approved": case "ready_for_invoice": case "invoiced":
      await sendText(waId, say("dj.s_approved"));
      break;
    default:
      await sendText(waId, say("dj.s_closed"));
  }
  return true;
}

/** A visit of a Lucha case (direct_assignments.case_id): "Call Lucha" is offered on it. */
export async function isLuchaCase(id: string): Promise<boolean> {
  const r = await pool.query("SELECT 1 FROM direct_assignments WHERE id = $1 AND case_id IS NOT NULL", [id]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * "Call Lucha": Hasi asks Lucha's server to ring this provider (verified number) and bridge them to
 * Lucha staff. Outside Lucha's hours nobody is rung: Lucha will call back (that message comes with the
 * outcome, from lib/orgCalls).
 */
async function callLucha(c: Contact, id: string, number: string) {
  const res = await api<{ callId?: string; status?: string; code?: string }>(c.providerId!, "POST", path(id, "call-lucha"));
  if (res.ok) {
    if (res.data.status !== "call_back") await sendText(c.waId, t(c.language, "dj.calling", { number }));
    return;
  }
  const code = res.data.code;
  if (code === "not_verified") return void sendText(c.waId, t(c.language, "dj.call_unverified", { link: `${await publicUrl()}/provider/profile` }));
  if (code === "limit") return void sendText(c.waId, t(c.language, "dj.call_limit", { number }));
  if (code === "not_found" || code === "closed") return fail(c, id, res.data.error, res.status === 404 ? 404 : 409);
  await sendText(c.waId, t(c.language, "dj.call_failed"));
}

/** Open Direct jobs of a provider, most urgent first, for the "Open jobs" list. */
export async function directRows(providerId: string, limit = 4): Promise<Array<{ id: string; title: string; description: string }>> {
  const r = await pool.query(
    `SELECT a.id, a.assignment_number, a.title, a.status, a.property_name
       FROM direct_assignment_invites i JOIN direct_assignments a ON a.id = i.assignment_id
      WHERE i.provider_id = $1
        AND ((i.status = 'invited' AND a.status = 'invited')
          OR (i.status = 'accepted' AND a.assigned_provider_id = $1 AND a.status = ANY($2)))
      ORDER BY (a.status IN ('changes_requested', 'completion_rejected')) DESC, a.requested_completion_date ASC NULLS LAST, a.created_at ASC
      LIMIT $3`, [providerId, DIRECT_ACTIVE, limit]);
  return r.rows.map((x: { id: string; assignment_number: string; title: string; property_name: string | null }) => ({
    id: `dj:view:${x.id}`, title: x.assignment_number, description: jobLabel(x.property_name, x.title),
  }));
}

/** "Safir 4 · AC leaking in the bedroom", short enough for a WhatsApp list row (72 characters). */
export function jobLabel(propertyName: string | null | undefined, title: string | null | undefined): string {
  const s = [propertyName, title].map((v) => (v ?? "").trim()).filter(Boolean).join(" · ");
  return s.length > 72 ? `${s.slice(0, 71)}…` : s;
}

/**
 * A refused action. When the job changed meanwhile (cancelled, already sent, taken by someone
 * else: 404 or 409) the step is closed and the card shows where the job stands now. Otherwise a
 * short "that did not work" with the portal link; the server's English reason only for English readers.
 */
async function fail(c: Contact, id: string, reason: string | undefined, status: number) {
  logger.warn({ status, reason, assignmentId: id }, "WhatsApp Direct action failed");
  if (status === 404 || status === 409) {
    await setFlow(c, undefined);
    await sendDirectCard(c.waId, c.language, c.providerId!, id);
    return;
  }
  await sendText(c.waId, t(c.language, "dj.failed", { reason: c.language === "en" && reason ? `: ${reason.replace(/\.$/, "")}` : "", link: await portalLink(id) }));
}

const mediaOf = (m: WaInboundMessage) => (m.type === "image" ? m.image : m.type === "video" ? m.video : undefined);

/** Download a WhatsApp photo or video and put it in Hasi storage through the provider's upload endpoint. */
async function upload(providerId: string, m: WaInboundMessage, kind: "photo" | "receipt"): Promise<Photo | null> {
  const media = m.type === "document" && kind === "receipt" ? (m as unknown as { document?: { id?: string } }).document : mediaOf(m);
  if (!media?.id) return null;
  const file = await downloadMedia(media.id);
  if (!file) return null;
  const slot = await api<{ uploadURL?: string; objectPath?: string; uploadTokenId?: string }>(providerId, "POST",
    kind === "receipt" ? "/provider/direct/receipts/upload-url" : "/provider/direct/uploads/request-url",
    { name: `whatsapp-${m.id.slice(-8)}`, size: file.bytes.length, contentType: file.mimeType });
  if (!slot.ok || !slot.data.uploadURL || !slot.data.objectPath || !slot.data.uploadTokenId) return null;
  const put = await whatsappFetch()(slot.data.uploadURL, { method: "PUT", headers: { "content-type": file.mimeType }, body: new Uint8Array(file.bytes) });
  if (!put.ok) return null;
  return { objectPath: slot.data.objectPath, tokenId: slot.data.uploadTokenId };
}

/**
 * Save one incoming photo on the assignment. While the job is in progress (or changes were asked)
 * it is stored as a progress note right away, so it is never lost; after a rejected completion the
 * server takes photos only with the new completion, so it waits in the chat state (2 hours).
 */
async function takePhoto(c: Contact, id: string, m: WaInboundMessage, data: Record<string, unknown>): Promise<boolean> {
  const photo = await upload(c.providerId!, m, "photo");
  if (!photo) return false;
  const caption = (m.type === "image" ? m.image?.caption : m.type === "video" ? m.video?.caption : "") || "";
  const res = await api(c.providerId!, "POST", path(id, "progress"), { text: caption.trim() || t("en", "dj.photo_note"), imageUrls: [photo.objectPath] });
  if (res.ok) data["count"] = Number(data["count"] ?? 0) + 1;
  else if (res.status === 409) data["pending"] = [...((data["pending"] as Photo[] | undefined) ?? []), photo].slice(-20);
  else return false;
  return true;
}

/** Acknowledge a photo, but only once per burst (people send several at once). */
async function ackPhoto(c: Contact, data: Record<string, unknown>, number: string, button: { id: string; title: string }) {
  const last = Number(data["ackAt"] ?? 0);
  data["ackAt"] = Date.now();
  if (Date.now() - last < 10_000) return;
  await sendButtons(c.waId, t(c.language, "dj.photo_saved", { number }), [button]);
}

// ── Finish flow ──────────────────────────────────────────────────────────────

async function askPhotos(c: Contact, a: Assignment, data: Record<string, unknown>) {
  const have = savedPhotos(a).length + ((data["pending"] as Photo[] | undefined)?.length ?? 0);
  await setFlow(c, "dj_done", "photos", data);
  if (have > 0) {
    await sendButtons(c.waId, t(c.language, have === 1 ? "dj.done_photo_have_1" : "dj.done_photos_have", { number: a.assignmentNumber, n: have }), [{ id: "djm:photos_ok", title: t(c.language, "dj.b_continue") }]);
  } else {
    await sendText(c.waId, t(c.language, "dj.need_photo", { number: a.assignmentNumber }));
  }
}

async function askMaterials(c: Contact, data: Record<string, unknown>) {
  await setFlow(c, "dj_done", "materials", data);
  await sendButtons(c.waId, t(c.language, "dj.materials_ask"), [
    { id: "djm:no", title: t(c.language, "dj.b_no_materials") }, { id: "djm:yes", title: t(c.language, "dj.b_receipt") },
  ]);
}

async function sendSummary(c: Contact, a: Assignment, data: Record<string, unknown>) {
  await setFlow(c, "dj_done", "confirm", data);
  const photos = savedPhotos(a).length + ((data["pending"] as Photo[] | undefined)?.length ?? 0);
  const receipts = (data["receipts"] as number[] | undefined) ?? [];
  const materials = receipts.length
    ? t(c.language, "dj.sum_receipts", { n: receipts.length, amount: `AWG ${money(receipts.reduce((s, x) => s + x, 0))}` })
    : t(c.language, "dj.sum_no_materials");
  await sendButtons(c.waId, t(c.language, "dj.summary", {
    number: a.assignmentNumber, photos, desc: String(data["desc"] ?? "").slice(0, 400), price: `AWG ${money(finishPrice(a, data))}`, materials,
  }), [
    { id: "djs:send", title: t(c.language, "dj.b_send") }, { id: "djs:change", title: t(c.language, "dj.b_change") },
    { id: "djs:cancel", title: t(c.language, "intake.btn_cancel") },
  ]);
}

async function startFinish(c: Contact, id: string) {
  let a = await load(c.providerId!, id);
  if (!a?.status) return void sendText(c.waId, t(c.language, "dj.not_found"));
  // Forgot to tap Start: start it for them, then go on.
  if (a.status === "accepted") {
    const res = await api(c.providerId!, "POST", path(id, "start"));
    if (!res.ok) return fail(c, id, res.data.error, res.status);
    a = (await load(c.providerId!, id)) ?? a;
  }
  if (!CAN_FINISH.includes(a.status ?? "")) return void sendDirectCard(c.waId, c.language, c.providerId!, id);
  // No agreed price (price after the work): the provider gives it after the description.
  await askPhotos(c, a, { id, number: a.assignmentNumber });
}

/** After the description: the price when none was agreed, then materials. */
async function afterDesc(c: Contact, a: Assignment, data: Record<string, unknown>) {
  if (price(a) > 0) return askMaterials(c, data);
  await setFlow(c, "dj_done", "price", data);
  await sendText(c.waId, t(c.language, "dj.price_ask", { number: a.assignmentNumber }));
}

async function submit(c: Contact, id: string, data: Record<string, unknown>) {
  const a = await load(c.providerId!, id);
  if (!a?.status) return void sendText(c.waId, t(c.language, "dj.not_found"));
  const pending = (data["pending"] as Photo[] | undefined) ?? [];
  const res = await api(c.providerId!, "POST", path(id, "complete"), {
    finalAmount: finishPrice(a, data), completionDate: arubaToday(), description: String(data["desc"] ?? ""),
    imageUrls: [...savedPhotos(a), ...pending.map((p) => p.objectPath)], imageUploadTokenIds: pending.map((p) => p.tokenId),
  });
  if (!res.ok) {
    // Photos that waited too long (their upload ran out after 2 hours): ask for them again.
    if (pending.length && /upload token/i.test(res.data.error ?? "")) {
      const kept = { ...data };
      delete kept["pending"];
      await setFlow(c, "dj_done", "photos", kept);
      await sendText(c.waId, t(c.language, "dj.photos_again", { number: a.assignmentNumber }));
      return;
    }
    // Otherwise keep the answers: the provider can fix what was refused and send again.
    await fail(c, id, res.data.error, res.status);
    return;
  }
  await setFlow(c, undefined);
  await sendText(c.waId, t(c.language, "dj.sent", { number: a.assignmentNumber }));
}

/** Handle Direct taps, and text or photos while a Direct step is open. False = not a Direct action. */
export async function handleDirect(ctx: Ctx): Promise<boolean> {
  const { contact: c, rid, text, msg: m } = ctx;
  const lang = c.language;
  if (!c.providerId) return false;
  const flow = c.state.flow ?? "";
  const data = { ...(c.state.data ?? {}) } as Record<string, unknown>;
  const flowId = String(data["id"] ?? "");
  const number = String(data["number"] ?? "");

  // ── Taps on a job card or list row ──
  const tap = /^dj:(view|acc|dec|start|photo|done|prob|call):([A-Za-z0-9_-]{3,})$/.exec(rid);
  if (tap) {
    const [, action, id] = tap;
    // Leaving a finish step for another job: photos that were only waiting in the chat are gone.
    if (flow === "dj_done" && flowId && flowId !== id && ((data["pending"] as Photo[] | undefined)?.length ?? 0) > 0) {
      await sendText(c.waId, t(lang, "dj.pending_dropped", { number }));
    }
    if (action === "view") { await setFlow(c, undefined); await sendDirectCard(c.waId, lang, c.providerId, id); return true; }
    const a = await load(c.providerId, id);
    if (!a?.status) { await sendText(c.waId, t(lang, "dj.not_found")); return true; }
    if (action === "acc") {
      const res = await api(c.providerId, "POST", path(id, "accept"));
      if (!res.ok) { await fail(c, id, res.data.error, res.status); return true; }
      await setFlow(c, undefined);
      await sendDirectCard(c.waId, lang, c.providerId, id);
      return true;
    }
    if (action === "dec") {
      await setFlow(c, "dj_decline", "reason", { id, number: a.assignmentNumber });
      await sendButtons(c.waId, t(lang, "dj.decline_ask", { number: a.assignmentNumber }), [
        { id: "djr:busy", title: t(lang, "dj.r_busy") }, { id: "djr:far", title: t(lang, "dj.r_far") }, { id: "djr:other", title: t(lang, "dj.r_other") },
      ]);
      return true;
    }
    if (action === "start") {
      const res = await api(c.providerId, "POST", path(id, "start"));
      if (!res.ok) { await fail(c, id, res.data.error, res.status); return true; }
      // "Send photos while you work": a photo sent right away is saved on this job without
      // tapping 📷 first. Words end this step and go their normal way.
      await setFlow(c, "dj_photos", "send", { id, number: a.assignmentNumber, count: 0 });
      await sendButtons(c.waId, t(lang, "dj.started", { number: a.assignmentNumber }), [
        { id: `dj:photo:${id}`, title: t(lang, "dj.b_photos") }, { id: `dj:done:${id}`, title: t(lang, "dj.b_done") },
      ]);
      return true;
    }
    if (action === "photo") {
      if (!["in_progress", "changes_requested"].includes(a.status)) { await sendDirectCard(c.waId, lang, c.providerId, id); return true; }
      await setFlow(c, "dj_photos", "send", { id, number: a.assignmentNumber, count: 0 });
      await sendText(c.waId, t(lang, "dj.photos_ask", { number: a.assignmentNumber }));
      return true;
    }
    if (action === "done") { await startFinish(c, id); return true; }
    if (action === "call") { await setFlow(c, undefined); await callLucha(c, id, a.assignmentNumber); return true; }
    // prob
    await setFlow(c, "dj_problem", "text", { id, number: a.assignmentNumber });
    if (DIRECT_ACTIVE.includes(a.status) && await isLuchaCase(id)) {
      await sendButtons(c.waId, t(lang, "dj.problem_ask_call", { number: a.assignmentNumber }), [{ id: `dj:call:${id}`, title: t(lang, "dj.b_call") }]);
    } else {
      await sendText(c.waId, t(lang, "dj.problem_ask", { number: a.assignmentNumber }));
    }
    return true;
  }

  const ownTap = /^(djr|djm|djs):/.test(rid);
  if (!flow.startsWith("dj_") || !flowId) return ownTap; // a late tap on a finished step: nothing to do
  // A step left open for hours no longer catches what the provider writes.
  if (Date.now() - Number(data["flowAt"] ?? 0) > FLOW_MAX_MS) {
    await setFlow(c, undefined);
    return ownTap;
  }
  // A tap on something else (the menu, another job's button of the Public flow, a chat button):
  // the Direct step is over and that tap is handled as usual. It is never taken as an answer.
  if (rid && !ownTap) {
    // Photos that were only waiting in the chat (after a rejected completion) are gone: say so.
    if (flow === "dj_done" && ((data["pending"] as Photo[] | undefined)?.length ?? 0) > 0) {
      await sendText(c.waId, t(lang, "dj.pending_dropped", { number }));
    }
    await setFlow(c, undefined);
    return false;
  }
  const isMedia = !!mediaOf(m)?.id;

  // ── Decline: the reason ──
  if (flow === "dj_decline") {
    const preset = /^djr:(busy|far|other)$/.exec(rid);
    if (preset?.[1] === "other") { await sendText(c.waId, t(lang, "dj.reason_ask")); return true; }
    const reason = preset ? t("en", preset[1] === "busy" ? "dj.r_busy" : "dj.r_far") : text.trim();
    if (!reason) { await sendText(c.waId, t(lang, "dj.reason_ask")); return true; }
    const res = await api(c.providerId, "POST", path(flowId, "decline"), { reason: reason.slice(0, 500) });
    if (!res.ok) { await fail(c, flowId, res.data.error, res.status); return true; }
    await setFlow(c, undefined);
    await sendText(c.waId, t(lang, "dj.declined", { number }));
    return true;
  }

  // ── Problem: one message to the Hasi team ──
  if (flow === "dj_problem") {
    if (rid) return false;
    if (!text.trim()) { await sendText(c.waId, t(lang, "dj.type_please")); return true; }
    const res = await api(c.providerId, "POST", path(flowId, "problem"), { message: text.trim().slice(0, 2000) });
    if (!res.ok) { await fail(c, flowId, res.data.error, res.status); return true; }
    await setFlow(c, undefined);
    // A Lucha case: the message went to the organization's conversation (lib/orgProviderReports).
    const org = (res.data as { sentTo?: string; orgName?: string }).sentTo === "organization" ? (res.data as { orgName?: string }).orgName : undefined;
    await sendText(c.waId, org ? t(lang, "dj.problem_sent_case", { number, org }) : t(lang, "dj.problem_sent", { number }));
    return true;
  }

  // ── Photos while working ──
  if (flow === "dj_photos") {
    if (rid === "djm:photos_ok") {
      await setFlow(c, undefined);
      await sendButtons(c.waId, t(lang, Number(data["count"] ?? 0) === 1 ? "dj.photo_done_1" : "dj.photos_done", { number, n: Number(data["count"] ?? 0) }), [{ id: `dj:done:${flowId}`, title: t(lang, "dj.b_done") }]);
      return true;
    }
    if (rid) return false;
    if (!isMedia) {
      // Words instead of a photo: the photo step ends and the message goes its normal way
      // (to a job chat, after "which job?"). It is not swallowed.
      const n = Number(data["count"] ?? 0);
      await setFlow(c, undefined);
      if (n > 0) await sendText(c.waId, t(lang, n === 1 ? "dj.photo_done_1" : "dj.photos_done", { number, n }));
      return false;
    }
    if (!(await takePhoto(c, flowId, m, data))) { await sendText(c.waId, t(lang, "dj.photo_failed")); return true; }
    await ackPhoto(c, data, number, { id: "djm:photos_ok", title: t(lang, "dj.b_thats_all") });
    await setFlow(c, "dj_photos", "send", data);
    return true;
  }

  // ── Finish ──
  if (flow === "dj_done") {
    const step = c.state.step ?? "";
    if (rid === "djs:cancel") { await setFlow(c, undefined); await sendDirectCard(c.waId, lang, c.providerId, flowId); return true; }
    if (step === "photos") {
      if (isMedia) {
        if (!(await takePhoto(c, flowId, m, data))) { await sendText(c.waId, t(lang, "dj.photo_failed")); return true; }
        await ackPhoto(c, data, number, { id: "djm:photos_ok", title: t(lang, "dj.b_continue") });
        await setFlow(c, "dj_done", "photos", data);
        return true;
      }
      if (rid === "djm:photos_ok") {
        const a = await load(c.providerId, flowId);
        if (!a) { await sendText(c.waId, t(lang, "dj.not_found")); return true; }
        if (savedPhotos(a).length + ((data["pending"] as Photo[] | undefined)?.length ?? 0) === 0) { await sendText(c.waId, t(lang, "dj.need_photo", { number })); return true; }
        await setFlow(c, "dj_done", "desc", data);
        await sendText(c.waId, t(lang, "dj.desc_ask"));
        return true;
      }
      if (rid) return false;
      await sendText(c.waId, t(lang, "dj.need_photo", { number }));
      return true;
    }
    if (step === "desc") {
      if (rid) return false;
      if (!text.trim()) { await sendText(c.waId, t(lang, "dj.type_please")); return true; }
      if (tooVague(text)) { await sendText(c.waId, t(lang, "dj.desc_short")); return true; }
      data["desc"] = text.trim().slice(0, 2000);
      const a = await load(c.providerId, flowId);
      if (!a) { await sendText(c.waId, t(lang, "dj.not_found")); return true; }
      await afterDesc(c, a, data);
      return true;
    }
    if (step === "price") {
      if (rid) return false;
      const amount = parseAwg(text);
      // Same limits as the portal and the server (a positive amount, at most AWG 100,000).
      if (amount === null || amount <= 0 || amount > 100000) { await sendText(c.waId, t(lang, "dj.price_bad")); return true; }
      data["price"] = amount;
      await askMaterials(c, data);
      return true;
    }
    if (step === "materials") {
      if (rid === "djm:yes") { await setFlow(c, "dj_done", "receipt", data); await sendText(c.waId, t(lang, "dj.receipt_ask")); return true; }
      if (rid === "djm:no") {
        const a = await load(c.providerId, flowId);
        if (!a) { await sendText(c.waId, t(lang, "dj.not_found")); return true; }
        await sendSummary(c, a, data);
        return true;
      }
      if (rid) return false;
      await askMaterials(c, data);
      return true;
    }
    if (step === "receipt") {
      if (rid) return false;
      if (!isMedia && m.type !== "document") { await sendText(c.waId, t(lang, "dj.receipt_ask")); return true; }
      const up = await upload(c.providerId, m, "receipt");
      if (!up) { await sendText(c.waId, t(lang, "dj.photo_failed")); return true; }
      data["receiptToken"] = up.tokenId;
      await setFlow(c, "dj_done", "receipt_amount", data);
      await sendText(c.waId, t(lang, "dj.receipt_amount"));
      return true;
    }
    if (step === "receipt_amount") {
      if (rid) return false;
      const amount = parseAwg(text);
      if (amount === null || amount <= 0) { await sendText(c.waId, t(lang, "dj.receipt_amount")); return true; }
      const res = await api(c.providerId, "POST", `/provider/direct/jobs/${encodeURIComponent(flowId)}/receipts`,
        { uploadTokenId: String(data["receiptToken"] ?? ""), amountLocal: amount, currency: "AWG", receiptDate: arubaToday() });
      if (!res.ok) {
        await fail(c, flowId, res.data.error, res.status);
        await askMaterials(c, data);
        return true;
      }
      delete data["receiptToken"];
      data["receipts"] = [...((data["receipts"] as number[] | undefined) ?? []), amount];
      await setFlow(c, "dj_done", "materials", data);
      await sendButtons(c.waId, t(lang, "dj.receipt_saved", { amount: `AWG ${money(amount)}` }), [
        { id: "djm:no", title: t(lang, "dj.b_continue") }, { id: "djm:yes", title: t(lang, "dj.b_receipt") },
      ]);
      return true;
    }
    if (step === "confirm") {
      if (rid === "djs:send") { await submit(c, flowId, data); return true; }
      if (rid === "djs:change") { await setFlow(c, "dj_done", "desc", data); await sendText(c.waId, t(lang, "dj.desc_ask")); return true; }
      if (rid) return false;
      const a = await load(c.providerId, flowId);
      if (a) await sendSummary(c, a, data);
      return true;
    }
  }
  return false;
}
