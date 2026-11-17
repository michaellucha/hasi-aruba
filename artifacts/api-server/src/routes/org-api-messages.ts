/**
 * Lucha ↔ Hasi server API, Provider conversation (contract hasi-lucha-v1, tag "Provider conversation"):
 *   POST /cases/:caseId/messages         Lucha staff (StaffActor checks) or Lucha's AI writes to the case's
 *                                        provider, in the visit's job chat (portal + WhatsApp, "<name> · Lucha")
 *   GET  /cases/:caseId/messages?after=  backfill of that conversation (events are the normal path)
 *
 * Mounted inside routes/org-api.ts (auth, signature, replay and Idempotency-Key already applied). The
 * work is in lib/orgCaseMessages.ts. Never in a response: a provider's phone or email, Hasi's internal
 * notes, access cards or the original of a message whose contact details were hidden.
 */
import { Router, type Request, type Response } from "express";
import { and, eq } from "drizzle-orm";
import { db, directCasesTable, type DirectCase } from "@workspace/db";
import { orgApiError, type OrgApiRequest } from "../lib/orgApi";
import { caseVisits, checkStaffActor, copyLuchaFile, currentVisit } from "../lib/orgCases";
import {
  MESSAGE_SUBJECTS, PROVIDER_ON_CASE, caseMessagesAfter, messageViews, recentOrgMessages, sendCaseMessage, type MessageAuthor,
} from "../lib/orgCaseMessages";
import { aiMessageAllowed } from "../lib/orgCoordination";

const router = Router();

const orgOf = (req: Request) => (req as OrgApiRequest).orgApi.orgId;
const bad = (res: Response, message: string, details?: unknown) => orgApiError(res, 400, "invalid", message, details);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;

/** Contract: 60 messages per case per hour. */
export const MESSAGES_PER_CASE_HOUR = 60;
const BACKFILL_LIMIT = 200;
/** What the provider chat can show (routes/chat.ts ALLOWED_CHAT_IMAGE_TYPES, without voice notes). */
const MESSAGE_FILE_TYPES = /^(image\/(jpeg|png|webp)|video\/(mp4|quicktime|webm|x-m4v))$/;

async function orgCase(req: Request): Promise<DirectCase | null> {
  const [c] = await db.select().from(directCasesTable)
    .where(and(eq(directCasesTable.id, String(req.params.caseId)), eq(directCasesTable.orgId, orgOf(req)))).limit(1);
  return c ?? null;
}

function authorOf(v: unknown): MessageAuthor | null {
  const a = (v ?? {}) as Record<string, unknown>;
  if (a.kind === "staff" && str(a.luchaUserId, 100) && str(a.displayName, 80)) {
    return { kind: "staff", luchaUserId: a.luchaUserId.trim(), displayName: a.displayName.trim() };
  }
  if (a.kind === "ai" && str(a.proposalId, 100)) return { kind: "ai", proposalId: a.proposalId.trim() };
  return null;
}

// ─── POST /cases/:caseId/messages ────────────────────────────────────────────

router.post("/cases/:caseId/messages", async (req, res) => {
  const orgId = orgOf(req);
  const b = (req.body ?? {}) as Record<string, any>;
  const files = b.attachments === undefined || b.attachments === null ? [] : b.attachments;
  if (!Array.isArray(files) || files.length > 5 || !files.every((f: any) => f && typeof f.url === "string" && f.url.length <= 2000
      && (f.mediaType === undefined || ["photo", "video", "document"].includes(f.mediaType)))) {
    return bad(res, "attachments: at most 5, each with a url and mediaType photo, video or document.");
  }
  if (typeof b.text !== "string" || b.text.length > 4000) return bad(res, "text is required (at most 4000 characters).");
  const text = b.text.trim();
  if (!text && files.length === 0) return bad(res, "text is empty.");
  if (b.subject !== undefined && b.subject !== null && !MESSAGE_SUBJECTS.includes(b.subject)) {
    return bad(res, `subject must be one of ${MESSAGE_SUBJECTS.join(", ")}.`);
  }
  const author = authorOf(b.author);
  if (!author) return bad(res, "author must be { kind: staff, luchaUserId, displayName } or { kind: ai, proposalId }.");

  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  if (author.kind === "staff" && !(await checkStaffActor(orgId, author.luchaUserId, c.externalPropertyId))) {
    return orgApiError(res, 403, "forbidden", "This person is not on the staff list for this home.");
  }
  // Lucha's AI writes only through a proposal a person approved, or one its mode runs at once (supervised
  // mode cannot be bypassed by posting the message directly).
  if (author.kind === "ai") {
    const allowed = await aiMessageAllowed(orgId, c.id, author.proposalId);
    if (!allowed.ok) return orgApiError(res, 403, "forbidden", allowed.reason, { field: "author.proposalId" });
  }
  if (c.cancelledAt) return orgApiError(res, 409, "case_closed", "The case is cancelled.");
  const cur = currentVisit(await caseVisits(c.id));
  if (!cur || !cur.assignedProviderId || !PROVIDER_ON_CASE.includes(cur.status)) {
    return orgApiError(res, 409, "conflict", "No provider is on this case yet; Hasi passes the case details to the provider who accepts it.");
  }
  const recent = await recentOrgMessages(c.id);
  if (recent.count >= MESSAGES_PER_CASE_HOUR) {
    res.setHeader("Retry-After", String(recent.retryAfterSeconds));
    return orgApiError(res, 429, "rate_limited", `At most ${MESSAGES_PER_CASE_HOUR} messages per case per hour.`);
  }

  // Lucha's links are signed for about an hour: the files are copied now (photos and videos only).
  if (files.some((f: any) => f.mediaType === "document")) {
    return orgApiError(res, 422, "rule", "Documents cannot be shown in the provider's chat yet; send photos or videos.", { field: "attachments" });
  }
  const saved: { key: string; type: string }[] = [];
  for (const [i, f] of files.entries()) {
    const r = await copyLuchaFile(f.url, MESSAGE_FILE_TYPES, `org-messages/${c.id}`, { caseId: c.id });
    if (r.ok) { saved.push({ key: r.key, type: r.type }); continue; }
    if (r.reason === "failed") return orgApiError(res, 503, "unavailable", "An attachment could not be copied just now; try again.", { index: i });
    return orgApiError(res, 422, "rule", r.reason === "host"
      ? "Attachment links must be https links on Lucha's media host."
      : "Attachments must be a photo (JPEG, PNG, WebP) or a video (MP4, MOV, WebM) of at most 15 MB.", { index: i });
  }

  const sent = await sendCaseMessage(c, cur, { text, subject: b.subject ?? undefined, author, files: saved });
  if (sent === "closed") return orgApiError(res, 409, "case_closed", "The provider's chat for this visit is closed.");
  res.status(201).json(sent);
});

// ─── GET /cases/:caseId/messages?after= ──────────────────────────────────────

router.get("/cases/:caseId/messages", async (req, res) => {
  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  const after = typeof req.query.after === "string" && req.query.after ? req.query.after : null;
  if (after !== null && after.length > 100) return bad(res, "after must be a message id.");
  const rows = await caseMessagesAfter(c.id, after, BACKFILL_LIMIT);
  if (!rows) return bad(res, "after is not a message of this case.");
  res.json({ messages: await messageViews(rows) });
});

export default router;
