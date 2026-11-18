/**
 * WhatsApp endpoints for the shared Sync Technologies number.
 *   GET  /api/whatsapp/webhook   Meta's handshake
 *   POST /api/whatsapp/webhook   Meta's signed messages → front door → Hasi bot / Aruba Theory
 *   POST /api/whatsapp/handoff   another bot hands a person over {"waId","serviceId"} (Bearer WHATSAPP_ROUTER_ADMIN_TOKEN)
 *   GET  /api/whatsapp/status    admin: configuration problems and queue size (no personal data)
 */
import { Router, type Request, type Response } from "express";
import crypto from "node:crypto";
import { requireAuth } from "../lib/auth";
import { configProblems, whatsappConfig, whatsappEnabled } from "../lib/whatsapp/config";
import { deliverNow, getFrontDoor } from "../lib/whatsapp/service";
import { refreshTemplateStatus, templateStatusSummary } from "../lib/whatsapp/cloudApi";

const router = Router();

router.get("/webhook", (req: Request, res: Response) => {
  if (!whatsappEnabled()) { res.status(503).send("WhatsApp not configured"); return; }
  const r = getFrontDoor().verify(req.query as Record<string, unknown>);
  res.status(r.status).type("text/plain").send(r.body);
});

router.post("/webhook", async (req: Request, res: Response) => {
  if (!whatsappEnabled()) { res.status(503).send("WhatsApp not configured"); return; }
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  const r = await getFrontDoor().receive(raw, req.header("x-hub-signature-256"));
  res.status(r.status).type("text/plain").send(r.body);
  if (r.status === 200) deliverNow().catch((err) => req.log.error({ err }, "WhatsApp delivery failed"));
});

function tokenMatches(given: string | undefined, expected: string): boolean {
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(`Bearer ${expected}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

router.post("/handoff", async (req: Request, res: Response) => {
  if (!whatsappEnabled()) { res.status(503).json({ error: "WhatsApp not configured" }); return; }
  if (!tokenMatches(req.header("authorization"), whatsappConfig().adminToken)) { res.status(401).json({ error: "Unauthorized" }); return; }
  const { waId, serviceId } = (req.body ?? {}) as { waId?: string; serviceId?: string };
  const ok = await getFrontDoor().handoff(String(waId ?? ""), String(serviceId ?? ""));
  if (!ok) { res.status(400).json({ error: "Unknown service or bad waId" }); return; }
  deliverNow().catch(() => {});
  res.json({ ok: true });
});

router.get("/status", requireAuth("admin"), async (_req: Request, res: Response) => {
  const problems = configProblems();
  const pending = whatsappEnabled() ? await getFrontDoor().pendingCount().catch(() => null) : null;
  res.json({
    enabled: problems.length === 0,
    problems,
    services: whatsappConfig().services.map((s) => ({ id: s.id, label: s.label, internal: s.webhookUrl.startsWith("internal:") })),
    pendingDeliveries: pending,
    templates: whatsappEnabled() ? await refreshTemplateStatus().then(() => templateStatusSummary()).catch(() => templateStatusSummary()) : null,
  });
});

export default router;
