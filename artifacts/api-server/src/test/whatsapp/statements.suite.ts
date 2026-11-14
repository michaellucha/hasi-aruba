/** Phase 6: monthly fee statement on WhatsApp. Runs inside whatsapp.test.ts. */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, monthlyStatementsTable, notificationsTable, providerProfilesTable, providerAccountsTable } from "@workspace/db";
import { sendStatementOnWhatsapp } from "../../lib/whatsapp/statements.js";
import { buttonIds, configure, h, person, textOf, uid } from "./harness.js";

const SAM = "2975550601";
const accountId = `acct-ws-${uid()}`;
const providerId = `prov-ws-${uid()}`;
const statementId = `stmt-ws-${uid()}`;
const sam = person(SAM, "Sam Plumber");

describe("WhatsApp phase 6: monthly statement", () => {
  beforeAll(async () => {
    configure(false);
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [SAM]);
    await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [SAM]);
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL WHERE regexp_replace(whatsapp, '\\D', '', 'g') = $1", [SAM]);
    await db.insert(providerAccountsTable).values({ id: accountId, email: `wa-stmt-${uid()}@example.invalid` });
    await db.insert(providerProfilesTable).values({ id: providerId, accountId, displayName: "Sam Plumber", status: "active", whatsapp: `+${SAM}` });
    await db.insert(monthlyStatementsTable).values({
      id: statementId, statementNumber: `HS-TEST-${uid()}`, providerId, periodStart: "2026-10-27", periodEnd: "2026-11-26",
      totalDueAwg: 45.5, status: "pending_payment", paymentUrl: "https://pay.test/hasi/123",
    });
    await sam.say("Hi");
    await sam.tap("prov:alerts_on");
  });
  beforeEach(() => { h.sent = []; configure(false); });
  afterAll(async () => {
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [SAM]);
    await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [SAM]);
    await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [SAM]);
    await db.delete(notificationsTable).where(eq(notificationsTable.eventKey, `whatsapp:statement_paid:${statementId}`));
    await db.delete(monthlyStatementsTable).where(eq(monthlyStatementsTable.id, statementId));
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL, status = 'application_incomplete' WHERE id = $1", [providerId]);
  });

  it("sends the statement with the payment link, and 'I've paid' alerts Hasi without changing the statement", async () => {
    await sendStatementOnWhatsapp(statementId);
    const card = sam.last();
    expect(textOf(card)).toContain("AWG 45.50");
    expect(textOf(card)).toContain("https://pay.test/hasi/123");
    expect(buttonIds(card)).toEqual([`st:paid:${statementId}`]);

    await sam.tap(`st:paid:${statementId}`);
    expect(textOf(sam.last())).toMatch(/Hasi will check/);
    const [n] = await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `whatsapp:statement_paid:${statementId}`));
    expect(n.recipientType).toBe("admin");
    const [s] = await db.select().from(monthlyStatementsTable).where(eq(monthlyStatementsTable.id, statementId));
    expect(s.status).toBe("pending_payment");
  });

  it("uses a template after a day of silence, and only the statement's provider can open it", async () => {
    await pool.query("UPDATE wa_contacts SET last_inbound_at = now() - interval '2 days' WHERE wa_id = $1", [SAM]);
    await sendStatementOnWhatsapp(statementId);
    const tpl = sam.last();
    expect((tpl["template"] as { name: string }).name).toBe("hasi_statement_ready");

    const other = person("2975550602", "Not Sam");
    await other.say("Hello");
    await other.tap(`st:show:${statementId}`);
    expect(textOf(other.last())).toMatch(/isn't available/);
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = '2975550602'");
    await pool.query("DELETE FROM wa_messages WHERE wa_id = '2975550602'");
  });
});
