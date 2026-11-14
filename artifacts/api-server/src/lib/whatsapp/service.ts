import { logger } from "../logger";
import { HASI_SERVICE_ID, whatsappConfig, whatsappEnabled, normalizeWaId } from "./config";
import { FrontDoor } from "./frontDoor";
import { whatsappFetch } from "./cloudApi";
import { handleHasiPayload } from "./bot";
import { hasiKnows } from "./bot/contacts";

let frontDoor: FrontDoor | null = null;

/** The one front door for the shared number (rebuilt when settings change, e.g. in tests). */
export function getFrontDoor(): FrontDoor {
  const cfg = whatsappConfig();
  if (!frontDoor || frontDoor.cfg !== cfg) {
    frontDoor = new FrontDoor({
      cfg,
      internal: { [HASI_SERVICE_ID]: handleHasiPayload },
      internalClaims: { [HASI_SERVICE_ID]: hasiKnows },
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
  logger.info({ services: whatsappConfig().services.map((s) => s.id) }, "WhatsApp channel started");
}
