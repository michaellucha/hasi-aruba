import { logger } from "../logger";
import { HASI_SERVICE_ID, whatsappConfig, whatsappEnabled, normalizeWaId } from "./config";
import { FrontDoor } from "./frontDoor";
import { whatsappFetch } from "./cloudApi";
import { handleHasiPayload } from "./bot";
import { hasiKnows } from "./bot/contacts";
import { isVerifiedStaffNumber } from "../orgStaffWhatsapp";

let frontDoor: FrontDoor | null = null;

/** The one front door for the shared number (rebuilt when settings change, e.g. in tests). */
export function getFrontDoor(): FrontDoor {
  const cfg = whatsappConfig();
  if (!frontDoor || frontDoor.cfg !== cfg) {
    frontDoor = new FrontDoor({
      cfg,
      internal: { [HASI_SERVICE_ID]: handleHasiPayload },
      internalClaims: { [HASI_SERVICE_ID]: hasiKnows },
      // A verified Lucha staff number always reaches Hasi's staff flow (slice D).
      priorityClaims: { [HASI_SERVICE_ID]: isVerifiedStaffNumber },
      fetch: (...args) => whatsappFetch()(...args),
    });
  }
  return frontDoor;
}

export function resetFrontDoor(): void { frontDoor = null; }

let running: Promise<number> | null = null;

/** Deliver queued messages now; concurrent calls share one run so a person's messages stay in order. */
export function deliverNow(): Promise<number> {
  if (running) return running;
  running = (async () => {
    let total = 0;
    try {
      for (let i = 0; i < 10; i++) {
        const n = await getFrontDoor().deliverDue(20);
        total += n;
        if (n < 20) break;
      }
    } finally {
      running = null;
    }
    return total;
  })();
  return running;
}

/** Hasi is about to start a conversation (alert, reminder): make sure replies come back to Hasi. */
export async function claimForHasi(rawWaId: string): Promise<void> {
  if (!whatsappEnabled()) return;
  await getFrontDoor().claimForHasi(normalizeWaId(rawWaId)).catch((err) =>
    logger.warn({ err: String(err) }, "WhatsApp: could not claim contact for Hasi"));
}

/** Retention: delivered queue rows after 7 days, held messages after 2 days, log text after 180 days. */
export async function cleanupOldWhatsappData(): Promise<void> {
  const { pool } = await import("@workspace/db");
  await pool.query("DELETE FROM wa_router_outbox WHERE delivered_at < now() - interval '7 days' OR (next_attempt_at IS NULL AND created_at < now() - interval '7 days')");
  await pool.query("DELETE FROM wa_router_held WHERE created_at < now() - interval '2 days'");
  await pool.query("UPDATE wa_messages SET body = NULL WHERE body IS NOT NULL AND created_at < now() - interval '180 days'");
}

let timer: NodeJS.Timeout | null = null;

export function startWhatsappJob(): void {
  if (timer) return;
  if (!whatsappEnabled()) {
    logger.info("WhatsApp channel not configured — webhook disabled, nothing will be sent");
    return;
  }
  timer = setInterval(() => {
    deliverNow().catch((err) => logger.error({ err }, "WhatsApp delivery loop failed"));
  }, 5000);
  // Keep message text only as long as it is useful (the job chat keeps the real history).
  setInterval(() => { cleanupOldWhatsappData().catch((err) => logger.warn({ err }, "WhatsApp cleanup failed")); }, 3600e3);
  logger.info({ services: whatsappConfig().services.map((s) => s.id) }, "WhatsApp channel started");
}
