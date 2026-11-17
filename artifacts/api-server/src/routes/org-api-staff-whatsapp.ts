/**
 * Lucha ↔ Hasi server API, staff WhatsApp proof (contract hasi-lucha-v1, tag Staff, S6):
 *   POST /staff/:luchaUserId/whatsapp-code   one-time code (30 minutes) the listed person sends from their
 *                                            phone as "Hasi: staff CODE" (lib/orgStaffWhatsapp)
 *
 * Mounted inside routes/org-api.ts (auth, signature, replay and Idempotency-Key already applied). Hasi
 * keeps only a hash of the code: the answer is not kept by the idempotency store; a retry with the same
 * Idempotency-Key gets the same code again (derived from the key), a new key a new code.
 */
import { Router, type Request } from "express";
import { orgApiError, type OrgApiRequest } from "../lib/orgApi";
import { StaffCodeUnavailableError, issueStaffWhatsappCode, staffCodeWaLink, staffSendText } from "../lib/orgStaffWhatsapp";

const router = Router();
const orgOf = (req: Request) => (req as OrgApiRequest).orgApi.orgId;

router.post("/staff/:luchaUserId/whatsapp-code", async (req, res) => {
  const orgId = orgOf(req);
  const luchaUserId = String(req.params.luchaUserId ?? "").trim();
  const key = String(req.headers["idempotency-key"] ?? "").trim();
  if (!luchaUserId || luchaUserId.length > 100) return orgApiError(res, 404, "not_found", "This person is not on the staff list.");
  let issued: Awaited<ReturnType<typeof issueStaffWhatsappCode>>;
  try {
    issued = await issueStaffWhatsappCode(orgId, luchaUserId, key);
  } catch (err) {
    if (err instanceof StaffCodeUnavailableError) {
      return orgApiError(res, 503, "unavailable", "Staff WhatsApp codes are not available: Hasi's server is missing its secret. Hasi has to fix this; try again later.");
    }
    throw err;
  }
  if (!issued) return orgApiError(res, 404, "not_found", "This person is not on the staff list.");
  const waLink = await staffCodeWaLink(issued.code);
  res.locals.orgIdempotencyNoStore = true;
  res.json({ code: issued.code, sendText: staffSendText(issued.code), ...(waLink ? { waLink } : {}), expiresAt: issued.expiresAt.toISOString() });
});

export default router;
