/**
 * Lucha ↔ Hasi server API: org API key, HMAC signature, replay refusal and Idempotency-Key
 * (contract hasi-lucha-v1, 1.0.0-draft.6).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { inArray, eq } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import { directClientOrganizationsTable, orgApiKeysTable } from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { issueOrgKey, orgApiError, orgIdempotency, requireOrgApi, signOrgRequest, currentHasiSigningKey } from "../lib/orgApi.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `oak-org-${tag}`, OTHER = `oak-other-${tag}`;
const admin = { authorization: `Bearer ${signToken({ sub: `oak-admin-${tag}`, role: "admin", email: `oak-admin-${tag}@test.invalid` }, 300)}` };
const staff = { authorization: `Bearer ${signToken({ sub: `oak-staff-${tag}`, role: "staff", email: `oak-staff-${tag}@test.invalid` }, 300)}` };

let apiKey = "", signing = { id: "", secret: "" }, otherSigning = { id: "", secret: "" };

// A small app with the same middleware, so writes can be counted.
let runs = 0;
const probe = express();
probe.use(express.json({ verify(req, _res, buf) { (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
const r = express.Router();
r.use(requireOrgApi(), orgIdempotency());
r.post("/echo", (req, res) => { runs++; res.status(201).json({ run: runs, got: req.body }); });
r.post("/slow", async (_req, res) => { runs++; await new Promise((ok) => setTimeout(ok, 400)); res.json({ run: runs }); });
r.post("/flaky", (_req, res) => { runs++; orgApiError(res, 503, "unavailable", "down"); });
r.post("/rule", (_req, res) => { runs++; orgApiError(res, 422, "rule", "refused"); });
r.delete("/thing", (req, res) => { runs++; res.json({ actor: req.query.actorLuchaUserId }); });
r.get("/read", (_req, res) => res.json({ ok: true }));
probe.use("/api/v1/org", r);

function signed(method: "get" | "post" | "delete", path: string, body?: unknown, opts: { idem?: string; ts?: number; key?: string; sign?: typeof signing; target?: express.Express } = {}) {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const s = opts.sign ?? signing;
  const headers = signOrgRequest({ secret: s.secret, keyId: s.id, method, pathWithQuery: path, idempotencyKey: opts.idem, body: raw, timestamp: opts.ts });
  let rq = request(opts.target ?? probe)[method](path).set("Authorization", `Bearer ${opts.key ?? apiKey}`).set(headers);
  if (raw) rq = rq.set("Content-Type", "application/json").send(raw);
  return rq;
}

describe("org API auth: key, signature, replay, idempotency", () => {
  beforeAll(async () => {
    await db.insert(directClientOrganizationsTable).values([
      { id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid` },
      { id: OTHER, name: "Other Test", financeEmail: `${OTHER}@test.invalid` },
    ]);
    const k = await request(app).post(`/api/admin/direct/client-orgs/${ORG}/api-keys`).set(admin).send({ kind: "api_key" });
    expect(k.status).toBe(201);
    apiKey = k.body.secret;
    const s = await request(app).post(`/api/admin/direct/client-orgs/${ORG}/api-keys`).set(admin).send({ kind: "lucha_signing" });
    signing = { id: s.body.id, secret: s.body.secret };
    const o = await issueOrgKey(OTHER, "lucha_signing", "test");
    otherSigning = { id: o.id, secret: o.secret };
  });

  afterAll(async () => {
    await pool.query("DELETE FROM org_idempotency_keys WHERE org_id = ANY($1)", [[ORG, OTHER]]).catch(() => {});
    await pool.query("DELETE FROM org_request_signatures WHERE org_id = ANY($1)", [[ORG, OTHER]]).catch(() => {});
    await db.delete(orgApiKeysTable).where(inArray(orgApiKeysTable.orgId, [ORG, OTHER])).catch(() => {});
    await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [[ORG, OTHER]]).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, [ORG, OTHER])).catch(() => {});
  });

  it("admin issues keys once; Hasi stores only a hash or an encrypted secret; staff cannot", async () => {
    expect(apiKey).toMatch(/^hasi_/);
    const rows = await db.select().from(orgApiKeysTable).where(eq(orgApiKeysTable.orgId, ORG));
    const key = rows.find((x) => x.kind === "api_key")!;
    expect(key.keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(apiKey);
    expect(JSON.stringify(rows)).not.toContain(signing.secret);
    const list = await request(app).get(`/api/admin/direct/client-orgs/${ORG}/api-keys`).set(admin);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain(signing.secret);
    expect(list.body[0]).not.toHaveProperty("secret");
    expect((await request(app).post(`/api/admin/direct/client-orgs/${ORG}/api-keys`).set(staff).send({ kind: "api_key" })).status).toBe(403);
  });

  it("refuses a missing or wrong key, a bad or stale signature, and another organization's signing key", async () => {
    expect((await request(app).get("/api/v1/org/cases")).body.error).toBe("unauthorized");
    expect((await signed("get", "/api/v1/org/read", undefined, { key: "hasi_wrong" })).body.error).toBe("unauthorized");
    const bad = await request(probe).get("/api/v1/org/read").set("Authorization", `Bearer ${apiKey}`)
      .set(signOrgRequest({ secret: "not-the-secret", keyId: signing.id, method: "GET", pathWithQuery: "/api/v1/org/read" }));
    expect(bad.status).toBe(401);
    expect(bad.body.error).toBe("bad_signature");
    const stale = await signed("get", "/api/v1/org/read", undefined, { ts: Math.floor(Date.now() / 1000) - 301 });
    expect(stale.body.error).toBe("stale_signature");
    expect((await signed("get", "/api/v1/org/read", undefined, { sign: otherSigning })).body.error).toBe("bad_signature");
    expect((await signed("get", "/api/v1/org/read")).status).toBe(200);
  });

  it("the signature covers method, path, query, Idempotency-Key and body", async () => {
    const body = JSON.stringify({ a: 1 });
    const h = signOrgRequest({ secret: signing.secret, keyId: signing.id, method: "POST", pathWithQuery: "/api/v1/org/echo", idempotencyKey: `k-${tag}-cov`, body });
    const tamperedBody = await request(probe).post("/api/v1/org/echo").set("Authorization", `Bearer ${apiKey}`).set(h).set("Content-Type", "application/json").send(JSON.stringify({ a: 2 }));
    expect(tamperedBody.body.error).toBe("bad_signature");
    const otherKey = await request(probe).post("/api/v1/org/echo").set("Authorization", `Bearer ${apiKey}`).set({ ...h, "Idempotency-Key": `k-${tag}-x` }).set("Content-Type", "application/json").send(body);
    expect(otherKey.body.error).toBe("bad_signature");
    const hd = signOrgRequest({ secret: signing.secret, keyId: signing.id, method: "DELETE", pathWithQuery: "/api/v1/org/thing?actorLuchaUserId=u1", idempotencyKey: `k-${tag}-del` });
    const swappedActor = await request(probe).delete("/api/v1/org/thing?actorLuchaUserId=u2").set("Authorization", `Bearer ${apiKey}`).set(hd);
    expect(swappedActor.body.error).toBe("bad_signature");
    const ok = await request(probe).delete("/api/v1/org/thing?actorLuchaUserId=u1").set("Authorization", `Bearer ${apiKey}`).set(hd);
    expect(ok.status).toBe(200);
    expect(ok.body.actor).toBe("u1");
  });

  it("a copied write is refused as replayed; a retry signed again returns the stored answer without running twice", async () => {
    const idem = `k-${tag}-replay`;
    const ts = Math.floor(Date.now() / 1000);
    const first = await signed("post", "/api/v1/org/echo", { n: 1 }, { idem, ts });
    expect(first.status).toBe(201);
    const runsAfterFirst = runs;
    const copy = await signed("post", "/api/v1/org/echo", { n: 1 }, { idem, ts });
    expect(copy.body.error).toBe("replayed");
    const retry = await signed("post", "/api/v1/org/echo", { n: 1 }, { idem, ts: ts + 1 });
    expect(retry.status).toBe(201);
    expect(retry.body).toEqual(first.body);
    expect(retry.headers["idempotent-replayed"]).toBe("true");
    expect(runs).toBe(runsAfterFirst);
  });

  it("idempotency: missing key 400, same key other body 409, in-progress 409, failures not stored, rule answers stored", async () => {
    expect((await signed("post", "/api/v1/org/echo", { n: 1 })).body.error).toBe("invalid");
    const idem = `k-${tag}-conf`;
    await signed("post", "/api/v1/org/echo", { n: 1 }, { idem });
    expect((await signed("post", "/api/v1/org/echo", { n: 2 }, { idem })).body.error).toBe("idempotency_conflict");

    const slowKey = `k-${tag}-slow`;
    const [a, b] = await Promise.all([
      signed("post", "/api/v1/org/slow", {}, { idem: slowKey }),
      new Promise((ok) => setTimeout(ok, 100)).then(() => signed("post", "/api/v1/org/slow", {}, { idem: slowKey, ts: Math.floor(Date.now() / 1000) + 1 })),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(409);
    expect(b.body.error).toBe("in_progress");

    const flaky = `k-${tag}-flaky`;
    const before = runs;
    await signed("post", "/api/v1/org/flaky", {}, { idem: flaky });
    await signed("post", "/api/v1/org/flaky", {}, { idem: flaky, ts: Math.floor(Date.now() / 1000) + 2 });
    expect(runs).toBe(before + 2);

    const rule = `k-${tag}-rule`;
    await signed("post", "/api/v1/org/rule", {}, { idem: rule });
    const again = await signed("post", "/api/v1/org/rule", {}, { idem: rule, ts: Math.floor(Date.now() / 1000) + 3 });
    expect(again.status).toBe(422);
    expect(runs).toBe(before + 3);
  });

  it("revoking the API key stops it at once; a rotated signing secret keeps the old one for the overlap", async () => {
    const rotated = await request(app).post(`/api/admin/direct/client-orgs/${ORG}/api-keys`).set(admin).send({ kind: "lucha_signing", rotate: true });
    expect(rotated.status).toBe(201);
    expect((await signed("get", "/api/v1/org/read")).status).toBe(200);
    expect((await signed("get", "/api/v1/org/read", undefined, { sign: { id: rotated.body.id, secret: rotated.body.secret } })).status).toBe(200);

    const [row] = await db.select().from(orgApiKeysTable).where(eq(orgApiKeysTable.keyHash, (await import("crypto")).createHash("sha256").update(apiKey).digest("hex")));
    const rv = await request(app).post(`/api/admin/direct/client-orgs/${ORG}/api-keys/${row.id}/revoke`).set(admin);
    expect(rv.status).toBe(200);
    expect((await signed("get", "/api/v1/org/read")).body.error).toBe("unauthorized");
  });

  it("Hasi's own signing secret is readable server-side for Hasi → Lucha calls", async () => {
    expect(await currentHasiSigningKey(ORG)).toBeNull();
    const h = await issueOrgKey(ORG, "hasi_signing", "test");
    expect(await currentHasiSigningKey(ORG)).toEqual({ keyId: h.id, secret: h.secret });
  });
});
