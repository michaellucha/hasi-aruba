/** Package 0 (openbot/p0-inbound-retry): a message whose handling never finished is handled on a retried delivery. */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import crypto from "node:crypto";
import { pool } from "@workspace/db";
import { configure, h, inbound, post } from "./harness.js";

const WA = "2975550981";
const withId = (id: string, body: string) => {
  const p = inbound(WA, { type: "text", text: { body } }, "Rita Retry");
  (p.entry[0].changes[0].value.messages[0] as { id: string }).id = id;
  return p;
};
const sentToWa = () => h.sent.filter((s) => s.to === WA);
const row = async (id: string) => (await pool.query("SELECT claimed_at, handled_at FROM wa_messages WHERE wamid = $1", [id])).rows[0] as
  { claimed_at: Date | null; handled_at: Date | null } | undefined;

describe("WhatsApp: incoming messages survive a crash", () => {
  beforeAll(async () => {
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [WA]);
    await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [WA]);
    // Already Hasi's: messages go straight to the Hasi bot.
    await pool.query("INSERT INTO wa_router_assignments (wa_id, service_id, updated_at) VALUES ($1, 'hasi', now()) ON CONFLICT (wa_id) DO UPDATE SET service_id = 'hasi'", [WA]);
  });
  beforeEach(() => { h.sent = []; configure(false); });
  afterAll(async () => {
    await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [WA]);
    await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [WA]);
    await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [WA]);
  });

  it("a new message is handled and marked handled; the same delivery again does nothing", async () => {
    const id = `wamid.retry.${crypto.randomUUID().slice(0, 8)}`;
    await post(withId(id, "Hi"));
    expect(sentToWa().length).toBeGreaterThan(0);
    expect((await row(id))?.handled_at).toBeTruthy();
    h.sent = [];
    await post(withId(id, "Hi"));
    expect(sentToWa()).toHaveLength(0);
  });

  it("a message whose earlier attempt stopped mid-way (old claim, not handled) is handled on the retry", async () => {
    const id = `wamid.retry.${crypto.randomUUID().slice(0, 8)}`;
    await pool.query(
      "INSERT INTO wa_messages (wamid, wa_id, direction, msg_type, body, status, claimed_at) VALUES ($1, $2, 'in', 'text', 'Hi', 'received', now() - interval '10 minutes')",
      [id, WA],
    );
    await post(withId(id, "Hi"));
    // Handled now (before this change the retry was dropped as a duplicate and never handled).
    const r = await row(id);
    expect(r?.handled_at).toBeTruthy();
    expect(+new Date(r!.claimed_at!)).toBeGreaterThan(Date.now() - 60_000);
    const q = await pool.query("SELECT count(*)::int AS n FROM wa_router_outbox WHERE delivered_at IS NULL AND body LIKE $1", [`%${id}%`]);
    expect(q.rows[0].n).toBe(0);
  });

  it("a message an older version logged without a claim (deploy overlap) is never handled again", async () => {
    const id = `wamid.retry.${crypto.randomUUID().slice(0, 8)}`;
    await pool.query(
      "INSERT INTO wa_messages (wamid, wa_id, direction, msg_type, body, status) VALUES ($1, $2, 'in', 'text', 'Hi', 'received')",
      [id, WA],
    );
    await post(withId(id, "Hi"));
    expect(sentToWa()).toHaveLength(0);
    expect((await row(id))?.handled_at).toBeNull();
    const q = await pool.query("SELECT count(*)::int AS n FROM wa_router_outbox WHERE delivered_at IS NULL AND body LIKE $1", [`%${id}%`]);
    expect(q.rows[0].n).toBe(0); // delivered (dropped as already seen), not waiting
  });

  it("a retry while an earlier attempt is still running waits (nothing sent twice)", async () => {
    const id = `wamid.retry.${crypto.randomUUID().slice(0, 8)}`;
    await pool.query(
      "INSERT INTO wa_messages (wamid, wa_id, direction, msg_type, body, status, claimed_at) VALUES ($1, $2, 'in', 'text', 'Hi', 'received', now())",
      [id, WA],
    );
    await post(withId(id, "Hi"));
    expect(sentToWa()).toHaveLength(0);
    expect((await row(id))?.handled_at).toBeNull();
    // The delivery stays in the queue for a later attempt.
    const q = await pool.query("SELECT count(*)::int AS n FROM wa_router_outbox WHERE delivered_at IS NULL AND body LIKE $1", [`%${id}%`]);
    expect(q.rows[0].n).toBe(1);
    await pool.query("DELETE FROM wa_router_outbox WHERE body LIKE $1", [`%${id}%`]);
  });
});
