/**
 * Hasi Check's break scenarios (report whatsapp-bot-44ba85a): typing instead of tapping,
 * menus, cancel, reactions, voice notes, stuck sends, Papiamento, help. Runs inside whatsapp.test.ts.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import crypto from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import { db, pool, customerRequestsTable, jobMessagesTable, jobConversationsTable } from "@workspace/db";
import request from "supertest";
import app from "../../app.js";
import { buttonIds, configure, h, person, textOf } from "./harness.js";
import { t } from "../../lib/whatsapp/bot/messages.js";

const N = ["2975550701", "2975550702", "2975550703", "2975550704", "2975550705", "2975550706", "2975550707", "2975550708",
  "2975550709", "2975550710", "2975550711", "2975550712", "2975550713", "2975550714", "2975550715", "2975550716", "2975550717"];
/** Button or list row titles of a sent menu. */
function titles(b: Record<string, unknown>): string[] {
  const i = b["interactive"] as { action: { buttons?: Array<{ reply: { title: string } }>; sections?: Array<{ rows: Array<{ title: string }> }> } } | undefined;
  return i?.action.buttons?.map((x) => x.reply.title) ?? i?.action.sections?.flatMap((s) => s.rows.map((r) => r.title)) ?? [];
}
const to = (wa: string) => h.sent.filter((s) => s.to === wa);
const texts = (wa: string) => to(wa).map((s) => textOf(s.body));

async function cleanup() {
  await pool.query("UPDATE customer_requests SET customer_id = NULL WHERE customer_id IN (SELECT id FROM customer_accounts WHERE whatsapp_id = ANY($1) OR email LIKE 'wa-acct-%@example.invalid')", [N]);
  await pool.query("DELETE FROM customer_accounts WHERE whatsapp_id = ANY($1) OR email LIKE 'wa-acct-%@example.invalid'", [N]);
  await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = ANY($1)", [N]);
  await pool.query("DELETE FROM wa_router_menus WHERE wa_id = ANY($1)", [N]);
  await pool.query("DELETE FROM wa_router_held WHERE wa_id = ANY($1)", [N]);
  await pool.query("DELETE FROM wa_messages WHERE wa_id = ANY($1)", [N]);
  await pool.query("DELETE FROM wa_contacts WHERE wa_id = ANY($1)", [N]);
  await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE regexp_replace(whatsapp, '\\D', '', 'g') = ANY($1) AND status <> 'cancelled'", [N]);
}

/** Walk a Hasi-only first-time customer to a given intake step. */
async function toStep(p: ReturnType<typeof person>, step: "problem" | "area" | "urgency") {
  await p.say("Hello, I need help");
  if (step === "problem") return;
  await p.say("Bathroom tap keeps dripping all night");
  if (step === "area") return;
  await p.pick("area:area-001");
}

const ASK_PROBLEM = /What (is|'s) the problem/;

describe("WhatsApp robustness (Hasi Check break scenarios)", () => {
  beforeAll(cleanup);
  beforeEach(() => { h.sent = []; configure(false); });
  afterAll(async () => {
    await cleanup();
    await db.delete(customerRequestsTable).where(like(customerRequestsTable.email, "wa-robust-%@example.invalid")).catch(() => {});
  });

  it("menu: typed words or numbers pick the service, and Hasi starts fresh", async () => {
    const p = person(N[0]);
    await toStep(p, "area"); // Hasi state: intake, area step
    configure(true); // now Aruba Theory shares the number too
    await p.say("menu");
    expect(buttonIds(p.last())).toEqual(["route:aruba-theory", "route:hasi"]);
    await p.say("2");
    // Fresh start, not the old intake step: a first-time customer is asked for the problem.
    expect(textOf(p.last())).toMatch(ASK_PROBLEM);

    await p.say("menu");
    h.sent = [];
    await p.say("home repairs");
    expect(textOf(p.last())).toMatch(ASK_PROBLEM);
  });

  it("a stranger who writes twice before choosing gets one question after choosing", async () => {
    configure(true);
    const p = person(N[1]);
    await p.say("hello?");
    await p.say("anyone there?");
    h.sent = [];
    await p.tap("route:hasi", "Home repairs");
    expect(texts(N[1]).filter((x) => ASK_PROBLEM.test(x))).toHaveLength(1);
    expect(texts(N[1]).join(" ")).not.toMatch(/can't read/);
  });

  it("cancel typed as a sentence cancels; more words at the place step add to the problem", async () => {
    const p = person(N[2]);
    await toStep(p, "area");
    await p.say("Cancel please");
    expect(textOf(p.last())).toMatch(/nothing was sent/i);

    await toStep(p, "area");
    await p.say("It is the one in the guest bathroom");
    expect(buttonIds(p.last())).toContain("area:area-001"); // still asking for the place
    const r = await pool.query("SELECT state FROM wa_contacts WHERE wa_id = $1", [N[2]]);
    expect(r.rows[0].state.data.description).toContain("guest bathroom");
    expect(r.rows[0].state.data.description).toContain("dripping");
  });

  it("accepts typed answers instead of buttons", async () => {
    const p = person(N[3]);
    await toStep(p, "urgency");
    await p.say("today");
    expect(buttonIds(p.last())).toEqual(["confirm:send", "confirm:change"]);
    await p.say("send");
    expect(textOf(p.last())).toMatch(/received/);
  });

  it("a send interrupted by a restart is offered again after two minutes", async () => {
    const p = person(N[4]);
    await toStep(p, "urgency");
    await p.tap("urg:no");
    await pool.query(
      `UPDATE wa_contacts SET state = jsonb_set(jsonb_set(state, '{step}', '"submitting"'), '{data,submittingAt}', to_jsonb((extract(epoch from now()) * 1000 - 180000)::bigint)) WHERE wa_id = $1`,
      [N[4]]);
    await p.say("hola?");
    expect(buttonIds(p.last())).toEqual(["confirm:send", "confirm:change"]);
  });

  it("reactions get no answer; thanks gets a short one; a voice message we can't hear is explained", async () => {
    const p = person(N[5]);
    await p.say("Hello");
    expect(textOf(p.last())).toMatch(ASK_PROBLEM);
    await p.say("cancel");
    h.sent = [];
    await p.send({ type: "reaction", reaction: { message_id: "wamid.x", emoji: "👍" } });
    expect(to(N[5])).toHaveLength(0);
    await p.say("gracias");
    expect(textOf(p.last())).toMatch(/welcome|gusto/);
    expect(buttonIds(p.last())).toEqual([]);
    h.sent = [];
    // No OpenAI and no media in the test: the voice message can't be turned into text.
    await p.send({ type: "audio", audio: { id: "voice-x", voice: true } });
    expect(textOf(p.last())).toBe(t("en", "intake.voice_failed"));
  });

  it("typing a language name switches language and asks the same question again", async () => {
    const p = person(N[1]);
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [N[1]]);
    await p.say("Hello, I need help");
    expect(textOf(p.last())).toMatch(ASK_PROBLEM);
    await p.say("Papiamento");
    const r = await pool.query("SELECT language FROM wa_contacts WHERE wa_id = $1", [N[1]]);
    expect(r.rows[0].language).toBe("pap");
    expect(textOf(p.last())).toContain(t("pap", "intake.ask_problem").split("\n")[0]);
  });

  it("Papiamento: recognised from the words, and the problem starts the job", async () => {
    const p = person(N[6]);
    await p.say("Bon dia, mi tin un problema");
    const r = await pool.query("SELECT language FROM wa_contacts WHERE wa_id = $1", [N[6]]);
    expect(r.rows[0].language).toBe("pap");
    expect(textOf(p.last())).toContain(t("pap", "intake.ask_problem").split("\n")[0]);
    expect(buttonIds(p.last())).toEqual(["menu:help"]); // "Talk to a person" on the first question
    await p.say("Mi aircon no ta traha");
    expect(buttonIds(p.last())).toContain("area:area-001");
  });

  it("'talk to a person' with an open request sends the next message to the Hasi team", async () => {
    const p = person(N[7]);
    await toStep(p, "urgency");
    await p.tap("urg:no");
    await p.tap("confirm:send");
    const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.whatsapp, `+${N[7]}`));
    // A request made on WhatsApp is already followed there: its status page does not offer to link it.
    const page = await request(app).get(`/api/requests/status/${req.statusToken}`);
    expect(page.body.whatsappLinked).toBe(true);
    expect(page.body.whatsappLink).toBeUndefined();
    // The customer conversation is created right after the request (fire-and-forget on the website path).
    for (let i = 0; i < 40; i++) {
      const c = await db.select().from(jobConversationsTable).where(eq(jobConversationsTable.requestId, req.id));
      if (c.length) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    await p.say("help");
    expect(textOf(p.last())).toMatch(/Type your question/);
    await p.say("Can the provider come after 5pm?");
    const convs = await db.select().from(jobConversationsTable).where(eq(jobConversationsTable.requestId, req.id));
    const msgs = await db.select().from(jobMessagesTable).where(inArray(jobMessagesTable.conversationId, convs.map((c) => c.id)));
    expect(msgs.some((m) => m.body === "Can the provider come after 5pm?" && m.senderType === "customer")).toBe(true);
    expect(textOf(p.last())).toMatch(/reached the Hasi team/);
  });

  // ── A real chat (15 Nov): "Hola" got an English menu, the language was asked again, "Talk to
  //    someone" pointed to a button that was not there, and "Do I have to wait?" got no answer. ──

  it("the first menu follows the greeting: Hola → Spanish, and Hasi does not ask the language again", async () => {
    configure(true);
    const p = person(N[8]);
    await p.say("Hola");
    expect(textOf(p.last())).toContain("Te damos la bienvenida a Sync Technologies");
    expect(textOf(p.last())).toContain("2. Reparaciones de casa");
    expect(titles(p.last())).toEqual(["Examen teórico", "Reparaciones de casa"]);
    expect(buttonIds(p.last())).toEqual(["route:aruba-theory", "route:hasi"]);
    h.sent = [];
    await p.tap("route:hasi", "Reparaciones de casa");
    const all = texts(N[8]);
    expect(all.join(" ")).not.toMatch(/Which language|Ki idioma/);
    expect(all.filter((x) => x.includes(t("es", "intake.ask_problem").split("\n")[0]))).toHaveLength(1);
  });

  it("a tapped Spanish label alone sets the language (nothing typed before)", async () => {
    configure(true);
    const p = person(N[9]);
    await p.say("menú"); // the Spanish menu word: Spanish menu, and nothing is kept waiting
    expect(titles(p.last())).toEqual(["Examen teórico", "Reparaciones de casa"]);
    h.sent = [];
    await p.tap("route:hasi", "Reparaciones de casa");
    const r = await pool.query("SELECT language FROM wa_contacts WHERE wa_id = $1", [N[9]]);
    expect(r.rows[0].language).toBe("es");
    expect(texts(N[9]).join(" ")).not.toMatch(/Which language|Ki idioma/);
    // Typing the Spanish label also picks the service.
    await p.say("menú");
    h.sent = [];
    await p.say("Reparaciones de casa");
    expect(texts(N[9]).join(" ")).toContain(t("es", "intake.ask_problem").split("\n")[0]);
  });

  it("Bon dia gets the Papiamento menu; an unknown greeting keeps the English one", async () => {
    configure(true);
    const p = person(N[10]);
    await p.say("Bon dia");
    expect(textOf(p.last())).toContain("Bon bini na Sync Technologies");
    expect(titles(p.last())).toEqual(["Examen di rijbewijs", "Drecha cas"]);
    await pool.query("DELETE FROM wa_router_menus WHERE wa_id = $1", [N[10]]);
    await pool.query("DELETE FROM wa_router_held WHERE wa_id = $1", [N[10]]);
    h.sent = [];
    await p.say("?");
    expect(textOf(p.last())).toContain("Welcome to Sync Technologies");
    expect(titles(p.last())).toEqual(["Driving theory exam", "Home repairs"]);
  });

  // ── Persona run (Hasi Check, 15 Nov): Shon Andres, 79, types instead of tapping ──

  it("an older customer who answers in his own words gets through, and can ask for a person at any time", async () => {
    const p = person(N[15], "Shon Andres");
    await p.say("bon dia");
    await p.say("bon dia mi yu. ami ta Andres, mi tin 79 aña. e airco den mi kamber ta gotia awa riba suela y e no ta frieu mas. mi nieta a pone e telefon aki");
    // The place inside a sentence is understood, and the directions stay with the job.
    h.sent = [];
    await p.say("santa cruz, pariba di e misa");
    expect(buttonIds(p.last())).toEqual(["urg:yes", "urg:no"]);
    // Asking for a person in a sentence: help, and the open question again (the request is kept).
    h.sent = [];
    await p.say("mi kier papia cu un hende por fabor");
    expect(texts(N[15])[0]).toBe(t("pap", "help.in_intake"));
    expect(buttonIds(p.last())).toEqual(["urg:yes", "urg:no"]);
    // "mi cuenta" is answered in the middle of the request, which carries on.
    h.sent = [];
    await p.say("mi cuenta");
    expect(texts(N[15]).join(" ")).toMatch(/\/account\/wa\/[a-f0-9]{48}/);
    // Words that are neither yes nor no: the question again, with how to answer it.
    h.sent = [];
    await p.say("danki");
    expect(textOf(p.last())).toContain(t("pap", "intake.hint_urgency"));
    expect(buttonIds(p.last())).toEqual(["urg:yes", "urg:no"]);
    // His own words for yes.
    h.sent = [];
    await p.say("si urgente pls mi ta biew y ta hasi calor");
    expect(buttonIds(p.last())).toContain("confirm:send");
    // Not a clear yes at the summary: nothing is sent, and he is told how to send it.
    h.sent = [];
    await p.say("pero warda un rato");
    expect(texts(N[15])).toEqual([t("pap", "intake.hint_confirm")]);
    await p.say("si ta bon");
    const req = (await pool.query("SELECT id, title, description, area_id, is_urgent, timing_type FROM customer_requests WHERE whatsapp = $1 AND status <> 'cancelled' ORDER BY created_at DESC LIMIT 1", [`+${N[15]}`])).rows[0];
    expect(req).toBeTruthy();
    expect(req.area_id).toBe("area-005"); // Santa Cruz
    expect(req.description).toContain("pariba di e misa");
    expect(req.title).toMatch(/^e airco den mi kamber/); // not "bon dia mi yu", not "ami ta Andres"
    expect(req.is_urgent).toBe(true);
    // After sending, "I want to talk to a person" is answered too (it used to get no reply).
    h.sent = [];
    await p.say("mi kier papia cu un hende por fabor");
    expect(texts(N[15])[0]).toContain("ekipo di Hasi"); // "write your question, it reaches the Hasi team"
  });

  it("typing the Papiamento menu label carries on in Papiamento, with no language question", async () => {
    configure(true);
    const p = person(N[16], "Shon Andres");
    await p.say("bon dia");
    expect(titles(p.last())).toEqual(["Examen di rijbewijs", "Drecha cas"]);
    h.sent = [];
    await p.say("drecha cas");
    const all = texts(N[16]).join(" ");
    expect(all).not.toMatch(/Which language|Ki idioma|Qué idioma/);
    expect(all).toContain(t("pap", "intake.ask_problem").split("\n")[0]);
    expect((await pool.query("SELECT language FROM wa_contacts WHERE wa_id = $1", [N[16]])).rows[0].language).toBe("pap");
  });

  it("typed answers, titles and 'talk to a person' are recognised; ordinary sentences are not", async () => {
    const { typedChoice, titleFrom } = await import("../../lib/whatsapp/bot/intake.js");
    const { wantsPerson, asksWhatNow } = await import("../../lib/whatsapp/bot/where.js");
    const { whenLabel } = await import("../../lib/whatsapp/bot/localize.js");
    for (const yes of ["si", "Sí!", "si urgente pls mi ta biew y ta hasi calor", "awe mes por fabor", "urgent", "ta urgente", "today if possible", "y"])
      expect(typedChoice("urgency", yes), yes).toBe("urg:yes");
    for (const no of ["no", "No, e siman aki", "no ta urgente", "esta semana está bien", "this week is fine", "sin prisa"])
      expect(typedChoice("urgency", no), no).toBe("urg:no");
    for (const neither of ["danki", "kiko mester haci awor??", "la casa y el patio", "",
      // Hasi Check on 312a688: unsure, a question, "si" meaning "if", a no after a yes word.
      "mi no sa si e ta urgente", "hoy no puedo, mejor mañana", "is it urgent? not sure", "si e no por bin awe, mañan"]) expect(typedChoice("urgency", neither), neither).toBe("");
    for (const send of ["si ta bon", "ok manda", "Sí, enviar", "dale", "yes send it", "ta bon", "tabon", "oke"]) expect(typedChoice("confirm", send), send).toBe("confirm:send");
    // Hasi Check on 1005581: thanks and greetings after "Kico ta e problema?" are not the job.
    const { problemWords } = await import("../../lib/whatsapp/bot/intake.js");
    for (const filler of ["tabon", "oke", "masha danki", "Mashá danki", "hopi danki", "hala", "halo", "bondia"]) expect(problemWords(filler), filler).toEqual([]);
    for (const not of ["no", "pero warda un rato", "si pero cambia e area", "cancel", "mi no sa", "si, ta bon, pero mi kier agrega cu e ta den e kamber di mi yiu tambe",
      "bon dia, mi tin un pregunta", "ok un momento", "bon nochi", "esta bien, una pregunta: cuanto cuesta?", "listo?", "si y tambien kier pidi otro cos",
      "tabon mi no sa", "ta bon, no se", "ok not sure", "ta bon mi no ta sigur", "ok no estoy seguro", "si depende"])
      expect(typedChoice("confirm", not), not).toBe("");
    expect(titleFrom({ description: "bon dia mi yu. ami ta Andres, mi tin 79 aña. e airco den mi kamber ta gotia awa" } as never)).toBe("e airco den mi kamber ta gotia awa");
    expect(titleFrom({ description: "Hola, buenas tardes. El grifo del baño gotea toda la noche" } as never)).toBe("El grifo del baño gotea toda la noche");
    expect(titleFrom({ description: "The tap is leaking" } as never)).toBe("The tap is leaking");
    expect(titleFrom({ description: "hola", categoryName: "Plumbing", areaName: "Noord" } as never)).toBe("Plumbing – Noord");
    for (const yes of ["mi kier papia cu un hende por fabor", "Quiero hablar con una persona", "can I talk to someone?", "puedo hablar con alguien",
      // Hasi Check on bcc172a: short requests for Hasi's people, without a wish word.
      "talk to a human", "hablar con un agente", "papia cu bo ekipo"]) expect(wantsPerson(yes), yes).toBe(true);
    for (const no of ["mi airco ta papia", "necesito una persona para pintar la casa", "The person at the door has the key", "hablamos mañana",
      "el técnico habló con alguien del edificio", "mi yu ta papia cu un persona di Setar"]) expect(wantsPerson(no), no).toBe(false);
    expect(titleFrom({ description: "Bon dia mi yu. Ami ta Andres, mi tin 79 aña. E airco ta gotia." } as never)).toBe("E airco ta gotia");
    const { startsWithYes } = await import("../../lib/whatsapp/bot/jobs.js");
    for (const no of ["Bon dia, a ki ora e ta bin?", "si e ta bin awe", "bon nochi", "ok?", "si pero mañana"]) expect(startsWithYes(no), no).toBe(false);
    for (const yes of ["si ta bon mi ta na cas", "ok", "ta bon", "Sí, perfecto", "si mi a paga e 175 florin cash", "tabon", "oke"]) expect(startsWithYes(yes), yes).toBe(true);
    expect(asksWhatNow("kiko mester haci awor??")).toBe(true);
    // What the bot's own provider flow saves for "Tomorrow" is shown with its date, in the reader's language.
    const sun = new Date("2026-11-15T14:00:00-04:00");
    expect(whenLabel("pap", "Tomorrow, Mon 16 Nov", sun)).toMatch(/^Mañan, /);
  });

  it("'Talk to someone' while describing a job keeps the job and asks the open question again", async () => {
    const p = person(N[11]);
    await p.say("Hola, necesito ayuda");
    await p.say("El grifo del baño gotea toda la noche");
    expect(buttonIds(p.last())).toContain("area:area-001");
    h.sent = [];
    await p.tap("menu:help", "Hablar con alguien");
    const all = texts(N[11]);
    expect(all[0]).toBe(t("es", "help.in_intake"));
    expect(all.join(" ")).not.toMatch(/Nueva solicitud|support@/);
    expect(buttonIds(p.last())).toContain("area:area-001"); // the place question again
    await p.pick("area:area-001");
    expect(buttonIds(p.last())).toEqual(["urg:yes", "urg:no"]); // the job carries on
  });

  it("'Do I have to wait?' after sending gets a straight answer, and still reaches the Hasi team", async () => {
    const p = person(N[11]);
    await p.tap("urg:yes");
    h.sent = [];
    await p.tap("confirm:send");
    const sent = texts(N[11]).find((x) => x.includes("recibida"))!;
    expect(sent).toContain("No tienes que hacer nada más");
    expect(sent).toMatch(/\/status\/[a-f0-9]+\?lang=es/); // the link opens in Spanish
    // The request just made (earlier runs can leave cancelled ones for this number).
    const made = await pool.query("SELECT id, request_number FROM customer_requests WHERE whatsapp = $1 AND status <> 'cancelled' ORDER BY created_at DESC LIMIT 1", [`+${N[11]}`]);
    const req = { id: made.rows[0].id as string, requestNumber: made.rows[0].request_number as string };
    for (let i = 0; i < 40; i++) {
      const c = await db.select().from(jobConversationsTable).where(eq(jobConversationsTable.requestId, req.id));
      if (c.length) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    h.sent = [];
    await p.say("Tengo que esperar algo ?");
    const all = texts(N[11]);
    expect(all[0]).toContain(`${req.requestNumber}: estamos pidiendo precios`);
    expect(all[0]).toContain("No tienes que hacer nada");
    expect(all[0]).toMatch(/\?lang=es/);
    expect(all[1]).toBe(t("es", "chat.sent_hasi", { ref: req.requestNumber })); // "al equipo", not "a el equipo"
    expect(all.join(" ")).not.toContain("a el equipo");
    const convs = await db.select().from(jobConversationsTable).where(eq(jobConversationsTable.requestId, req.id));
    const msgs = await db.select().from(jobMessagesTable).where(inArray(jobMessagesTable.conversationId, convs.map((c) => c.id)));
    expect(msgs.some((m) => m.body === "Tengo que esperar algo ?" && m.senderType === "customer")).toBe(true);
    // Right after, a second question is not answered twice by the bot; it goes to the team.
    h.sent = [];
    await p.say("Necesito saber quién me va ayudar");
    expect(texts(N[11]).some((x) => x.includes("estamos pidiendo precios"))).toBe(false);
    // Ordinary chat is relayed without a status answer, and "Hola?" later gets the answer, not the menu.
    await pool.query("UPDATE wa_contacts SET state = state #- '{data,whereAt}' WHERE wa_id = $1", [N[11]]);
    h.sent = [];
    await p.say("Espero que puedas venir mañana");
    expect(texts(N[11]).some((x) => x.includes("estamos pidiendo precios"))).toBe(false);
    h.sent = [];
    await p.say("Hola?");
    expect(texts(N[11])[0]).toContain(`${req.requestNumber}: estamos pidiendo precios`);
    expect(buttonIds(p.last())).not.toContain("menu:new");
    // After 10 quiet minutes the next message is confirmed again (the first burst got one confirmation).
    await pool.query("UPDATE wa_messages SET created_at = created_at - interval '11 minutes' WHERE wa_id = $1", [N[11]]);
    await pool.query("UPDATE wa_contacts SET state = state #- '{data,whereAt}' WHERE wa_id = $1", [N[11]]);
    h.sent = [];
    await p.say("Mi vecina también quiere limpiar su sofá, le paso el número");
    expect(texts(N[11])).toEqual([t("es", "chat.sent_hasi", { ref: req.requestNumber })]);
    h.sent = [];
    await p.say("Se llama Carmen");
    expect(texts(N[11])).toEqual([]); // same burst: no second confirmation
    // A question in any wording is never met with silence: the note comes back, then at most every 2 minutes.
    // (The earlier questions of this chat were acknowledged more than 2 minutes ago.)
    await pool.query("UPDATE wa_contacts SET state = state #- '{data,questionNoteAt}' WHERE wa_id = $1", [N[11]]);
    h.sent = [];
    await p.say("Ya tienen técnico?");
    expect(texts(N[11])).toEqual([t("es", "chat.sent_hasi", { ref: req.requestNumber })]);
    h.sent = [];
    await p.say("Seguro que les llegó?");
    expect(texts(N[11])).toEqual([]); // right after an acknowledged question
    await pool.query("UPDATE wa_contacts SET state = jsonb_set(state, '{data,questionNoteAt}', to_jsonb((extract(epoch from now()) * 1000)::bigint - 121000)) WHERE wa_id = $1", [N[11]]);
    h.sent = [];
    await p.say("Ya pasó una hora y nada, me pueden decir algo?");
    expect(texts(N[11])).toEqual([t("es", "chat.sent_hasi", { ref: req.requestNumber })]);
    // A status question still gets the status, not the note on top of it.
    await pool.query("UPDATE wa_contacts SET state = state #- '{data,whereAt}' WHERE wa_id = $1", [N[11]]);
    await pool.query("UPDATE wa_contacts SET state = state #- '{data,questionNoteAt}' WHERE wa_id = $1", [N[11]]);
    h.sent = [];
    await p.say("Cuándo me mandan los precios?");
    expect(texts(N[11])).toHaveLength(1);
    expect(texts(N[11])[0]).toContain(`${req.requestNumber}: estamos pidiendo precios`);
  });

  // ── Customer accounts by WhatsApp number ──

  /** A first-time customer sends a request in Spanish; returns the request row. */
  async function sendRequest(p: ReturnType<typeof person>, wa: string) {
    await p.say("Hola, necesito ayuda");
    await p.say("La puerta del cuarto no cierra bien");
    await p.pick("area:area-001");
    await p.tap("urg:no");
    await p.tap("confirm:send");
    const r = await pool.query("SELECT id, request_number, customer_id FROM customer_requests WHERE whatsapp = $1 AND status <> 'cancelled' ORDER BY created_at DESC LIMIT 1", [`+${wa}`]);
    return r.rows[0] as { id: string; request_number: string; customer_id: string | null };
  }
  const linkToken = (wa: string) => /\/account\/wa\/([a-f0-9]{48})/.exec(texts(wa).join(" "))?.[1];

  it("a request on WhatsApp makes the number's account, and 'mi cuenta' opens it once", async () => {
    const p = person(N[12]);
    const req = await sendRequest(p, N[12]);
    const acct = await pool.query("SELECT id, email, whatsapp_id, has_password, whatsapp_verified_at FROM customer_accounts WHERE whatsapp_id = $1", [N[12]]);
    expect(acct.rows).toHaveLength(1);
    expect(acct.rows[0].email).toBeNull();
    expect(acct.rows[0].has_password).toBe(false);
    expect(acct.rows[0].whatsapp_verified_at).not.toBeNull();
    expect(req.customer_id).toBe(acct.rows[0].id); // the request is in the account

    h.sent = [];
    await p.say("Mi cuenta");
    expect(texts(N[12])[0]).toContain(t("es", "account.link", { link: "" }).split("\n")[0]);
    expect(texts(N[12])[0]).toMatch(/\/account\/wa\/[a-f0-9]{48}\?lang=es/);
    const token = linkToken(N[12])!;
    const login = await request(app).post("/api/auth/customer/whatsapp-link").send({ token });
    expect(login.status).toBe(200);
    expect(login.body.email).toBeNull();
    expect(login.body.whatsapp).toBe(`+297 ${N[12].slice(3, 6)} ${N[12].slice(6)}`);
    const mine = await request(app).get("/api/customer/requests").set("authorization", `Bearer ${login.body.token}`);
    expect(mine.status).toBe(200);
    expect(JSON.stringify(mine.body)).toContain(req.request_number);
    const me = await request(app).get("/api/customer/me").set("authorization", `Bearer ${login.body.token}`);
    expect(me.body.whatsapp).toBe(login.body.whatsapp);
    expect(me.body.email).toBeNull();
    // The link works once; a wrong or made-up token never works.
    expect((await request(app).post("/api/auth/customer/whatsapp-link").send({ token })).status).toBe(401);
    expect((await request(app).post("/api/auth/customer/whatsapp-link").send({ token: "0".repeat(48) })).status).toBe(401);
    expect((await request(app).post("/api/auth/customer/whatsapp-link").send({})).status).toBe(400);
    // A new link makes the one before it useless.
    h.sent = [];
    await p.say("account");
    const first = linkToken(N[12])!;
    h.sent = [];
    await p.say("account");
    const second = linkToken(N[12])!;
    expect(second).not.toBe(first);
    expect((await request(app).post("/api/auth/customer/whatsapp-link").send({ token: first })).status).toBe(401);
    expect((await request(app).post("/api/auth/customer/whatsapp-link").send({ token: second })).status).toBe(200);
    // Still one account for the number.
    expect((await pool.query("SELECT count(*)::int AS n FROM customer_accounts WHERE whatsapp_id = $1", [N[12]])).rows[0].n).toBe(1);
  });

  it("'Hasi: mi cuenta' from a number Hasi has never seen opens an empty account, in Spanish", async () => {
    // The website's "Continuar con WhatsApp" button sends exactly this as a first message.
    const p = person(N[14]);
    h.sent = [];
    await p.say("Hasi: mi cuenta");
    expect(texts(N[14])).toHaveLength(1); // the link, with no language question in front of it
    expect(texts(N[14])[0]).toContain(t("es", "account.link", { link: "" }).split("\n")[0]);
    expect(texts(N[14])[0]).toMatch(/\/account\/wa\/[a-f0-9]{48}\?lang=es/);
    const acct = await pool.query("SELECT id, email FROM customer_accounts WHERE whatsapp_id = $1", [N[14]]);
    expect(acct.rows).toHaveLength(1);
    expect(acct.rows[0].email).toBeNull();
    const login = await request(app).post("/api/auth/customer/whatsapp-link").send({ token: linkToken(N[14])! });
    expect(login.status).toBe(200);
    const mine = await request(app).get("/api/customer/requests").set("authorization", `Bearer ${login.body.token}`);
    expect(mine.status).toBe(200);
    expect(mine.body).toEqual([]);
    await pool.query("DELETE FROM customer_accounts WHERE whatsapp_id = $1", [N[14]]);
  });

  it("a number typed on the website gets no account; an expired link does not open one", async () => {
    const res = await request(app).post("/api/requests").send({
      fullName: "Web Only", whatsapp: `+${N[13]}`, email: "wa-robust-web@example.invalid", categoryId: "cat-000", areaId: "area-001",
      title: "Paint the fence", description: "The garden fence needs paint", agreeToTerms: true, timingType: "standard",
      inspectionAccepted: true, preferredLanguage: "en",
    });
    expect(res.status).toBe(201);
    expect((await pool.query("SELECT count(*)::int AS n FROM customer_accounts WHERE whatsapp_id = $1", [N[13]])).rows[0].n).toBe(0);
    const p = person(N[12]);
    h.sent = [];
    await p.say("account");
    const token = linkToken(N[12])!;
    await pool.query("UPDATE secure_tokens SET expires_at = now() - interval '1 minute' WHERE entity_type = 'customer_login' AND used_at IS NULL");
    expect((await request(app).post("/api/auth/customer/whatsapp-link").send({ token })).status).toBe(401);
  });

  it("an email account connects a WhatsApp number with a code sent from that number; the number's own account merges in", async () => {
    const email = `wa-acct-${crypto.randomUUID().slice(0, 8)}@example.invalid`;
    const reg = await request(app).post("/api/auth/customer/register").send({ name: "Ana Email", email, password: "long-enough-pw" });
    expect(reg.status).toBe(201);
    const auth = { authorization: `Bearer ${reg.body.token}` };
    const before = await pool.query("SELECT id FROM customer_accounts WHERE whatsapp_id = $1", [N[12]]);
    const phoneAccountId = before.rows[0].id as string;
    const owned = await pool.query("SELECT id FROM customer_requests WHERE customer_id = $1", [phoneAccountId]);
    expect(owned.rows.length).toBeGreaterThan(0);

    const p = person(N[12]);
    // A session of the number's own account, opened before the merge.
    h.sent = [];
    await p.say("mi cuenta");
    const oldSession = (await request(app).post("/api/auth/customer/whatsapp-link").send({ token: linkToken(N[12])! })).body.token as string;
    expect((await request(app).get("/api/customer/me").set("authorization", `Bearer ${oldSession}`)).status).toBe(200);
    h.sent = [];
    await p.say("Hasi: connect AAAAAAAAAA");
    expect(texts(N[12])[0]).toBe(t("es", "account.connect_bad"));

    const code = await request(app).post("/api/customer/whatsapp/connect-code").set(auth).send({});
    expect(code.status).toBe(200);
    expect(code.body.code).toMatch(/^[A-Z2-9]{10}$/);
    h.sent = [];
    await p.say(`Hasi: connect ${code.body.code}`);
    expect(texts(N[12])[0]).toBe(t("es", "account.connected"));
    const me = await request(app).get("/api/customer/me").set(auth);
    expect(me.body.whatsapp).toBe(`+297 ${N[12].slice(3, 6)} ${N[12].slice(6)}`);
    expect(me.body.email).toBe(email);
    // The number's own account is gone and its requests moved to the email account.
    expect((await pool.query("SELECT count(*)::int AS n FROM customer_accounts WHERE id = $1", [phoneAccountId])).rows[0].n).toBe(0);
    const moved = await pool.query("SELECT customer_id FROM customer_requests WHERE id = $1", [owned.rows[0].id]);
    expect(moved.rows[0].customer_id).toBe(me.body.id);
    // The old session of the merged account is signed out (401), on every customer route.
    for (const path of ["/api/customer/me", "/api/customer/requests", "/api/customer/properties"]) {
      expect((await request(app).get(path).set("authorization", `Bearer ${oldSession}`)).status, path).toBe(401);
    }
    expect((await request(app).post("/api/customer/properties").set("authorization", `Bearer ${oldSession}`).send({ label: "X" })).status).toBe(401);
    // The code works once.
    h.sent = [];
    await p.say(`Hasi: connect ${code.body.code}`);
    expect(texts(N[12])[0]).toBe(t("es", "account.connect_bad"));
    // "Mi cuenta" on WhatsApp now opens the email account.
    h.sent = [];
    await p.say("mi cuenta");
    const login = await request(app).post("/api/auth/customer/whatsapp-link").send({ token: linkToken(N[12])! });
    expect(login.body.email).toBe(email);

    // Another full account cannot take the same number.
    const email2 = `wa-acct-${crypto.randomUUID().slice(0, 8)}@example.invalid`;
    const reg2 = await request(app).post("/api/auth/customer/register").send({ name: "Bea Email", email: email2, password: "long-enough-pw" });
    const code2 = await request(app).post("/api/customer/whatsapp/connect-code").set({ authorization: `Bearer ${reg2.body.token}` }).send({});
    h.sent = [];
    await p.say(`Hasi: connect ${code2.body.code}`);
    expect(texts(N[12])[0]).toBe(t("es", "account.connect_in_use"));
    expect((await request(app).get("/api/customer/me").set({ authorization: `Bearer ${reg2.body.token}` })).body.whatsapp).toBeNull();
    // The connect code needs a signed-in customer.
    expect((await request(app).post("/api/customer/whatsapp/connect-code").send({})).status).toBe(401);
  });

  it("questions about waiting are recognised; a problem description is not", async () => {
    const { asksWhatNow } = await import("../../lib/whatsapp/bot/where.js");
    for (const yes of ["Tengo que esperar algo ?", "Necesito saber quién me va ayudar", "Pero no me ayudaron en lo que necesito",
      "Cuánto tiempo tarda?", "y ahora qué hago", "Do I have to wait?", "who will help me", "any news?", "what happens next?",
      "Mi tin cu warda?", "Ki ora nan ta bin?",
      // Hasi Check (wa-clearer-5080405): common ways people ask, which were missed.
      "Hola? alguien?", "Hay alguien ahí?", "Cuándo me llaman?", "Cuándo van a venir?", "Ya me van a contestar?", "Hasta cuándo?",
      "Qué pasó con mi solicitud?", "Y mi pedido?", "Me van a llamar?", "Hello?", "Is someone coming?",
      "What's happening with my request?", "Status?", "Kon ta bai?", "Ta bin un hende?", "Ken lo yuda mi?", "Mi ta sperando ainda",
      "Dikon ningun hende no a contesta?",
      // Hasi Check (wa-clearer-84c8a6c): fresh phrasings.
      "Hay que esperar?", "Hay que esperar mucho?", "Cuándo me mandan los precios?", "Me olvidaron?", "Hola, hay novedades?",
      "Sigue en pie mi solicitud?", "Has anyone looked at my request?", "When will I get prices?", "Any progress?",
      "Did someone get my request?", "Is anyone there?", "Kiko ta pasa cu mi pedido?", "Ainda no tin hende?"]) expect(asksWhatNow(yes), yes).toBe(true);
    for (const no of ["Hola", "Gracias", "Cuando llueve el techo gotea en el cuarto", "Mi airco ta core awa", "The tap is leaking", "ok", "",
      // Hasi Check: ordinary chat for the provider or the Hasi team, which wrongly got a status answer.
      "Espero que puedas venir mañana", "Gracias, espero su llamada", "Todavía tengo la llave", "Nadie estará en casa el lunes",
      "Cuando llegue, toque el timbre", "Quién paga los materiales?", "Qué pasa si llueve?", "Que hago con el perro?", "Ya hay agua otra vez",
      "How long is the warranty?", "No one will be home Monday", "When is a good time for you?", "Nobody told me the price",
      "Ainda mi tin e yabi", "Niun hende ta na cas diaranson", "Ok perfecto, espero", "Cómo va a pagar, efectivo?",
      // Hasi Check (wa-clearer-84c8a6c): still answered wrongly.
      "Hay que esperar que se seque la pintura", "Me van a llamar del banco hoy, estaré ocupado",
      "Is anyone there at the office tomorrow?", "Ta bin un hende di gas awe"])
      expect(asksWhatNow(no), no).toBe(false);
  });
});

describe("What a provider sees of a customer", () => {
  it("a short name, and never a name that is really a number or an email", async () => {
    const { providerFacingName, withoutPrivateJobFields } = await import("../../lib/customerPrivacy.js");
    expect(providerFacingName("Michael Rasmijn")).toBe("Michael R.");
    expect(providerFacingName("  maria  de la cruz ")).toBe("maria C.");
    expect(providerFacingName("Ana")).toBe("Ana");
    expect(providerFacingName("+297 564 3480")).toBe("Customer");
    expect(providerFacingName("Juan 5643480")).toBe("Customer");
    expect(providerFacingName("ana@example.com")).toBe("Customer");
    expect(providerFacingName("")).toBe("Customer");
    expect(providerFacingName(null)).toBe("Customer");
    expect(withoutPrivateJobFields({ id: "j", antiBypassToken: "t", antiBypassSentAt: null, antiBypassReminderSentAt: null, status: "selected" }))
      .toEqual({ id: "j", status: "selected" });
  });

  it("phone numbers, emails and WhatsApp links in typed text are hidden; prices, dates and times are not", async () => {
    const { maskContact, HIDDEN_NUMBER: N_, HIDDEN_EMAIL: E_ } = await import("../../lib/customerPrivacy.js");
    const hide = (s: string) => maskContact(s).text;
    expect(hide("Llámame al 5643480")).toBe(`Llámame al ${N_}`);
    expect(hide("mi número es 564 3480")).toBe(`mi número es ${N_}`);
    expect(hide("call +297 564-3480 please")).toBe(`call ${N_} please`);
    expect(hide("Tel: (297) 5643480.")).toBe(`Tel: (${N_}.`);
    expect(hide("00297 5643480")).toBe(N_);
    expect(hide("write to juan.fixit+hasi@gmail.com")).toBe(`write to ${E_}`);
    expect(hide("https://wa.me/2975643480?text=hola")).toBe(N_);
    expect(hide("wa.me/2975643480")).toBe(N_);
    for (const ok of ["AWG 1,250.00 for the pump", "AWG 12500 total", "150 200 250", "Mañana 14:00 - 16:00", "2026-11-16", "16-11-2026", "16 11 2026",
      "HA-1021", "Paradera 123-A", "3 airco's of 12000 BTU", "model 24000 btu, 2 units, 110 volt", "Step 4 of 4", ""]) expect(hide(ok), ok).toBe(ok);
    // Hasi Check on 5c5a48c: ways round the first rule, now hidden.
    for (const [input, out] of [
      ["Mi número es 564 34 80", `Mi número es ${N_}`], ["56 43 480", N_], ["o 564.3480", `o ${N_}`], ["564/3480", N_],
      ["+297.564.3480", N_], ["５６４３４８０", N_], ["maria@gmail", E_], ["maria @ gmail.com", E_], ["maria(at)gmail.com", E_],
      ["escribe a maria at gmail dot com", `escribe a ${E_}`], ["instagram @mariela.aw", E_], ["sigueme @mariela.aw", `sigueme ${E_}`],
      ["t.me/rudyfix", N_], ["llámame 297 5643480", `llámame ${N_}`],
      // Hasi Check on 1ce7ea5: the usual Aruban format, and three-character separators.
      ["Mejor llámame al 564-3480", `Mejor llámame al ${N_}`], ["3 meses 564-3480", `3 meses ${N_}`], ["564 - 3480", N_], ["564 / 34 80", N_],
      ["IG: rudyfix", E_], ["instagram mariela.aw", E_], ["@rudy_fix", E_], ["@marielaaw", E_],
    ] as const) expect(hide(input), input).toBe(out);
    // ...and things that are not phone numbers stay (Hasi Check's list of wrong hides).
    for (const ok of ["1400-1600", "2026 2027", "9000-12000 BTU", "pedido 12345678", "model WD-12345678", "AWG 1250000", "1.250.000",
      "9.30-11.00", "1/11/2026", "Fl. 2.500.000", "nos vemos a las 10:30", "maria at home tomorrow",
      "10:00-12:00", "8.00 - 17.00", "facebook ayer", "instagram ayera", "snap the lid", "@home", "work @ 8"]) expect(hide(ok), ok).toBe(ok);
    expect(maskContact("no numbers here").hidden).toBe(false);
    expect(maskContact("5643480").hidden).toBe(true);
    expect(maskContact(null)).toEqual({ text: "", hidden: false });
  });

  it("the email to the chosen provider has no phone number or email address", async () => {
    const { providerSelectedEmail } = await import("../../lib/email.js");
    for (const lang of ["en", "es"] as const) {
      const html = providerSelectedEmail(lang, "HA-1021", "Michael R.");
      expect(html).toContain("Michael R.");
      expect(html).not.toMatch(/WhatsApp: <strong>|mailto:|\+297\s?\d/);
      expect(html).toMatch(/Hasi/);
    }
  });
});

describe("WhatsApp wording helpers", () => {
  it("the price list has no English words for a Spanish or Papiamento customer (real chat, 15 Nov)", async () => {
    const { providerLabel, whenLabel } = await import("../../lib/whatsapp/bot/localize.js");
    expect(providerLabel("es", "Provider A")).toBe("Proveedor A");
    expect(providerLabel("pap", "Provider C")).toBe("Proveedor C");
    expect(providerLabel("en", "Provider A")).toBe("Provider A");
    expect(providerLabel("es", "Alpha Repairs")).toBe("Alpha Repairs"); // a real name stays
    const sun = new Date("2026-11-15T14:00:00-04:00"); // Sunday 15 Nov in Aruba
    // Papiamento dates (Hasi Check on 87858cb): long weekday names and "maa" for March.
    expect(whenLabel("es", "Mañan, dialuna 16 nov", sun)).toMatch(/^Mañana, lun,? 16 nov/);
    expect(whenLabel("en", "Mañan, diaranson 18 maa", new Date("2026-03-17T10:00:00-04:00"))).toBe("Tomorrow, Wed, Mar 18");
    expect(whenLabel("es", "Awe, diasabra 21 november", new Date("2026-11-21T10:00:00-04:00"))).toMatch(/^Hoy, sáb,? 21 nov/);
    // Saved by the provider app in English, read in Spanish the same day: tomorrow, with its date.
    expect(whenLabel("es", "Tomorrow, Mon 16 Nov", sun)).toMatch(/^Mañana, lun,? 16 nov/);
    expect(whenLabel("en", "Mañana, lun, 16 nov", sun)).toBe("Tomorrow, Mon, Nov 16");
    expect(whenLabel("pap", "Tomorrow, Mon 16 Nov", sun)).toMatch(/^Mañan, /);
    // Read three days later: only the date, "tomorrow" is no longer true.
    expect(whenLabel("es", "Tomorrow, Mon 16 Nov", new Date("2026-11-18T10:00:00-04:00"))).toMatch(/^lun,? 16 nov/);
    expect(whenLabel("es", "Today, Sun 15 Nov", sun)).toMatch(/^Hoy, dom,? 15 nov/);
    // The plain day buttons, and a date in January read in December.
    expect(whenLabel("es", "This week", sun)).toBe("Esta semana");
    expect(whenLabel("en", "Esta semana", sun)).toBe("This week");
    expect(whenLabel("es", "Tomorrow, Fri 1 Jan", new Date("2026-12-31T10:00:00-04:00"))).toMatch(/^Mañana, vie,? 1 ene/);
    // What a provider typed themselves is left alone.
    expect(whenLabel("es", "Tomorrow after 3pm", sun)).toBe("Tomorrow after 3pm");
    expect(whenLabel("es", "Next Tuesday morning", sun)).toBe("Next Tuesday morning");
    expect(whenLabel("es", null, sun)).toBe("");
  });

  it("Spanish and Papiamento contacts never get an English title or body", async () => {
    const { titleFor, bodyFor, tidy, fmtDate, guessLang } = await import("../../lib/whatsapp/bot/messages.js");
    const { templateLang } = await import("../../lib/whatsapp/cloudApi.js");
    expect(titleFor("es", "Completion Approved")).toBe("Trabajo confirmado"); // case-insensitive
    expect(titleFor("es", "New Hasi Direct Assignment")).not.toBe("New Hasi Direct Assignment"); // translated
    expect(titleFor("es", "Some brand-new title")).toBe("Novedad de Hasi"); // no translation yet
    expect(titleFor("pap", "Some brand-new title")).toBe("Noticia di Hasi");
    expect(titleFor("en", "Visit reminder.")).toBe("Visit reminder"); // no trailing full stop
    expect(bodyFor("es", "Your visit is tomorrow")).toBe("");
    expect(bodyFor("pap", "Your visit is tomorrow")).toBe("");
    expect(bodyFor("en", "Your visit is tomorrow")).toBe("Your visit is tomorrow");
    expect(tidy("Hasi Aruba · X\n\nhttps://x")).toBe("Hasi Aruba · X\nhttps://x");
    // Templates: Meta has no Papiamento, and Spanish only once approved (WHATSAPP_TEMPLATE_LANGS).
    expect(templateLang("pap")).toBe("en");
    expect(templateLang("es")).toBe("en");
    expect(templateLang("en")).toBe("en");
    process.env["WHATSAPP_TEMPLATE_LANGS"] = "en,pap";
    expect(templateLang("pap")).toBe("pap"); // sent in the Dutch (BEL) slot, like Aruba Theory
    expect(templateLang("es")).toBe("en");
    delete process.env["WHATSAPP_TEMPLATE_LANGS"];
    // Versions Meta only takes as Marketing go out as the universal hasi_notice, same language and button.
    const { sendRequestTemplate } = await import("../../lib/whatsapp/customerNotify.js");
    const WA = "2975550699";
    const last = () => h.sent.filter((s) => s.to === WA && s.body["type"] === "template").at(-1)!.body["template"] as {
      name: string; language: { code: string }; components: { type: string; parameters: { text?: string; payload?: string }[] }[];
    };
    process.env["WHATSAPP_TEMPLATE_LANGS"] = "en,es,pap";
    try {
      // Spanish quotes: the Utility replacement hasi_quotes_update, same variable and button.
      await sendRequestTemplate(WA, "quotesReady", "es", "HA-1042", "New quote available", ["cq:list:r1"]);
      expect(last().name).toBe("hasi_quotes_update");
      expect(last().language.code).toBe("es");
      expect(last().components[0].parameters[0].text).toBe("HA-1042");
      expect(last().components[1].parameters[0].payload).toBe("cq:list:r1");
      await sendRequestTemplate(WA, "quotesReady", "pap", "HA-1042", "New quote available", ["cq:list:r1"]);
      expect(last().name).toBe("hasi_notice");
      expect(last().language.code).toBe("nl_BE");
      expect(last().components[0].parameters[0].text).toBe("Oferta nobo disponibel (HA-1042)");
      await sendRequestTemplate(WA, "update", "pap", "HA-1042", "Appointment confirmed", ["menu:mine"]);
      expect(last().name).toBe("hasi_notice");
      expect(last().components[0].parameters[0].text).toBe("Bishita confirma (HA-1042)");
      // Spanish request updates and English keep their own templates.
      await sendRequestTemplate(WA, "update", "es", "HA-1042", "Appointment confirmed", ["menu:mine"]);
      expect(last().name).toBe("hasi_request_update");
      expect(last().components[0].parameters.map((p) => p.text)).toEqual(["HA-1042", "Visita confirmada"]);
      await sendRequestTemplate(WA, "quotesReady", "en", "HA-1042", "New quote available", ["cq:list:r1"]);
      expect(last().name).toBe("hasi_quotes_ready");
      expect(last().language.code).toBe("en");
    } finally {
      delete process.env["WHATSAPP_TEMPLATE_LANGS"];
    }
    // Before Spanish and Papiamento are approved everything stays English, with the usual templates.
    await sendRequestTemplate(WA, "quotesReady", "pap", "HA-1042", "New quote available", ["cq:list:r1"]);
    expect(last().name).toBe("hasi_quotes_ready");
    expect(last().language.code).toBe("en");

    // Without the fixed list Hasi follows Meta's own status: only versions approved as Utility are used.
    const { setTemplateStatusForTests, refreshTemplateStatus } = await import("../../lib/whatsapp/cloudApi.js");
    const ok = (name: string, language: string, category = "UTILITY", status = "APPROVED") => ({ name, language, status, category });
    try {
      setTemplateStatusForTests([
        ok("hasi_update", "es"), ok("hasi_update", "nl_BE", "UTILITY", "PENDING"),
        ok("hasi_quotes_ready", "es", "MARKETING"), ok("hasi_quotes_update", "es"),
        ok("hasi_request_update", "es"), ok("hasi_notice", "nl_BE"),
      ]);
      expect(templateLang("es", "hasi_update")).toBe("es");
      expect(templateLang("pap", "hasi_update")).toBe("en"); // still in review
      expect(templateLang("es", "hasi_new_message")).toBe("en"); // not approved in Spanish
      await sendRequestTemplate(WA, "quotesReady", "es", "HA-1042", "New quote available", ["cq:list:r1"]);
      expect(last().name).toBe("hasi_quotes_update"); // the Marketing version is never used
      await sendRequestTemplate(WA, "update", "pap", "HA-1042", "Appointment confirmed", ["menu:mine"]);
      expect(last().name).toBe("hasi_notice");
      expect(last().language.code).toBe("nl_BE");
      expect(last().components[0].parameters[0].text).toBe("Bishita confirma (HA-1042)");
      await sendRequestTemplate(WA, "update", "es", "HA-1042", "Appointment confirmed", ["menu:mine"]);
      expect(last().name).toBe("hasi_request_update");
      expect(last().language.code).toBe("es");
      // Meta's list is read from the account (paged); an error keeps the last good list.
      const calls: string[] = [];
      const { setWhatsappFetch, whatsappFetch } = await import("../../lib/whatsapp/cloudApi.js");
      const prev = whatsappFetch();
      setWhatsappFetch((async (u: string | URL | Request) => {
        const url = String(u);
        calls.push(url);
        if (url.includes("after=p2")) return new Response(JSON.stringify({ data: [ok("hasi_new_message", "es")] }), { status: 200 });
        return new Response(JSON.stringify({ data: [ok("hasi_update", "es")], paging: { next: "https://graph.facebook.com/v23.0/x/message_templates?after=p2" } }), { status: 200 });
      }) as typeof fetch);
      try {
        expect(await refreshTemplateStatus(true)).toBe(true);
        expect(calls[0]).toContain("/message_templates?fields=name,language,status,category");
        expect(templateLang("es", "hasi_new_message")).toBe("es");
        expect(templateLang("es", "hasi_request_update")).toBe("en"); // no longer in Meta's list
        setWhatsappFetch((async () => new Response(JSON.stringify({ error: { message: "no permission" } }), { status: 403 })) as typeof fetch);
        expect(await refreshTemplateStatus(true)).toBe(false);
        expect(templateLang("es", "hasi_new_message")).toBe("es"); // last good list kept
      } finally {
        setWhatsappFetch(prev);
      }
    } finally {
      setTemplateStatusForTests(null);
    }
    expect(fmtDate("pap", new Date("2026-11-14T14:30:00Z"), { timeZone: "America/Aruba", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" })).toBe("14 november, 10:30");
    expect(guessLang("Bon dia, mi airco ta kore awa")).toBe("pap");
    expect(guessLang("Hola, necesito ayuda")).toBe("es");
    const { safeTidy } = await import("../../lib/whatsapp/bot/assist.js");
    // The clean-up is used only when it is clearly the same message.
    expect(safeTidy("mi airco ta kore awa", "Mi airco ta core awa.")).toBe("Mi airco ta core awa.");
    expect(safeTidy("mi airco ta kore awa", "")).toBe("mi airco ta kore awa");
    expect(safeTidy("e luz no ta traha", "The light is not working and I also need my roof painted urgently today")).toBe("e luz no ta traha");
    expect(safeTidy("mi tin 2 airco", "Mi tin 3 airco.")).toBe("mi tin 2 airco"); // numbers must not change
    // Hasi Check: a translation, a dropped "no" or an answer is never used.
    expect(safeTidy("Mi airco ta core awa", "My AC is leaking water")).toBe("Mi airco ta core awa");
    expect(safeTidy("mi airco ta kore awa", "Mi aire está goteando agua.")).toBe("mi airco ta kore awa");
    expect(safeTidy("E airco no ta traha", "E airco ta traha.")).toBe("E airco no ta traha");
    expect(safeTidy("the light doesn't work", "The light works.")).toBe("the light doesn't work");
    expect(safeTidy("e luz no ta cende den cuarto", "Ok, mi ta manda un tecnico awe.")).toBe("e luz no ta cende den cuarto");
    // Number words are protected like digits; a respelled number word is the same number.
    expect(safeTidy("mi tin dos airco cu ta lek", "Mi tin tres airco cu ta lek.")).toBe("mi tin dos airco cu ta lek");
    expect(safeTidy("mi tin sinku bentana kibra", "Mi tin cinco bentana kibra.")).toBe("Mi tin cinco bentana kibra.");
    // Respelling to Aruban spelling is still accepted, weekdays included.
    expect(safeTidy("djaweps mi por, djasabra no", "Diahuebs mi por, diasabra no.")).toBe("Diahuebs mi por, diasabra no.");
    expect(safeTidy("bon dia mi airco ta kore awa i e no ta fria mas desde ayera", "Bon dia. Mi airco ta core awa y e no ta fria mas desde ayera."))
      .toBe("Bon dia. Mi airco ta core awa y e no ta fria mas desde ayera.");
    expect(safeTidy("e kranchi di kushina ta lek, kiko mi mester hasi", "E cranchi di cushina ta lek. Kico mi mester haci?"))
      .toBe("E cranchi di cushina ta lek. Kico mi mester haci?");
    expect(safeTidy("no tin koriente den kas, e trabao ta urgente", "No tin coriente den cas. E trabou ta urgente."))
      .toBe("No tin coriente den cas. E trabou ta urgente.");
    // Aruba Theory spellings in short messages (bou→bao, kere→cree, yerra→hera).
    expect(safeTidy("e tubo bou di laba", "E tubo bao di laba.")).toBe("E tubo bao di laba.");
    expect(safeTidy("mi kere e ta lek", "Mi cree e ta lek.")).toBe("Mi cree e ta lek.");
    expect(safeTidy("mi a yerra e area", "Mi a hera e area.")).toBe("Mi a hera e area.");
    const { describesRepair } = await import("../../lib/whatsapp/bot/intake.js");
    for (const no of ["Hola, ¿hay alguien cerca?", "Actually, who is this?", "Awaiting your answer", "Is the portal working?", "Ven acá", "hello how are you"]) {
      expect(describesRepair(no), no).toBe(false);
    }
    for (const yes of ["Mi airco ta core awa", "Mi airco ta kore awa", "The AC is leaking", "Kitchen sink is dripping", "la puerta no cierra", "dak ta lek", "Tengo una gotera en el techo"]) {
      expect(describesRepair(yes), yes).toBe(true);
    }
  });

  it("every message the bot still uses has Papiamento", async () => {
    const { MESSAGES } = await import("../../lib/whatsapp/bot/messages.js");
    const { MESSAGES_PAP, NEW_MESSAGES } = await import("../../lib/whatsapp/bot/messages.pap.js");
    // Keys of the old long intake, no longer sent to customers (Hasi Design: no pap needed).
    const retired = new Set(["intake.ask_ac_units", "intake.ac_more", "intake.ask_ac_units_number", "intake.ask_description",
      "intake.description_short", "intake.ask_photos", "intake.added_to_description", "intake.btn_done", "intake.btn_skip",
      "intake.ask_timing", "intake.timing_flexible", "intake.ask_inspection", "intake.btn_yes", "intake.btn_no", "intake.ask_name",
      "intake.btn_use_name", "intake.ask_email", "intake.email_invalid", "intake.summary", "intake.btn_restart"]);
    const missing = Object.keys(MESSAGES).filter((k) => !retired.has(k) && !MESSAGES_PAP[k] && !NEW_MESSAGES[k]?.pap
      && !(MESSAGES as Record<string, { pap?: string }>)[k].pap);
    expect(missing).toEqual([]);
  });
});
