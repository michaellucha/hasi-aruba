import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import { Router } from "express";
import {
  db,
  hostfullyIntegrationTable,
  hostfullyWebhookEventsTable,
} from "@workspace/db";
import { eq } from "drizzle-orm";
import { syncHostfully, webhookEventId } from "../lib/hostfully";
import { logger } from "../lib/logger";

const router = Router();

export function validHostfullySignature(secret: string, body: string | Buffer, supplied: string): boolean {
  const normalized = supplied.replace(/^sha256=/i, "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) return false;
  const expected = createHmac("sha256", secret).update(body).digest("hex");
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(normalized, "hex"));
}

router.post("/", async (req, res) => {
  const secret = process.env.HOSTFULLY_WEBHOOK_SECRET?.trim();
  if (!secret) {
    res.status(503).json({ error: "Hostfully webhook is not configured" });
    return;
  }
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body)
    ? req.body as Record<string, unknown>
    : {};
  const rawBody = (req as typeof req & { rawBody?: Buffer }).rawBody
    ?? Buffer.from(JSON.stringify(body));
  const signature = String(req.header("x-hostfully-signature") ?? req.header("x-webhook-signature") ?? "");
  if (!validHostfullySignature(secret, rawBody, signature)) {
    res.status(401).json({ error: "Invalid webhook signature" });
    return;
  }

  const eventType = typeof body.event_type === "string"
    ? body.event_type
    : typeof body.eventType === "string" ? body.eventType : "UNKNOWN";
  const eventId = webhookEventId(body, req.header("x-hostfully-event-id") ?? undefined);
  const propertyUid = typeof body.property_uid === "string"
    ? body.property_uid
    : typeof body.propertyUid === "string" ? body.propertyUid : null;
  const reservationUid = typeof body.lead_uid === "string"
    ? body.lead_uid
    : typeof body.reservationUid === "string" ? body.reservationUid : null;

  const [created] = await db.insert(hostfullyWebhookEventsTable).values({
    id: randomUUID(),
    eventId,
    eventType,
    propertyUid,
    reservationUid,
    payloadJson: {
      eventType,
      propertyUid,
      reservationUid,
    },
  }).onConflictDoNothing().returning();

  if (!created) {
    res.json({ ok: true, duplicate: true });
    return;
  }

  await db.update(hostfullyIntegrationTable).set({
    lastWebhookAt: new Date(),
    webhookStatus: "healthy",
  }).where(eq(hostfullyIntegrationTable.id, "singleton"));

  try {
    await syncHostfully();
    await db.update(hostfullyWebhookEventsTable).set({
      status: "processed",
      error: null,
      processedAt: new Date(),
    }).where(eq(hostfullyWebhookEventsTable.eventId, eventId));
    res.json({ ok: true, duplicate: !created });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook reconciliation failed";
    await db.update(hostfullyWebhookEventsTable).set({
      status: "failed",
      error: message.slice(0, 500),
    }).where(eq(hostfullyWebhookEventsTable.eventId, eventId));
    logger.warn({ eventType, eventId }, "Hostfully webhook accepted but reconciliation failed");
    res.status(202).json({ ok: true, queuedForRetry: true });
  }
});

export default router;