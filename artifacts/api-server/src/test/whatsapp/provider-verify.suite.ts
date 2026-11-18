/** Package 0 (openbot/p0-wa-identity): a provider proves their WhatsApp number with a code sent from it. */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { db, pool, providerProfilesTable } from "@workspace/db";
import app from "../../app.js";
import { signToken } from "../../lib/auth.js";
import { findProviderByWaId } from "../../lib/whatsapp/bot/contacts.js";
import { t } from "../../lib/whatsapp/bot/messages.js";
import { configure, h, person, textOf, uid } from "./harness.js";

const OWN = "2975550971"; // the provider's real number
const OTHER = "2975550972"; // someone else
const tag = uid();
const PID = `prov-verify-${tag}`;
const auth = { authorization: `Bearer ${signToken({ sub: PID, role: "provider", email: `${PID}@test.invalid`, providerId: PID }, 300)}` };
const own = person(OWN, "Vera Verified");
const other = person(OTHER, "Not Vera");

async function newCode(): Promise<string> {
  const r = await request(app).post("/api/provider/me/whatsapp/verify-code").set(auth).send({});
  expect(r.status).toBe(200);
  expect(r.body.message).toBe(`Hasi: verify ${r.body.code}`);
  return r.body.code as string;
}

describe("WhatsApp: provider number verification", () => {
  beforeAll(async () => {
    for (const wa of [OWN, OTHER]) {
      await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [wa]);
      await pool.query("INSERT INTO wa_router_assignments (wa_id, service_id, updated_at) VALUES ($1, 'hasi', now()) ON CONFLICT (wa_id) DO UPDATE SET service_id = 'hasi'", [wa]);
    }
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL WHERE regexp_replace(whatsapp, '\\D', '', 'g') IN ($1, $2, $3, $4)", [OWN, OTHER, OWN.slice(3), OTHER.slice(3)]);
    await db.insert(providerProfilesTable).values({ id: PID, displayName: "Vera", email: `${PID}@test.invalid`, status: "active", whatsapp: "+297 555 0971" });
  });
  beforeEach(() => { h.sent = []; configure(false); delete process.env["PROVIDER_WHATSAPP_VERIFICATION_REQUIRED"]; });
  afterAll(async () => {
    delete process.env["PROVIDER_WHATSAPP_VERIFICATION_REQUIRED"];
    for (const wa of [OWN, OTHER]) {
      await pool.query("DELETE FROM wa_contacts WHERE wa_id = $1", [wa]);
      await pool.query("DELETE FROM wa_messages WHERE wa_id = $1", [wa]);
      await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [wa]);
    }
    await pool.query("DELETE FROM audit_logs WHERE entity_id = $1", [PID]).catch(() => {});
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL, whatsapp_verified_number = NULL, status = 'application_incomplete' WHERE id = $1", [PID]);
  });

  it("a wrong code is refused; the phone that sends a valid code becomes the provider's WhatsApp (a typo on the profile no longer blocks, 18 Nov)", async () => {
    await own.say("Hasi: verify ABCDEFGHJK");
    expect(textOf(own.last())).toBe(t("en", "prov.verify_bad"));
    let p = (await pool.query("SELECT whatsapp, whatsapp_verified_number FROM provider_profiles WHERE id = $1", [PID])).rows[0];
    expect(p.whatsapp_verified_number).toBeNull();
    // The profile says 295 instead of 297: the code sent from the real phone connects it and fixes the number.
    await pool.query("UPDATE provider_profiles SET whatsapp = '+295 555 0972' WHERE id = $1", [PID]);
    const code = await newCode();
    await other.say(`Hasi: verify ${code}`);
    expect(textOf(other.last())).toBe(t("en", "prov.verify_ok"));
    p = (await pool.query("SELECT whatsapp, whatsapp_verified_number FROM provider_profiles WHERE id = $1", [PID])).rows[0];
    expect(p).toMatchObject({ whatsapp: "+297 555 0972", whatsapp_verified_number: OTHER });
    // Back to the provider's own number for the next tests.
    await pool.query("UPDATE provider_profiles SET whatsapp = '+297 555 0971', whatsapp_verified_number = NULL WHERE id = $1", [PID]);
    await pool.query("UPDATE wa_contacts SET provider_id = NULL, provider_alerts_opt_in = NULL WHERE wa_id = $1", [OTHER]);
  });

  it("the code sent from the profile's own number verifies it", async () => {
    const code = await newCode();
    await own.say(`Hasi: verify ${code}`);
    expect(textOf(own.last())).toBe(t("en", "prov.verify_ok"));
    const profile = await request(app).get("/api/provider/me/profile").set(auth);
    expect(profile.body.whatsappVerified).toBe(true);
    // WhatsApp is required for providers (18 Nov) and connecting turns job alerts on.
    expect(profile.body.whatsappRequired).toBe(true);
    const contact = (await pool.query("SELECT provider_id, provider_alerts_opt_in FROM wa_contacts WHERE wa_id = $1", [OWN])).rows[0];
    expect(contact.provider_id).toBe(PID);
    expect(contact.provider_alerts_opt_in).not.toBeNull();
    // A code works once.
    await own.say(`Hasi: verify ${code}`);
    expect(textOf(own.last())).toBe(t("en", "prov.verify_bad"));
  });

  it("with verification required, an unverified linked number gets no alerts, statements or chat", async () => {
    const { providerLinkSql } = await import("../../lib/whatsapp/providerLink.js");
    // A contact linked to the provider before the switch, never verified.
    await pool.query("UPDATE provider_profiles SET whatsapp_verified_number = NULL WHERE id = $1", [PID]);
    await pool.query("INSERT INTO wa_contacts (wa_id, provider_id, provider_alerts_opt_in) VALUES ($1, $2, now()) ON CONFLICT (wa_id) DO UPDATE SET provider_id = $2, provider_alerts_opt_in = now()", [OWN, PID]);
    const reachable = async () => (await pool.query(`SELECT wa_id FROM wa_contacts WHERE provider_id = $1 AND ${providerLinkSql()}`, [PID])).rows.length;
    expect(await reachable()).toBe(1); // switch off: as before
    process.env["PROVIDER_WHATSAPP_VERIFICATION_REQUIRED"] = "true";
    expect(await reachable()).toBe(0);
    await pool.query("UPDATE provider_profiles SET whatsapp_verified_number = $2 WHERE id = $1", [PID, OWN]);
    expect(await reachable()).toBe(1);
  });

  it("'Hasi: verify CODE' works in the middle of a job step too", async () => {
    await pool.query("UPDATE provider_profiles SET whatsapp_verified_number = NULL WHERE id = $1", [PID]);
    await pool.query("UPDATE wa_contacts SET state = $2::jsonb WHERE wa_id = $1", [OWN, JSON.stringify({ flow: "help_msg", step: "write" })]);
    const code = await newCode();
    await own.say(`Hasi: verify ${code}`);
    expect(textOf(own.last())).toBe(t("en", "prov.verify_ok"));
  });

  it("with verification required, only the verified number acts as the provider", async () => {
    process.env["PROVIDER_WHATSAPP_VERIFICATION_REQUIRED"] = "true";
    expect(await findProviderByWaId(OWN)).toBe(PID);
    // The profile number changes: no longer verified, so no provider powers until verified again.
    const patch = await request(app).patch("/api/provider/me/profile").set(auth).send({ whatsapp: "+297 555 0972" });
    expect(patch.status).toBe(200);
    expect(await findProviderByWaId(OTHER)).toBeNull();
    expect((await request(app).get("/api/provider/me/profile").set(auth)).body.whatsappVerified).toBe(false);
    const log = await pool.query("SELECT description FROM audit_logs WHERE entity_id = $1 AND action = 'update_provider_whatsapp'", [PID]);
    expect(log.rows[0]?.description).toContain("…0971");
    // The old number is freed: its next owner could verify it.
    const p = (await pool.query("SELECT whatsapp_verified_number FROM provider_profiles WHERE id = $1", [PID])).rows[0];
    expect(p.whatsapp_verified_number).toBeNull();
    // Without the switch, behaviour is as before: the profile's number acts as the provider.
    delete process.env["PROVIDER_WHATSAPP_VERIFICATION_REQUIRED"];
    expect(await findProviderByWaId(OTHER)).toBe(PID);
  });
});
