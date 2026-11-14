/**
 * Hasi Check's break scenarios (report whatsapp-bot-44ba85a): typing instead of tapping,
 * menus, cancel, reactions, voice notes, stuck sends, Papiamento, help. Runs inside whatsapp.test.ts.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import crypto from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import { db, pool, customerRequestsTable, jobMessagesTable, jobConversationsTable } from "@workspace/db";
import { buttonIds, configure, h, person, textOf } from "./harness.js";

const N = ["2975550701", "2975550702", "2975550703", "2975550704", "2975550705", "2975550706", "2975550707", "2975550708"];
const to = (wa: string) => h.sent.filter((s) => s.to === wa);
const texts = (wa: string) => to(wa).map((s) => textOf(s.body));

async function cleanup() {
  await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = ANY($1)", [N]);
  await pool.query("DELETE FROM wa_router_menus WHERE wa_id = ANY($1)", [N]);
  await pool.query("DELETE FROM wa_router_held WHERE wa_id = ANY($1)", [N]);
  await pool.query("DELETE FROM wa_messages WHERE wa_id = ANY($1)", [N]);
  await pool.query("DELETE FROM wa_contacts WHERE wa_id = ANY($1)", [N]);
  await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE regexp_replace(whatsapp, '\\D', '', 'g') = ANY($1) AND status <> 'cancelled'", [N]);
}

/** Walk a Hasi-only person to a given intake step. */
async function toStep(p: ReturnType<typeof person>, step: "description" | "photos") {
  await p.say("Hello, I need help");
  await p.tap("menu:new");
  await p.pick("cat:cat-001");
  await p.pick("area:area-001");
  if (step === "photos") await p.say("Bathroom tap keeps dripping all night");
}

describe("WhatsApp robustness (Hasi Check break scenarios)", () => {
  beforeAll(cleanup);
  beforeEach(() => { h.sent = []; configure(false); });
  afterAll(async () => {
    await cleanup();
    await db.delete(customerRequestsTable).where(like(customerRequestsTable.email, "wa-robust-%@example.invalid")).catch(() => {});
  });

  it("menu: typed words or numbers pick the service, and Hasi starts fresh", async () => {
    const p = person(N[0]);
    await toStep(p, "description"); // Hasi state: intake, description step
    configure(true); // now Aruba Theory shares the number too
    await p.say("menu");
    expect(buttonIds(p.last())).toEqual(["route:aruba-theory", "route:hasi"]);
    await p.say("2");
    // Fresh main menu, not the old intake step.
    expect(buttonIds(p.last())).toEqual(["menu:new", "menu:mine", "menu:help"]);

    await p.say("menu");
    h.sent = [];
    await p.say("home repairs");
    expect(buttonIds(p.last())).toEqual(["menu:new", "menu:mine", "menu:help"]);
  });

  it("a stranger who writes twice before choosing gets one menu after choosing", async () => {
    configure(true);
    const p = person(N[1]);
    await p.say("hello?");
    await p.say("anyone there?");
    h.sent = [];
    await p.tap("route:hasi", "Home repairs");
    const menus = to(N[1]).filter((s) => buttonIds(s.body).includes("menu:new"));
    expect(menus).toHaveLength(1);
    expect(texts(N[1]).join(" ")).not.toMatch(/only read text/);
  });

  it("cancel typed as a sentence cancels; text at the photo step adds to the description", async () => {
    const p = person(N[2]);
    await toStep(p, "description");
    await p.say("Cancel please");
    expect(textOf(p.last())).toMatch(/nothing was sent/i);

    await toStep(p, "description");
    await p.say("Para el baño: la ducha no tiene presión");
    expect(buttonIds(p.last())).toEqual(["photos:done", "photos:skip"]); // saved as the description, not cancelled
    await p.say("cancel");

    await toStep(p, "photos");
    await p.say("It is the one in the guest bathroom");
    expect(textOf(p.last())).toMatch(/Added to your description/);
    const r = await pool.query("SELECT state FROM wa_contacts WHERE wa_id = $1", [N[2]]);
    expect(r.rows[0].state.data.description).toContain("guest bathroom");
  });

  it("accepts typed answers instead of buttons", async () => {
    const p = person(N[3]);
    await toStep(p, "photos");
    await p.say("done");
    expect(buttonIds(p.last())).toEqual(["timing:urgent", "timing:week", "timing:flex"]);
    await p.say("today");
    expect(buttonIds(p.last())).toEqual(["insp:yes", "insp:no"]);
    await p.say("yes");
    expect(buttonIds(p.last())).toEqual(["name:profile"]);
    await p.tap("name:profile");
    await p.say(`wa-robust-${crypto.randomUUID().slice(0, 8)}@example.invalid`);
    await p.say("send");
    expect(textOf(p.last())).toMatch(/received/);
  });

  it("a send interrupted by a restart is offered again after two minutes", async () => {
    const p = person(N[4]);
    await toStep(p, "photos");
    await pool.query(
      `UPDATE wa_contacts SET state = jsonb_set(jsonb_set(state, '{step}', '"submitting"'), '{data,submittingAt}', to_jsonb((extract(epoch from now()) * 1000 - 180000)::bigint)) WHERE wa_id = $1`,
      [N[4]]);
    await p.say("hola?");
    expect(buttonIds(p.last())).toEqual(["confirm:send", "confirm:restart", "confirm:cancel"]);
  });

  it("reactions get no answer; thanks gets a short one; voice notes are explained once", async () => {
    const p = person(N[5]);
    await p.say("Hello");
    h.sent = [];
    await p.send({ type: "reaction", reaction: { message_id: "wamid.x", emoji: "👍" } });
    expect(to(N[5])).toHaveLength(0);
    await p.say("gracias");
    expect(textOf(p.last())).toMatch(/welcome|gusto/);
    expect(buttonIds(p.last())).toEqual([]);
    h.sent = [];
    await p.send({ type: "audio", audio: { id: "voice-1", voice: true } });
    await p.send({ type: "audio", audio: { id: "voice-2", voice: true } });
    expect(texts(N[5]).filter((x) => /only read text/.test(x))).toHaveLength(1);
  });

  it("Papiamento: the language question is asked once, then the bot carries on", async () => {
    const p = person(N[6]);
    await p.say("Bon dia, mi tin un problema");
    expect(buttonIds(p.last())).toEqual(["lang:en", "lang:es"]);
    await p.say("Mi aircon no ta traha");
    expect(buttonIds(p.last())).toEqual(["menu:new", "menu:mine", "menu:help"]);
  });

  it("'talk to a person' with an open request sends the next message to the Hasi team", async () => {
    const p = person(N[7]);
    await toStep(p, "photos");
    await p.tap("photos:skip");
    await p.tap("timing:week");
    await p.tap("insp:yes");
    await p.tap("name:profile");
    await p.say(`wa-robust-${crypto.randomUUID().slice(0, 8)}@example.invalid`);
    await p.tap("confirm:send");
    const [req] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.whatsapp, `+${N[7]}`));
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
    expect(textOf(p.last())).toMatch(/Sent to the Hasi team/);
  });
});

describe("WhatsApp wording helpers", () => {
  it("Spanish contacts never get an English title or body", async () => {
    const { titleFor, bodyFor, tidy } = await import("../../lib/whatsapp/bot/messages.js");
    expect(titleFor("es", "Completion Approved")).toBe("Trabajo confirmado"); // case-insensitive
    expect(titleFor("es", "New Hasi Direct Assignment")).not.toBe("New Hasi Direct Assignment"); // translated
    expect(titleFor("es", "Some brand-new title")).toBe("Novedad de Hasi"); // no translation yet
    expect(titleFor("en", "Visit reminder.")).toBe("Visit reminder"); // no trailing full stop
    expect(bodyFor("es", "Your visit is tomorrow")).toBe("");
    expect(bodyFor("en", "Your visit is tomorrow")).toBe("Your visit is tomorrow");
    expect(tidy("Hasi Aruba · X\n\nhttps://x")).toBe("Hasi Aruba · X\nhttps://x");
  });
});