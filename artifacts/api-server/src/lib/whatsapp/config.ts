/**
 * WhatsApp settings (Replit Secrets). Without the four WHATSAPP_* basics nothing is sent and
 * the webhook answers 503, so the rest of Hasi is unaffected.
 *
 *   WHATSAPP_ACCESS_TOKEN        system-user token for the shared Sync Technologies number
 *   WHATSAPP_PHONE_NUMBER_ID     the number's id in WhatsApp Manager (not the phone number)
 *   WHATSAPP_APP_SECRET          Meta app secret (same value Aruba Theory uses to check signatures)
 *   WHATSAPP_VERIFY_TOKEN        any string, also typed into Meta's webhook settings
 *   WHATSAPP_GRAPH_VERSION       optional, default v23.0
 *   WHATSAPP_FRONT_DOOR_SERVICES optional JSON list of the other bots on the number, e.g.
 *     [{"id":"aruba-theory","label":"Driving theory exam",
 *       "webhookUrl":"https://arubatheory.com/api/whatsapp/webhook",
 *       "claimUrl":"https://arubatheory.com/api/whatsapp/claim","claimSecret":"…",
 *       "prefixes":["Halo Aruba Theory"],"contains":["ArubaTheory PRO"]}]
 *   WHATSAPP_ROUTER_ADMIN_TOKEN  optional bearer token other bots use for POST /api/whatsapp/handoff
 *   WHATSAPP_MENU_TEXT           optional greeting above the service menu
 */

export type FrontDoorService = {
  id: string;
  label: string;
  /** "internal:hasi" for Hasi itself; an https URL for other bots. */
  webhookUrl: string;
  prefixes?: string[];
  contains?: string[];
  /** Words that pick this service when someone types instead of tapping the menu. */
  keywords?: string[];
  claimUrl?: string;
  claimSecret?: string;
};

export type WhatsappConfig = {
  accessToken: string;
  phoneNumberId: string;
  appSecret: string;
  verifyToken: string;
  graphVersion: string;
  services: FrontDoorService[];
  menuText: string;
  menuCommands: string[];
  stickyDays: number;
  adminToken: string;
};

export const HASI_SERVICE_ID = "hasi";
export const HASI_INTERNAL_URL = "internal:hasi";

export function parseServices(raw: string | undefined): FrontDoorService[] {
  if (!raw || !raw.trim()) return [];
  const list = JSON.parse(raw) as FrontDoorService[];
  if (!Array.isArray(list)) throw new Error("WHATSAPP_FRONT_DOOR_SERVICES must be a JSON array");
  const seen = new Set<string>([HASI_SERVICE_ID]);
  for (const s of list) {
    if (!s.id || !s.label || !s.webhookUrl) throw new Error(`Service needs id, label and webhookUrl: ${s.id ?? "?"}`);
    if (!/^[a-z0-9-]+$/.test(s.id)) throw new Error(`Service id must be lowercase letters, digits or dashes: ${s.id}`);
    if (seen.has(s.id)) throw new Error(`Duplicate service id: ${s.id}`);
    if (s.label.length > 20) throw new Error(`Menu label over 20 characters: ${s.label}`);
    if (!/^https:\/\//.test(s.webhookUrl) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(s.webhookUrl)) {
      throw new Error(`Service ${s.id} webhookUrl must be https`);
    }
    seen.add(s.id);
  }
  return list;
}

/** The Hasi entry in the front door. Other bots come first in the menu. */
export function hasiService(): FrontDoorService {
  return {
    id: HASI_SERVICE_ID, label: "Home repairs", webhookUrl: HASI_INTERNAL_URL, prefixes: ["Hasi:", "Hasi Aruba"],
    keywords: ["home repairs", "home repair", "repair", "repairs", "reparación", "reparacion", "reparaciones", "casa", "hasi"],
  };
}

let cached: WhatsappConfig | null = null;

export function whatsappConfig(env: NodeJS.ProcessEnv = process.env): WhatsappConfig {
  if (cached && env === process.env) return cached;
  let others: FrontDoorService[] = [];
  try {
    others = parseServices(env["WHATSAPP_FRONT_DOOR_SERVICES"]);
  } catch {
    others = []; // reported by configProblems()
  }
  const cfg: WhatsappConfig = {
    accessToken: env["WHATSAPP_ACCESS_TOKEN"] || "",
    phoneNumberId: env["WHATSAPP_PHONE_NUMBER_ID"] || "",
    appSecret: env["WHATSAPP_APP_SECRET"] || "",
    verifyToken: env["WHATSAPP_VERIFY_TOKEN"] || "",
    graphVersion: env["WHATSAPP_GRAPH_VERSION"] || "v23.0",
    services: [...others, hasiService()],
    menuText: env["WHATSAPP_MENU_TEXT"] || "Welcome to Sync Technologies. What can we help you with?",
    menuCommands: ["menu", "menú"],
    stickyDays: 90,
    adminToken: env["WHATSAPP_ROUTER_ADMIN_TOKEN"] || "",
  };
  if (env === process.env) cached = cfg;
  return cfg;
}

/** For tests: forget the cached settings. */
export function resetWhatsappConfigCache(): void { cached = null; }

export function configProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const c = whatsappConfig(env);
  const p: string[] = [];
  if (!c.accessToken) p.push("WHATSAPP_ACCESS_TOKEN is missing");
  if (!c.phoneNumberId) p.push("WHATSAPP_PHONE_NUMBER_ID is missing");
  if (!c.appSecret) p.push("WHATSAPP_APP_SECRET is missing");
  if (!c.verifyToken) p.push("WHATSAPP_VERIFY_TOKEN is missing");
  try { parseServices(env["WHATSAPP_FRONT_DOOR_SERVICES"]); } catch (e) { p.push(`WHATSAPP_FRONT_DOOR_SERVICES: ${(e as Error).message}`); }
  return p;
}

export function whatsappEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return configProblems(env).length === 0;
}

/** Digits only, with Aruba's 297 added to a bare 7-digit local number. */
export function normalizeWaId(raw: string | null | undefined): string {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 7) return `297${d}`;
  return d.replace(/^00/, "");
}
