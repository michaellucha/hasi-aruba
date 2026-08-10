/**
 * Public video proof route — no authentication required.
 * Mounted at /api/proof
 *
 * GET /api/proof/:token
 *   Resolves the token → assignment and returns:
 *   - Non-sensitive job metadata (assignment number, property, date, org)
 *   - Proxy video URLs (/api/proof/:token/video/:index) — never raw GCS URLs
 *   - 404 if token not found; 410 if revoked
 *
 * GET /api/proof/:token/video/:index
 *   Per-video access endpoint.
 *   Checks revocation status on every request, then issues a short-lived (60 s)
 *   GCS signed URL redirect. Revocation is immediately effective.
 *
 * Security model
 *   Videos served through this endpoint are limited to URLs that:
 *   (a) appear in the assignment's completionImagesJson (completion-phase only), AND
 *   (b) exist in directAssignmentMediaTable for the same assignmentId with mediaType = 'video'
 *       (meaning they were validated via upload token at the time of completion submission).
 *   No arbitrary path can be signed — the intersection of (a) and (b) acts as an allowlist.
 */
import { Router } from "express";
import { eq, and, inArray } from "drizzle-orm";
import {
  db,
  directProofTokensTable,
  directAssignmentsTable,
  directClientOrganizationsTable,
  directAssignmentMediaTable,
} from "@workspace/db";
import { ObjectStorageService } from "../lib/objectStorage";

const router = Router();
const objectStorageService = new ObjectStorageService();

// ── helpers ──────────────────────────────────────────────────────────────────

/**
 * Parse ALL URL candidates from completionImagesJson regardless of mediaType.
 * Used only as a filter set — the actual allowed-video list is determined by
 * cross-referencing against directAssignmentMediaTable (which has trusted MIME types).
 */
function parseCandidateUrlsFromCompletion(completionImagesJson: string | null | undefined): string[] {
  const parsed: unknown[] = (() => { try { return JSON.parse(completionImagesJson ?? "[]"); } catch { return []; } })();
  return parsed.flatMap(entry => {
    if (typeof entry === "string") return [entry];
    if (entry && typeof entry === "object") {
      const e = entry as Record<string, unknown>;
      if (typeof e.url === "string") return [e.url as string];
    }
    return [];
  });
}

/**
 * Resolve the validated, ordered list of video URLs for an assignment.
 *
 * Algorithm:
 *  1. Parse completionImagesJson to get candidate URLs in submission order.
 *  2. Query directAssignmentMediaTable for rows belonging to THIS assignment
 *     with mediaType = 'video' and url IN (candidates).
 *  3. Intersect — only URLs present in both sources are eligible.
 *  4. Return them in the order they appear in completionImagesJson so the
 *     index shown in the PDF matches the index served here.
 */
async function resolveValidatedVideoUrls(
  assignmentId: string,
  completionImagesJson: string | null | undefined,
): Promise<string[]> {
  const candidates = parseCandidateUrlsFromCompletion(completionImagesJson);
  if (candidates.length === 0) return [];

  // Query only rows that are (a) for this assignment, (b) a video, (c) in the candidate set
  const validatedRows = await db
    .select({ url: directAssignmentMediaTable.url })
    .from(directAssignmentMediaTable)
    .where(
      and(
        eq(directAssignmentMediaTable.assignmentId, assignmentId),
        eq(directAssignmentMediaTable.mediaType, "video"),
        inArray(directAssignmentMediaTable.url, candidates),
      ),
    );

  const validatedSet = new Set(validatedRows.map(r => r.url));

  // Return in completion-JSON order so PDF video index == proof page index
  return candidates.filter(url => validatedSet.has(url));
}

/** Resolve and validate a proof token row. */
async function resolveToken(token: string) {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const [row] = await db
    .select({
      assignmentId: directProofTokensTable.assignmentId,
      revokedAt: directProofTokensTable.revokedAt,
    })
    .from(directProofTokensTable)
    .where(eq(directProofTokensTable.token, token))
    .limit(1);
  return row ?? null;
}

// ── GET /api/proof/:token ─────────────────────────────────────────────────────

router.get("/:token", async (req, res) => {
  const { token } = req.params;
  const tokenRow = await resolveToken(token);

  if (!tokenRow) {
    res.status(404).json({ error: "Proof not found" });
    return;
  }
  if (tokenRow.revokedAt) {
    res.status(410).json({ error: "Proof unavailable", revoked: true });
    return;
  }

  const { assignmentId } = tokenRow;

  // Load assignment + org (non-sensitive fields only)
  const [row] = await db
    .select({
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      propertyName: directAssignmentsTable.propertyName,
      completionDate: directAssignmentsTable.completionDate,
      completionImagesJson: directAssignmentsTable.completionImagesJson,
      orgName: directClientOrganizationsTable.name,
    })
    .from(directAssignmentsTable)
    .leftJoin(
      directClientOrganizationsTable,
      eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id),
    )
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);

  if (!row) {
    res.status(404).json({ error: "Proof not found" });
    return;
  }

  // Build validated video list: completion-JSON order, cross-checked against
  // directAssignmentMediaTable (upload-token-validated, assignment-scoped, video MIME only)
  const videoUrls = await resolveValidatedVideoUrls(assignmentId, row.completionImagesJson);

  // Return proxy paths — NOT signed GCS URLs — so revocation is enforced per request
  const videos = videoUrls.map((_, i) => ({
    label: `Video ${i + 1}`,
    proxyUrl: `/api/proof/${encodeURIComponent(token)}/video/${i}`,
  }));

  res.json({
    assignmentNumber: row.assignmentNumber,
    propertyName: row.propertyName,
    serviceDate: row.completionDate ?? null,
    orgName: row.orgName ?? null,
    videos,
  });
});

// ── GET /api/proof/:token/video/:index ────────────────────────────────────────
// Revocation-aware per-video proxy. Validates token + checks revocation on every
// request, then issues a 60 s signed URL redirect. This means:
//   - Revocation is immediately effective (no stored signed URL survives revocation)
//   - Only upload-token-validated, assignment-scoped video objects can be signed

router.get("/:token/video/:index", async (req, res) => {
  const { token, index } = req.params;
  const tokenRow = await resolveToken(token);

  if (!tokenRow) {
    res.status(404).json({ error: "Proof not found" });
    return;
  }
  if (tokenRow.revokedAt) {
    res.status(410).json({ error: "Proof unavailable", revoked: true });
    return;
  }

  const { assignmentId } = tokenRow;
  const videoIndex = parseInt(index, 10);
  if (isNaN(videoIndex) || videoIndex < 0) {
    res.status(400).json({ error: "Invalid video index" });
    return;
  }

  // Load assignment completion JSON
  const [row] = await db
    .select({ completionImagesJson: directAssignmentsTable.completionImagesJson })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);

  if (!row) {
    res.status(404).json({ error: "Assignment not found" });
    return;
  }

  // Resolve validated video list (same allowlist logic as the metadata endpoint)
  const videoUrls = await resolveValidatedVideoUrls(assignmentId, row.completionImagesJson);
  if (videoIndex >= videoUrls.length) {
    res.status(404).json({ error: "Video not found" });
    return;
  }

  const storagePath = videoUrls[videoIndex];
  try {
    // 60-second TTL: short enough to make revocation near-immediate in practice
    const signedUrl = await objectStorageService.getSignedDownloadURL(storagePath, 60);
    res.redirect(302, signedUrl);
  } catch {
    res.status(502).json({ error: "Unable to retrieve video" });
  }
});

export default router;
