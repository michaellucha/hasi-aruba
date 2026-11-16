/** Hasi Direct assignments on WhatsApp (bot/direct.ts, lib/directNudges.ts). Runs inside whatsapp.test.ts. */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { eq, inArray } from "drizzle-orm";
import {
  db, pool, providerProfilesTable, providerAccountsTable, directClientOrganizationsTable, directAssignmentsTable,
  directAssignmentInvitesTable, mediaUploadTokensTable, directClientOrgProvidersTable, luchaPropertiesTable,
} from "@workspace/db";
import { notify } from "../../lib/notify.js";
import { nudgeKind, sendDirectNudges } from "../../lib/directNudges.js";
import { arubaToday, jobLabel, tooVague } from "../../lib/whatsapp/bot/direct.js";
import { t } from "../../lib/whatsapp/bot/messages.js";
import { buttonIds, configure, h, person, textOf, uid, waitFor } from "./harness.js";

const DINO = "2975550951"; // provider with Hasi Direct access
const STRANGER = "2975550952"; // not a provider
const tag = uid();
const accountId = `acct-dj-${tag}`;
const providerId = `prov-dj-${tag}`;
const orgId = `org-dj-${tag}`;
const dino = person(DINO, "Dino Direct");
const A = {
  main: `asg-dj1-${tag}`, decline: `asg-dj2-${tag}`, due: `asg-dj3-${tag}`, rejected: `asg-dj4-${tag}`,
  place: `asg-dj11-${tag}`, offer: `asg-dj12-${tag}`, twoA: `asg-dj13-${tag}`, twoB: `asg-dj14-${tag}`,
};
const ids = Object.values(A);
const tokens: string[] = [];
const receipts: Array<Record<string, unknown>> = [];

const sentTo = (wa: string) => h.sent.filter((s) => s.to === wa).map((s) => s.body);
const textsTo = (wa: string) => sentTo(wa).map(textOf);
const rowIds = (b: Record<string, unknown>) =>
  ((b["interactive"] as { action?: { sections?: Array<{ rows: Array<{ id: string }> }> } } | undefined)?.action?.sections ?? []).flatMap((s) => s.rows.map((r) => r.id));
const statusOf = async (id: string) => (await pool.query("SELECT status FROM direct_assignments WHERE id = $1", [id])).rows[0]?.status as string;

async function assignment(id: string, number: string, status: string, extra: Record<string, unknown> = {}) {
  await db.insert(directAssignmentsTable).values({
    id, assignmentNumber: number, clientOrgId: orgId, assignmentType: "direct", status, assignedProviderId: providerId,
    propertyName: "Villa Palma 12", title: "Replace the kitchen tap", description: "The mixer tap in the kitchen drips.",
    labourPrice: 150, requestedCompletionDate: "2026-12-20", createdBy: "test@test.invalid", ...extra,
  });
  await db.insert(directAssignmentInvitesTable).values({ id: `inv-${id}`, assignmentId: id, providerId, status: status === "invited" ? "invited" : "accepted" });
}

/** Storage, Meta media and the receipt endpoint (which checks the stored file) are not available in tests. */
function fakes(url: string, init: RequestInit): Promise<Response> | null {
  const json = (o: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(o), { status }));
  if (url.endsWith("/api/provider/direct/uploads/request-url") || url.endsWith("/api/provider/direct/receipts/upload-url")) {
    const id = `tok-dj-${uid()}`;
    tokens.push(id);
    return db.insert(mediaUploadTokensTable).values({
      // Like the real endpoint: the token keeps the content type the bot asked for (photo or video).
      id, objectPath: `/objects/uploads/${id}`, contentType: String((JSON.parse(String(init.body ?? "{}")) as { contentType?: string }).contentType ?? "image/jpeg"), sizeBytes: 3, expiresAt: new Date(Date.now() + 3600e3),
      issuerType: "provider", issuerId: providerId, purpose: "provider_direct_create",
    }).then(() => new Response(JSON.stringify({ uploadURL: `https://storage.test/put/${id}`, objectPath: `/objects/uploads/${id}`, uploadTokenId: id }), { status: 200 }));
  }
  if (/\/api\/provider\/direct\/jobs\/[^/]+\/receipts$/.test(url) && init.method === "POST") {
    receipts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return json({ id: `rc-${uid()}` }, 201);
  }
  if (url.startsWith("https://storage.test/put/")) return Promise.resolve(new Response("", { status: 200 }));
  if (url.includes("graph.facebook.com") && /\/media-dj-v\d+$/.test(url)) return json({ url: "https://lookaside.test/media-dj-video", mime_type: "video/mp4", file_size: 3 });
  if (url.includes("graph.facebook.com") && /\/media-dj-\d+$/.test(url)) return json({ url: "https://lookaside.test/media-dj", mime_type: "image/jpeg", file_size: 3 });
  if (url.startsWith("https://lookaside.test/media-dj-video")) return Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "video/mp4" } }));
  if (url.startsWith("https://lookaside.test/")) return Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } }));
  return null;
}
const photo = (n: number, caption?: string) => ({ type: "image", image: { id: `media-dj-${n}`, mime_type: "image/jpeg", ...(caption ? { caption } : {}) } });
const video = (n: number, caption?: string) => ({ type: "video", video: { id: `media-dj-v${n}`, mime_type: "video/mp4", ...(caption ? { caption } : {}) } });

describe("WhatsApp: Hasi Direct assignments for providers", () => {
  beforeAll(async () => {
    configure(false);
    for (const wa of [DINO, STRANGER]) {
      await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [wa]);
      await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [wa]);
    }
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL WHERE regexp_replace(whatsapp, '\\D', '', 'g') = $1", [DINO]);
    await db.insert(providerAccountsTable).values({ id: accountId, email: `wa-direct-${tag}@example.invalid` });
    await db.insert(providerProfilesTable).values({ id: providerId, accountId, displayName: "Dino Direct", status: "active", whatsapp: "+297 555 0951", hasDirectApproved: true });
    await db.insert(directClientOrganizationsTable).values({ id: orgId, name: "Lucha Test", financeEmail: `f-${tag}@test.invalid` });
    // Providers work for an organization only while they are on its enabled list.
    await db.insert(directClientOrgProvidersTable).values({ id: `cop-dj-${tag}`, clientOrgId: orgId, providerId, enabled: true });
    await assignment(A.main, `HD-T1-${tag}`, "invited");
    await assignment(A.decline, `HD-T2-${tag}`, "invited");
  });

  beforeEach(() => { h.sent = []; h.extra = fakes; configure(false); });

  afterAll(async () => {
    h.extra = null;
    for (const wa of [DINO, STRANGER]) {
      await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [wa]);
      await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [wa]);
      await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [wa]);
    }
    await pool.query("UPDATE direct_assignments SET status = 'cancelled' WHERE id = ANY($1)", [ids]);
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [ids.map((i) => `direct:%${i}%`)]);
    if (tokens.length) await db.delete(mediaUploadTokensTable).where(inArray(mediaUploadTokensTable.id, tokens)).catch(() => {});
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL, status = 'application_incomplete' WHERE id = $1", [providerId]).catch(() => {});
  });

  it("the open-jobs list shows Direct jobs, and the card offers accept or decline", async () => {
    await dino.say("Hi");
    await dino.tap("prov:invites");
    expect(rowIds(dino.last())).toEqual(expect.arrayContaining([`dj:view:${A.main}`, `dj:view:${A.decline}`]));
    h.sent = [];
    await dino.pick(`dj:view:${A.main}`);
    const card = textOf(dino.last());
    expect(card).toContain(`HD-T1-${tag}`);
    expect(card).toContain("Lucha Test");
    expect(card).toContain("Villa Palma 12");
    expect(card).toContain("AWG 150");
    expect(buttonIds(dino.last())).toEqual([`dj:acc:${A.main}`, `dj:dec:${A.main}`]);
  });

  it("accept, then 'Finish job' without tapping Start: it starts and asks for what is missing, one thing at a time", async () => {
    await dino.tap(`dj:acc:${A.main}`);
    expect(await statusOf(A.main)).toBe("accepted");
    expect(buttonIds(dino.last())).toEqual([`dj:start:${A.main}`, `dj:prob:${A.main}`]);

    h.sent = [];
    await dino.tap(`dj:done:${A.main}`); // forgot Start
    expect(await statusOf(A.main)).toBe("in_progress");
    expect(textOf(dino.last())).toBe(t("en", "dj.need_photo", { number: `HD-T1-${tag}` }));

    // Words instead of a photo: the photo is asked again; nothing is sent to a chat.
    h.sent = [];
    await dino.say("it is done");
    expect(textsTo(DINO)).toEqual([t("en", "dj.need_photo", { number: `HD-T1-${tag}` })]);

    // Two photos in one burst: saved on the job, one acknowledgement.
    h.sent = [];
    await dino.send(photo(1, "New tap in place"));
    await dino.send(photo(2));
    expect(sentTo(DINO)).toHaveLength(1);
    expect(buttonIds(dino.last())).toEqual(["djm:photos_ok"]);
    const notes = (await pool.query("SELECT progress_notes_json FROM direct_assignments WHERE id = $1", [A.main])).rows[0].progress_notes_json as string;
    expect(JSON.parse(notes)).toHaveLength(2);
    expect(notes).toContain("New tap in place");

    h.sent = [];
    await dino.tap("djm:photos_ok");
    expect(textOf(dino.last())).toBe(t("en", "dj.desc_ask"));
    await dino.say("done");
    expect(textOf(dino.last())).toBe(t("en", "dj.desc_short"));
    await dino.say("Replaced the kitchen mixer tap and checked that nothing leaks under the sink.");
    expect(buttonIds(dino.last())).toEqual(["djm:no", "djm:yes"]);

    // A receipt: photo, then the amount.
    await dino.tap("djm:yes");
    expect(textOf(dino.last())).toBe(t("en", "dj.receipt_ask"));
    await dino.send(photo(3));
    expect(textOf(dino.last())).toBe(t("en", "dj.receipt_amount"));
    await dino.say("a lot");
    expect(textOf(dino.last())).toBe(t("en", "dj.receipt_amount"));
    await dino.say("45");
    expect(receipts.at(-1)).toMatchObject({ amountLocal: 45, currency: "AWG", receiptDate: arubaToday() });
    expect(textOf(dino.last())).toContain("AWG 45");

    await dino.tap("djm:no");
    const summary = textOf(dino.last());
    expect(summary).toContain("Photos: 2");
    expect(summary).toContain("AWG 150");
    expect(summary).toContain("1 receipt(s), AWG 45");
    expect(buttonIds(dino.last())).toEqual(["djs:send", "djs:change", "djs:cancel"]);

    h.sent = [];
    await dino.tap("djs:send");
    expect(textsTo(DINO)).toEqual([t("en", "dj.sent", { number: `HD-T1-${tag}` })]);
    const done = (await pool.query("SELECT status, completion_final_amount, completion_date, completion_description, completion_images_json FROM direct_assignments WHERE id = $1", [A.main])).rows[0];
    expect(done.status).toBe("provider_marked_complete");
    expect(Number(done.completion_final_amount)).toBe(150);
    expect(done.completion_date).toBe(arubaToday());
    expect(done.completion_description).toContain("mixer tap");
    expect(JSON.parse(done.completion_images_json)).toHaveLength(2);
    // The flow is over: the card now says it waits for review, with no buttons.
    await dino.tap(`dj:view:${A.main}`);
    expect(textOf(dino.last())).toContain(t("en", "dj.s_review"));
    expect(dino.last()["type"]).toBe("text");
  });

  it("'changes requested' arrives as the job card; fixing reuses the saved photos", async () => {
    await dino.tap("prov:alerts_on");
    await pool.query("UPDATE direct_assignments SET status = 'changes_requested', changes_requested_notes = 'Please add a photo under the sink', changes_requested_at = now() WHERE id = $1", [A.main]);
    h.sent = [];
    await notify({ recipientType: "provider", recipientId: providerId, eventKey: `direct:${A.main}:changes_requested:${Date.now()}`, title: "Changes Requested", body: "x", linkPath: `/provider/direct/${A.main}` });
    // (notify() mirrors to WhatsApp in the background)
    const card = await waitFor(() => sentTo(DINO).find((b) => buttonIds(b).includes(`dj:done:${A.main}`)));
    expect(textOf(card)).toContain("Please add a photo under the sink");
    expect(buttonIds(card)).toEqual([`dj:done:${A.main}`, `dj:prob:${A.main}`]);

    // Outside the 24-hour window: the template's button opens this job, not the list of Public jobs.
    await pool.query("UPDATE wa_contacts SET last_inbound_at = now() - interval '30 hours' WHERE wa_id = $1", [DINO]);
    h.sent = [];
    await notify({ recipientType: "provider", recipientId: providerId, eventKey: `direct:${A.main}:changes_requested:${Date.now()}b`, title: "Changes Requested", body: "x", linkPath: `/provider/direct/${A.main}` });
    const template = await waitFor(() => sentTo(DINO).find((b) => b["type"] === "template"));
    expect(JSON.stringify(template)).toContain(`dj:view:${A.main}`);
    expect(JSON.stringify(template)).not.toContain("prov:invites");

    h.sent = [];
    await dino.tap(`dj:done:${A.main}`);
    expect(textOf(dino.last())).toBe(t("en", "dj.done_photos_have", { number: `HD-T1-${tag}`, n: 2 }));
    await dino.send(photo(4, "Under the sink, dry"));
    await dino.tap("djm:photos_ok");
    await dino.say("Added the photo under the sink and tightened the connection once more.");
    await dino.tap("djm:no");
    expect(textOf(dino.last())).toContain("Photos: 3");
    await dino.tap("djs:send");
    expect(await statusOf(A.main)).toBe("provider_marked_complete");
  });

  it("a rejected completion takes new photos with the new completion", async () => {
    await assignment(A.rejected, `HD-T4-${tag}`, "completion_rejected", { rejectionNotes: "Photos are too dark", rejectionAt: new Date() });
    await dino.tap(`dj:view:${A.rejected}`);
    expect(textOf(dino.last())).toContain("Photos are too dark");
    await dino.tap(`dj:done:${A.rejected}`);
    expect(textOf(dino.last())).toBe(t("en", "dj.need_photo", { number: `HD-T4-${tag}` }));
    await dino.send(photo(5));
    await dino.tap("djm:photos_ok");
    await dino.say("Took new photos in daylight, the repair itself is unchanged and working.");
    await dino.tap("djm:no");
    expect(textOf(dino.last())).toContain("Photos: 1");
    await dino.tap("djs:send");
    expect(await statusOf(A.rejected)).toBe("provider_marked_complete");
  });

  it("decline asks for the reason and saves it; a problem goes to the Hasi team", async () => {
    await dino.tap(`dj:dec:${A.decline}`);
    expect(buttonIds(dino.last())).toEqual(["djr:busy", "djr:far", "djr:other"]);
    // Hasi Check: a tap on something else is not an answer. The job is not declined.
    await dino.tap("prov:invites", "Open jobs");
    expect((await pool.query("SELECT status FROM direct_assignment_invites WHERE assignment_id = $1", [A.decline])).rows[0].status).toBe("invited");
    expect(rowIds(dino.last())).toContain(`dj:view:${A.decline}`); // the list they asked for
    // And the next words are not taken as the reason either: the step is over.
    await dino.say("Buenas, una pregunta sobre otro trabajo");
    expect((await pool.query("SELECT status FROM direct_assignment_invites WHERE assignment_id = $1", [A.decline])).rows[0].status).toBe("invited");
    await dino.tap(`dj:dec:${A.decline}`);
    await dino.tap("djr:other");
    expect(textOf(dino.last())).toBe(t("en", "dj.reason_ask"));
    await dino.say("I am off the island that week");
    expect(textOf(dino.last())).toBe(t("en", "dj.declined", { number: `HD-T2-${tag}` }));
    const inv = (await pool.query("SELECT status, notes FROM direct_assignment_invites WHERE assignment_id = $1", [A.decline])).rows[0];
    expect(inv.status).toBe("declined");
    expect(inv.notes).toBe("I am off the island that week");
    expect(await statusOf(A.decline)).toBe("declined");
    await dino.tap(`dj:view:${A.decline}`);
    expect(textOf(dino.last())).toBe(t("en", "dj.not_found"));

    await assignment(A.due, `HD-T3-${tag}`, "accepted", { requestedCompletionDate: arubaToday() });
    await dino.tap(`dj:prob:${A.due}`);
    await dino.say("The owner is not home and I have no key");
    expect(textOf(dino.last())).toBe(t("en", "dj.problem_sent", { number: `HD-T3-${tag}` }));
    const audit = await pool.query("SELECT 1 FROM direct_assignment_audit WHERE assignment_id = $1 AND action = 'problem_report' LIMIT 1", [A.due]);
    expect(audit.rowCount).toBe(1);
  });

  it("an open step does not swallow messages, expires, and a job that changed meanwhile shows its card", async () => {
    const id = `asg-dj5-${tag}`;
    ids.push(id);
    await assignment(id, `HD-T5-${tag}`, "in_progress");
    // Photo step: words end it and are handled the normal way (here: no open chat, so not a Direct reply).
    await dino.tap(`dj:photo:${id}`);
    await dino.send(photo(6));
    h.sent = [];
    await dino.say("Hola, llego a las 3 a la otra casa");
    const state1 = (await pool.query("SELECT state FROM wa_contacts WHERE wa_id = $1", [DINO])).rows[0].state;
    expect(state1.flow).toBeUndefined();
    expect(textsTo(DINO)).toContain(t("en", "dj.photo_done_1", { number: `HD-T5-${tag}` }));
    expect(textsTo(DINO)).not.toContain(t("en", "dj.photos_ask", { number: `HD-T5-${tag}` }));
    // Finish flow left open for more than two hours: the next text is not taken as the description.
    await dino.tap(`dj:done:${id}`);
    await dino.tap("djm:photos_ok");
    expect(textOf(dino.last())).toBe(t("en", "dj.desc_ask"));
    await pool.query("UPDATE wa_contacts SET state = jsonb_set(state, '{data,flowAt}', to_jsonb($2::bigint)) WHERE wa_id = $1", [DINO, Date.now() - 3 * 3600e3]);
    h.sent = [];
    await dino.say("Mañana paso por la otra casa a revisar el techo con el dueño");
    expect((await pool.query("SELECT state FROM wa_contacts WHERE wa_id = $1", [DINO])).rows[0].state.flow).toBeUndefined();
    expect(textsTo(DINO).some((x) => x === t("en", "dj.materials_ask"))).toBe(false);
    // A late tap on a button of that step does nothing (no menu).
    h.sent = [];
    await dino.tap("djs:send");
    expect(sentTo(DINO)).toHaveLength(0);
    // The job is cancelled while the provider is at the summary: Send shows the card, no English server text.
    await dino.tap(`dj:done:${id}`);
    await dino.tap("djm:photos_ok");
    await dino.say("Replaced the broken tap and tested that the water runs without leaking.");
    await dino.tap("djm:no");
    await pool.query("UPDATE direct_assignments SET status = 'cancelled' WHERE id = $1", [id]);
    h.sent = [];
    await dino.tap("djs:send");
    expect(textsTo(DINO).join(" ")).not.toMatch(/Assignment must be|That did not work/);
    expect(textsTo(DINO).join(" ")).toContain(t("en", "dj.s_closed"));
    expect((await pool.query("SELECT state FROM wa_contacts WHERE wa_id = $1", [DINO])).rows[0].state.flow).toBeUndefined();
    // A job reported without a price (price after the work): the provider gives it after the
    // description, and it is sent as the completion amount. No message to the Hasi team.
    const noPrice = `asg-dj6-${tag}`;
    ids.push(noPrice);
    await assignment(noPrice, `HD-T6-${tag}`, "in_progress", { labourPrice: null });
    await dino.tap(`dj:done:${noPrice}`);
    expect(textOf(dino.last())).toBe(t("en", "dj.need_photo", { number: `HD-T6-${tag}` }));
    await dino.send(photo(7));
    await dino.tap("djm:photos_ok");
    await dino.say("Cleared the blocked AC drain and checked that the water runs off outside.");
    expect(textOf(dino.last())).toBe(t("en", "dj.price_ask", { number: `HD-T6-${tag}` }));
    await dino.say("a fair price");
    expect(textOf(dino.last())).toBe(t("en", "dj.price_bad"));
    await dino.say("120");
    expect(buttonIds(dino.last())).toEqual(["djm:no", "djm:yes"]);
    await dino.tap("djm:no");
    expect(textOf(dino.last())).toContain("AWG 120");
    await dino.tap("djs:send");
    const priced = (await pool.query("SELECT status, completion_final_amount FROM direct_assignments WHERE id = $1", [noPrice])).rows[0];
    expect(priced.status).toBe("provider_marked_complete");
    expect(Number(priced.completion_final_amount)).toBe(120);
    expect((await pool.query("SELECT count(*)::int AS n FROM notifications WHERE event_key LIKE $1", [`direct:no-price:${noPrice}:%`])).rows[0].n).toBe(0);
  });

  it("a photo sent right after Start is saved on that job, without tapping 📷 first", async () => {
    const id = `asg-dj15-${tag}`;
    ids.push(id);
    await assignment(id, `HD-T19-${tag}`, "accepted");
    await dino.tap(`dj:start:${id}`);
    expect(await statusOf(id)).toBe("in_progress");
    h.sent = [];
    await dino.send(photo(8, "Old pipe, before"));
    expect(textsTo(DINO).join(" ")).not.toContain(t("en", "chat.which_job"));
    const notes = (await pool.query("SELECT progress_notes_json FROM direct_assignments WHERE id = $1", [id])).rows[0].progress_notes_json as string;
    expect(notes).toContain("Old pipe, before");
    // A video of the work is saved the same way, as a video.
    await dino.send(video(1, "Water running again"));
    const withVideo = JSON.parse((await pool.query("SELECT progress_notes_json FROM direct_assignments WHERE id = $1", [id])).rows[0].progress_notes_json as string) as Array<{ text: string; imagesJson: Array<{ mediaType: string }> }>;
    expect(withVideo.find((n) => n.text === "Water running again")?.imagesJson[0]?.mediaType).toBe("video");
    expect(textsTo(DINO).join(" ")).not.toContain(t("en", "chat.which_job"));
    // Words after that end the photo step and go their normal way.
    await dino.say("On my way to get the part");
    expect((await pool.query("SELECT state FROM wa_contacts WHERE wa_id = $1", [DINO])).rows[0].state.flow).toBeUndefined();
  });

  it("someone who is not the provider cannot open or change a Direct job", async () => {
    const stranger = person(STRANGER, "Not A Provider");
    await stranger.tap(`dj:acc:${A.due}`);
    await stranger.tap(`dj:done:${A.due}`);
    expect(await statusOf(A.due)).toBe("accepted");
    expect(sentTo(STRANGER).map(textOf).join(" ")).not.toContain(`HD-T3-${tag}`);
  });

  it("reminders: one per job per day, in working hours, and the right kind", async () => {
    const at = (hhmm: string) => new Date(`${arubaToday()}T${hhmm}:00-04:00`);
    const today = arubaToday();
    const yesterday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(new Date(Date.now() - 86400e3));
    const base = { invited_at: null, changes_requested_at: null, rejection_at: null };
    expect(nudgeKind({ ...base, status: "accepted", due: today }, at("09:00"))).toBe("start");
    expect(nudgeKind({ ...base, status: "in_progress", due: today }, at("09:00"))).toBeNull();
    expect(nudgeKind({ ...base, status: "in_progress", due: today }, at("15:00"))).toBe("finish");
    expect(nudgeKind({ ...base, status: "in_progress", due: yesterday }, at("09:00"))).toBe("overdue");
    expect(nudgeKind({ ...base, status: "accepted", due: "2099-01-01" }, at("09:00"))).toBeNull();
    expect(nudgeKind({ ...base, status: "invited", due: today, invited_at: new Date(at("09:00").getTime() - 4 * 3600e3) }, at("09:00"))).toBe("answer");
    expect(nudgeKind({ ...base, status: "invited", due: today, invited_at: new Date(at("09:00").getTime() - 3600e3) }, at("09:00"))).toBeNull();
    expect(nudgeKind({ ...base, status: "changes_requested", due: today, changes_requested_at: new Date(at("09:00").getTime() - 21 * 3600e3) }, at("09:00"))).toBe("fix");
    expect(nudgeKind({ ...base, status: "provider_marked_complete", due: yesterday }, at("09:00"))).toBeNull();

    const mine = async () => (await pool.query("SELECT event_key, title FROM notifications WHERE event_key LIKE $1", [`direct:nudge:%:${A.due}:%`])).rows;
    await sendDirectNudges(at("06:30")); // too early
    expect(await mine()).toHaveLength(0);
    await pool.query("UPDATE wa_contacts SET last_inbound_at = now() WHERE wa_id = $1", [DINO]);
    h.sent = [];
    await sendDirectNudges(at("10:00"));
    expect(await mine()).toEqual([{ event_key: `direct:nudge:start:${A.due}:${providerId}:${today}`, title: "Direct job due: time to start" }]);
    // The WhatsApp message is the job card with Start.
    const nudge = await waitFor(() => sentTo(DINO).find((b) => buttonIds(b).length > 0));
    expect(buttonIds(nudge)).toEqual([`dj:start:${A.due}`, `dj:prob:${A.due}`]);
    h.sent = [];
    await sendDirectNudges(at("11:00")); // same day: nothing more
    expect(await mine()).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 300));
    expect(sentTo(DINO)).toHaveLength(0);
    await sendDirectNudges(at("19:00")); // evening: nothing
    expect(await mine()).toHaveLength(1);
  });

  it("after accepting, the card shows the address, map and location note; before, only the home's name", async () => {
    const prop = `lp-dj-${tag}`;
    await db.insert(luchaPropertiesTable).values({ id: prop, name: "Villa Palma 12", address: "Palm Beach 12, Noord", createdBy: "test@test.invalid" });
    const extra = { luchaPropertyId: prop, mapLink: "https://maps.example/palma12", locationNote: "Gate on the left side" };
    await assignment(A.place, `HD-T15-${tag}`, "accepted", { ...extra, requestedCompletionDate: "2099-01-01" });
    await assignment(A.offer, `HD-T16-${tag}`, "invited", { ...extra, requestedCompletionDate: "2099-01-01" });
    h.sent = [];
    await dino.pick(`dj:view:${A.place}`);
    const card = textOf(dino.last());
    expect(card).toContain("🏠 Palm Beach 12, Noord");
    expect(card).toContain("https://maps.example/palma12");
    expect(card).toContain("📝 Gate on the left side");
    h.sent = [];
    await dino.pick(`dj:view:${A.offer}`);
    const offer = textOf(dino.last());
    expect(offer).toContain("📍 Villa Palma 12");
    expect(offer).not.toContain("Palm Beach 12");
    expect(offer).not.toContain("maps.example");
    await pool.query("UPDATE direct_assignments SET status = 'cancelled' WHERE id = ANY($1)", [[A.place, A.offer]]);
  });

  it("two jobs due the same day: one WhatsApp list instead of a card per job (the bell still gets each)", async () => {
    const today = arubaToday();
    await assignment(A.twoA, `HD-T17-${tag}`, "accepted", { requestedCompletionDate: today, propertyName: "Safir 4", title: "AC leaking" });
    await assignment(A.twoB, `HD-T18-${tag}`, "accepted", { requestedCompletionDate: today, propertyName: "Gold Coast 148", title: "Pool pump" });
    await pool.query("UPDATE wa_contacts SET last_inbound_at = now() WHERE wa_id = $1", [DINO]);
    h.sent = [];
    await sendDirectNudges(new Date(`${today}T12:00:00-04:00`));
    const bells = (await pool.query("SELECT event_key FROM notifications WHERE event_key LIKE ANY($1)", [[`direct:nudge:%:${A.twoA}:%`, `direct:nudge:%:${A.twoB}:%`]])).rows;
    expect(bells).toHaveLength(2);
    await new Promise((r) => setTimeout(r, 300));
    const lists = sentTo(DINO).filter((b) => rowIds(b).length > 0);
    expect(lists).toHaveLength(1);
    expect(rowIds(lists[0])).toEqual(expect.arrayContaining([`dj:view:${A.twoA}`, `dj:view:${A.twoB}`]));
    expect(textOf(lists[0])).toMatch(/^Jobs that need you today: \d+\./);
    // No separate job card for either job in this run.
    expect(sentTo(DINO).filter((b) => buttonIds(b).some((id) => id.endsWith(A.twoA) || id.endsWith(A.twoB)) && rowIds(b).length === 0)).toHaveLength(0);
    await pool.query("UPDATE direct_assignments SET status = 'cancelled' WHERE id = ANY($1)", [[A.twoA, A.twoB]]);
  });

  it("job labels in lists: home and issue, short enough for WhatsApp", () => {
    expect(jobLabel("Safir 4", "AC leaking")).toBe("Safir 4 · AC leaking");
    expect(jobLabel(null, "AC leaking")).toBe("AC leaking");
    expect(jobLabel("Villa", "x".repeat(100)).length).toBeLessThanOrEqual(72);
  });

  it("a stock phrase or a few words is not a description", () => {
    for (const s of ["done", "Job done.", "Trabajo terminado", "listo", "fixed the tap", "cla"]) expect(tooVague(s), s).toBe(true);
    for (const s of ["Replaced the kitchen tap and checked for leaks", "Cambié la llave de la cocina y revisé que no gotee"]) expect(tooVague(s), s).toBe(false);
  });
});
