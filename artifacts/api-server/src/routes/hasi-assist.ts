/**
 * Hasi Assist — AI writing assistance endpoints.
 *
 * All endpoints are authenticated. The OpenAI API key never reaches the browser.
 * Each endpoint sanitizes inputs before any AI call and validates output before
 * returning it to the client.
 *
 * Two-phase flow:
 *  1. confirmed: false  → sanitize only, return sanitizedText for user review (no AI call)
 *  2. confirmed: true   → client sends back the exact sanitizedText they reviewed;
 *                         server uses that immutable text for the AI call (never re-sanitizes raw input)
 */

import { Router } from "express";
import { createHash, createHmac } from "crypto";
import {
  db,
  aiAssistEventsTable,
  directAssignmentsTable,
  directAssignmentInvitesTable,
  directClientOrgProvidersTable,
  jobsTable,
  directClientOrganizationsTable,
  luchaPropertiesTable,
  serviceCategoriesTable,
    directCategoriesTable,
  arubaAreasTable,
} from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { generateId } from "../lib/tokens";
import { openaiClient, OPENAI_MODEL } from "../lib/openai";
import { sanitizeText } from "../lib/sanitize";
import { validateAssistOutput, validatePlainText } from "../lib/assist-output-validator";
import { getAssistSettings, atomicReserveSlot, type AssistSettings } from "../lib/assist-limits";
import { logger } from "../lib/logger";
import { organizationHasPropertyAccess } from "../lib/direct-property-access";

// ─── Preview token (structured HMAC, bound to user/feature/record/expiry) ────
//
// Format: base64url(JSON payload) + "." + HMAC-SHA256(base64url(JSON payload))
//
// The payload embeds: userId, featureType, relatedRecordId, expiry (15 min),
// and sha256(sanitizedText). This means:
//   - The token is tied to the specific user who requested the preview
//   - It is tied to the specific endpoint (featureType) and record
//   - It expires after 15 minutes — cannot be replayed indefinitely
//   - It binds the sanitizedText the server produced, via its hash
//
// On confirmation, the server verifies all fields before trusting the
// client-supplied sanitizedText, then re-sanitizes as defense-in-depth.

const PREVIEW_HMAC_SECRET =
  process.env.SESSION_SECRET ?? "hasi-dev-preview-secret-change-in-production";
const PREVIEW_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes

interface PreviewPayload {
  userId: string;
  featureType: string;
  relatedRecordId: string | null;
  exp: number; // unix ms
  textHash: string; // sha256(sanitizedText)
}

function b64url(s: string): string {
  return Buffer.from(s, "utf8").toString("base64url");
}

function signPreviewToken(payload: PreviewPayload): string {
  const encoded = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", PREVIEW_HMAC_SECRET)
    .update(encoded, "utf8")
    .digest("hex");
  return `${encoded}.${sig}`;
}

interface PreviewVerifyResult {
  ok: boolean;
  error?: string;
  payload?: PreviewPayload;
}

function verifyPreviewToken(
  token: string,
  sanitizedText: string,
  userId: string,
  featureType: string,
  relatedRecordId: string | null,
): PreviewVerifyResult {
  const dotIdx = token.lastIndexOf(".");
  if (dotIdx < 0) return { ok: false, error: "MALFORMED" };

  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);

  // Verify HMAC
  const expected = createHmac("sha256", PREVIEW_HMAC_SECRET)
    .update(encoded, "utf8")
    .digest("hex");
  if (expected.length !== sig.length) return { ok: false, error: "SIG_MISMATCH" };
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  }
  if (diff !== 0) return { ok: false, error: "SIG_MISMATCH" };

  // Decode payload
  let payload: PreviewPayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "MALFORMED" };
  }

  // Check expiry
  if (Date.now() > payload.exp) return { ok: false, error: "EXPIRED" };

  // Check binding fields
  if (payload.userId !== userId) return { ok: false, error: "USER_MISMATCH" };
  if (payload.featureType !== featureType) return { ok: false, error: "FEATURE_MISMATCH" };
  if (payload.relatedRecordId !== relatedRecordId) return { ok: false, error: "RECORD_MISMATCH" };

  // Verify text hash
  const textHash = sha256(sanitizedText);
  if (payload.textHash !== textHash) return { ok: false, error: "TEXT_MISMATCH" };

  return { ok: true, payload };
}

const router = Router();
router.use(requireAuth("admin", "staff", "provider"));

const MAX_INPUT_LENGTH = 2000;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Estimate cost in USD given token counts for a model. Very rough estimate. */
function estimateCost(model: string, inputTokens: number, outputTokens: number): number {
  if (model.includes("4o-mini")) {
    return (inputTokens * 0.00000015) + (outputTokens * 0.0000006);
  }
  return (inputTokens * 0.000005) + (outputTokens * 0.000015);
}

/**
 * Check whether a feature sub-toggle is enabled for the given feature type.
 * Returns null if enabled, or an error code string if disabled.
 */
function getFeatureDisabledCode(featureType: string, settings: AssistSettings): string | null {
  const map: Record<string, keyof AssistSettings> = {
    "job-draft":               "assistJobEnabled",
    "provider-job-draft":      "assistJobEnabled",
    "provider-response":       "assistProviderEnabled",
    "inspection-response":     "assistProviderEnabled",
    "progress-update":         "assistProviderEnabled",
    "delay-update":            "assistProviderEnabled",
    "completion-description":  "assistCompletionEnabled",
    "invoice-description":     "assistCompletionEnabled",
    "translate":               "assistTranslationEnabled",
  };
  const key = map[featureType];
  if (!key) return null; // unknown feature — let rate-limit check handle global disable
  const enabled = settings[key] as boolean;
  return enabled ? null : `FEATURE_DISABLED_${featureType.toUpperCase().replace(/-/g, "_")}`;
}

/**
 * Verify that the requesting provider has ownership of the relatedRecordId.
 * Returns true if access is granted, false if denied.
 * Admin/staff always pass.
 */
async function verifyProviderRecordAccess(
  auth: AuthenticatedRequest["auth"],
  relatedRecordId: string,
): Promise<{ ok: boolean; tenantId: string }> {
  // Admin and staff have unrestricted access
  if (auth.role === "admin" || auth.role === "staff") {
    return { ok: true, tenantId: "platform" };
  }

  const providerId = auth.providerId;
  if (!providerId) return { ok: false, tenantId: "platform" };

  // Check if it's a direct assignment the provider is involved with
  const [invite] = await db
    .select({ assignmentId: directAssignmentInvitesTable.assignmentId })
    .from(directAssignmentInvitesTable)
    .where(
      and(
        eq(directAssignmentInvitesTable.assignmentId, relatedRecordId),
        eq(directAssignmentInvitesTable.providerId, providerId),
      ),
    )
    .limit(1);

  if (invite) {
    // Resolve tenant from the assignment's client org
    const [assignment] = await db
      .select({ clientOrgId: directAssignmentsTable.clientOrgId })
      .from(directAssignmentsTable)
      .where(eq(directAssignmentsTable.id, relatedRecordId))
      .limit(1);
    return { ok: true, tenantId: assignment?.clientOrgId ?? "platform" };
  }

  // Also allow if provider is the assigned_provider_id
  const [assignedRow] = await db
    .select({ clientOrgId: directAssignmentsTable.clientOrgId })
    .from(directAssignmentsTable)
    .where(
      and(
        eq(directAssignmentsTable.id, relatedRecordId),
        eq(directAssignmentsTable.assignedProviderId, providerId),
      ),
    )
    .limit(1);

  if (assignedRow) {
    return { ok: true, tenantId: assignedRow.clientOrgId ?? "platform" };
  }

  // Check if it's a marketplace job the provider owns
  const [job] = await db
    .select({ id: jobsTable.id })
    .from(jobsTable)
    .where(
      and(
        eq(jobsTable.id, relatedRecordId),
        eq(jobsTable.providerId, providerId),
      ),
    )
    .limit(1);

  if (job) return { ok: true, tenantId: "platform" };

  return { ok: false, tenantId: "platform" };
}

/**
 * Fetch property names and address phrases for sanitization,
 * scoped to a specific tenant when possible.
 */
async function fetchSanitizationContext(tenantId: string): Promise<{
  propertyNames: string[];
  addressPhrases: string[];
}> {
  try {
    // For platform-wide (admin) context, load all orgs; for a specific tenant, load just that one
    const orgQuery = tenantId === "platform"
      ? db.select({ name: directClientOrganizationsTable.name, billingAddress: directClientOrganizationsTable.billingAddress })
          .from(directClientOrganizationsTable)
          .limit(500)
      : db.select({ name: directClientOrganizationsTable.name, billingAddress: directClientOrganizationsTable.billingAddress })
          .from(directClientOrganizationsTable)
          .where(eq(directClientOrganizationsTable.id, tenantId))
          .limit(10);

    const [orgs, areas] = await Promise.all([
      orgQuery,
      db.select({ name: arubaAreasTable.name, nameEs: arubaAreasTable.nameEs }).from(arubaAreasTable).limit(200),
    ]);

    const propertyNames = orgs.map((o) => o.name).filter(Boolean) as string[];
    const addressPhrases = [
      ...orgs.map((o) => o.billingAddress).filter(Boolean) as string[],
      ...areas.map((a) => a.name),
      ...areas.map((a) => a.nameEs),
    ];

    return { propertyNames, addressPhrases };
  } catch {
    return { propertyNames: [], addressPhrases: [] };
  }
}

interface AiCallResult {
  draft: unknown;
  inputTokens: number;
  outputTokens: number;
  model: string;
}

async function callOpenAi(
  systemPrompt: string,
  userContent: string,
  jsonSchema: Record<string, unknown>,
  modelOverride?: string | null,
): Promise<AiCallResult> {
  const model = modelOverride ?? OPENAI_MODEL;
  const response = await openaiClient.responses.create({
    model,
    store: false,
    input: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userContent },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "hasi_assist_response",
        schema: jsonSchema,
        strict: true,
      },
    },
  });

  const outputText = response.output_text ?? "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(outputText);
  } catch {
    throw new Error("AI_PARSE_ERROR");
  }

  return {
    draft: parsed,
    inputTokens: response.usage?.input_tokens ?? 0,
    outputTokens: response.usage?.output_tokens ?? 0,
    model,
  };
}

interface EndpointContext {
  req: AuthenticatedRequest;
  featureType: string;
  relatedRecordId?: string;
  /** Raw text — used for sanitization in the preview (confirmed: false) step */
  rawText: string;
  /**
   * On confirmed: true, client must send back both:
   *   - sanitizedText: the exact text shown to the user during preview
   *   - previewToken: the HMAC signature issued by the server during preview
   * The server verifies the signature before trusting sanitizedText, then
   * runs a defense-in-depth re-sanitization pass for additional safety.
   */
  reviewedSanitizedText?: string;
  previewToken?: string;
  confirmed: boolean;
  systemPrompt: string;
  jsonSchema: Record<string, unknown>;
  /** Optional extra fields to pass through (non-sensitive, not sanitized) */
  extraFields?: Record<string, unknown>;
  /** A server-verified tenant used for redaction and audit scoping. */
  tenantIdOverride?: string;
}

async function handleAssistEndpoint(ctx: EndpointContext, res: import("express").Response) {
  const {
    req, featureType, relatedRecordId, rawText,
    reviewedSanitizedText, previewToken, confirmed,
    systemPrompt, jsonSchema, extraFields, tenantIdOverride,
  } = ctx;

  // ── Input validation ──────────────────────────────────────────────────────
  if (!rawText || rawText.length > MAX_INPUT_LENGTH) {
    res.status(400).json({
      error: "INPUT_TOO_LONG",
      message: `Input must be between 1 and ${MAX_INPUT_LENGTH} characters`,
    });
    return;
  }

  // ── Load settings ─────────────────────────────────────────────────────────
  const settings = await getAssistSettings();

  // ── Global feature disable check ──────────────────────────────────────────
  if (!settings.assistEnabled) {
    res.status(503).json({ error: "FEATURE_DISABLED", message: "Hasi Assist is not currently enabled." });
    return;
  }

  // ── Per-feature toggle check ──────────────────────────────────────────────
  const featureDisabledCode = getFeatureDisabledCode(featureType, settings);
  if (featureDisabledCode) {
    res.status(503).json({ error: featureDisabledCode, message: "This Hasi Assist feature is not currently enabled." });
    return;
  }

  // ── relatedRecordId ownership check ──────────────────────────────────────
  let tenantId = tenantIdOverride ?? (req.auth.role === "provider" ? (req.auth.providerId ?? "platform") : "platform");

  if (relatedRecordId) {
    const access = await verifyProviderRecordAccess(req.auth, relatedRecordId);
    if (!access.ok) {
      res.status(403).json({ error: "RECORD_ACCESS_DENIED", message: "You do not have access to the specified record." });
      return;
    }
    tenantId = access.tenantId;
  }

  const userId = req.auth.sub;

  // ── Phase 1: sanitize-only preview (confirmed: false) ────────────────────
  if (!confirmed) {
    const { propertyNames, addressPhrases } = await fetchSanitizationContext(tenantId);
    const { sanitizedText, redactedTypes } = sanitizeText(rawText, propertyNames, addressPhrases);
    const token = signPreviewToken({
      userId,
      featureType,
      relatedRecordId: relatedRecordId ?? null,
      exp: Date.now() + PREVIEW_TOKEN_TTL_MS,
      textHash: sha256(sanitizedText),
    });

    res.json({
      sanitizedText,
      redactedTypes,
      previewToken: token,
      requiresConfirmation: true,
    });
    return;
  }

  // ── Phase 2: AI call (confirmed: true) ───────────────────────────────────
  // Client must send the sanitizedText + previewToken from the preview step.
  // We verify the HMAC to confirm the server generated this exact sanitizedText,
  // then run a defense-in-depth re-sanitization pass before sending to AI.
  if (!reviewedSanitizedText || reviewedSanitizedText.trim().length === 0) {
    res.status(400).json({
      error: "SANITIZED_TEXT_REQUIRED",
      message: "When confirmed is true, the sanitizedText and previewToken from the preview step are required.",
    });
    return;
  }

  if (!previewToken) {
    res.status(400).json({
      error: "PREVIEW_TOKEN_REQUIRED",
      message: "When confirmed is true, the previewToken issued during preview must be provided.",
    });
    return;
  }

  if (reviewedSanitizedText.length > MAX_INPUT_LENGTH) {
    res.status(400).json({ error: "INPUT_TOO_LONG", message: "sanitizedText exceeds maximum length." });
    return;
  }

  // Verify the structured HMAC token — bound to user, feature, record, expiry, and text hash
  const tokenCheck = verifyPreviewToken(
    previewToken,
    reviewedSanitizedText,
    userId,
    featureType,
    relatedRecordId ?? null,
  );
  if (!tokenCheck.ok) {
    res.status(400).json({
      error: "PREVIEW_TOKEN_INVALID",
      code: tokenCheck.error,
      message: tokenCheck.error === "EXPIRED"
        ? "The preview session has expired. Please restart the preview step."
        : "The preview token is invalid. Please restart the preview step.",
    });
    return;
  }

  // Defense-in-depth: re-sanitize the (now verified) sanitizedText to catch
  // any edge cases and produce a final clean payload for the AI call
  const { propertyNames, addressPhrases } = await fetchSanitizationContext(tenantId);
  const { sanitizedText, redactedTypes } = sanitizeText(reviewedSanitizedText, propertyNames, addressPhrases);
  const inputHash = sha256(sanitizedText);

  // ── Atomic rate-limit check + audit row insert ───────────────────────────
  // Uses a PostgreSQL advisory lock (keyed on userId) within a transaction to
  // serialise concurrent requests from the same user. The count check and
  // the insert happen inside the same transaction, making limit enforcement
  // race-free: no two concurrent requests can both pass the count check.
  const eventId = generateId();
  const modelName = settings.assistModelOverride ?? OPENAI_MODEL;

  let reserveResult;
  try {
    reserveResult = await atomicReserveSlot(
      {
        id: eventId,
        tenantId,
        userId,
        userRole: req.auth.role,
        featureType,
        relatedRecordId: relatedRecordId ?? null,
        modelName,
        sanitizedInput: sanitizedText,
        sanitizedInputHash: inputHash,
      },
      settings,
    );
  } catch (err) {
    logger.error({ userId, tenantId, featureType, err }, "hasi-assist atomic slot reservation failed");
    res.status(503).json({ error: "AUDIT_UNAVAILABLE", message: "The request could not be logged. Please try again shortly." });
    return;
  }

  if (!reserveResult.allowed) {
    res.status(429).json({ error: "RATE_LIMITED", reason: reserveResult.reason });
    return;
  }

  let draft: unknown;
  let inputTokens = 0;
  let outputTokens = 0;
  let usedModel = modelName;
  let requestStatus = "success";
  let errorCode: string | null = null;

  try {
    const result = await callOpenAi(systemPrompt, sanitizedText, jsonSchema, settings.assistModelOverride);
    draft = result.draft;
    inputTokens = result.inputTokens;
    outputTokens = result.outputTokens;
    usedModel = result.model;

    // ── Output validation ─────────────────────────────────────────────────
    const validation = validateAssistOutput(draft);
    if (!validation.ok) {
      requestStatus = "validation_failed";
      errorCode = `OUTPUT_REJECTED_${(validation.rejectedBy ?? "unknown").toUpperCase()}`;

      await db.update(aiAssistEventsTable)
        .set({
          requestStatus,
          errorCode,
          inputTokens,
          outputTokens,
          estimatedCost: estimateCost(usedModel, inputTokens, outputTokens),
        })
        .where(eq(aiAssistEventsTable.id, eventId))
        .catch(() => {});

      logger.warn({ userId, featureType, errorCode }, "hasi-assist output rejected by validator");
      res.status(422).json({ error: "OUTPUT_VALIDATION_FAILED", code: errorCode });
      return;
    }
  } catch (err) {
    const isRateLimit =
      err instanceof Error && (err.message.includes("429") || err.message.includes("rate_limit"));
    requestStatus = "ai_error";
    errorCode = isRateLimit ? "OPENAI_RATE_LIMITED" : "OPENAI_ERROR";

    await db.update(aiAssistEventsTable)
      .set({ requestStatus, errorCode })
      .where(eq(aiAssistEventsTable.id, eventId))
      .catch(() => {});

    logger.error({ userId, featureType, errorCode }, "hasi-assist OpenAI error");

    res.status(503).json({
      error: "AI_UNAVAILABLE",
      code: errorCode,
      message: "The AI writing service is temporarily unavailable. Your work has not been affected.",
    });
    return;
  }

  // ── Update audit row with success ─────────────────────────────────────────
  const estimatedCost = estimateCost(usedModel, inputTokens, outputTokens);
  await db.update(aiAssistEventsTable)
    .set({ requestStatus, aiDraft: JSON.stringify(draft), inputTokens, outputTokens, estimatedCost })
    .where(eq(aiAssistEventsTable.id, eventId))
    .catch(() => {});

  logger.info(
    { userId, tenantId, featureType, inputTokens, outputTokens, estimatedCost, eventId },
    "hasi-assist success",
  );

  res.json({
    eventId,
    draft,
    sanitizedText,
    redactedTypes,
    ...(extraFields ?? {}),
  });
}

// ─── GET /api/hasi-assist/settings ────────────────────────────────────────────

router.get("/settings", async (_req, res) => {
  const settings = await getAssistSettings();
  res.json({
    assistEnabled: settings.assistEnabled,
    assistJobEnabled: settings.assistJobEnabled,
    assistProviderEnabled: settings.assistProviderEnabled,
    assistCompletionEnabled: settings.assistCompletionEnabled,
    assistTranslationEnabled: settings.assistTranslationEnabled,
  });
});

// ─── POST /api/hasi-assist/job-draft ─────────────────────────────────────────

router.post("/job-draft", requireAuth("admin", "staff"), async (req, res) => {
  const { text, sanitizedText: reviewedSanitizedText, previewToken, relatedRecordId, confirmed = false } = req.body as {
    text: string;
    sanitizedText?: string;
    previewToken?: string;
    relatedRecordId?: string;
    confirmed?: boolean;
  };

  const systemPrompt = `You are Hasi Aruba's professional job-drafting assistant.
Your task is to take rough notes about a maintenance or property-services job and produce a clear, professional job description suitable for sending to a provider.
- Write in clear, professional English
- Keep the description factual and task-focused
- Do NOT invent details not mentioned in the input
- Do NOT include prices, contact information, URLs, or personal data
- Structure: title (short), description (2–4 sentences), and a list of key tasks
- If a property or location name is clearly mentioned (e.g. "Bakval 7B", "Eagle Beach Resort", "Villa Paradera"), extract it as propertyName (plain name only, no address or unit info). Leave propertyName empty string if unclear.
Return only the JSON.`;

  const jsonSchema = {
    type: "object",
    properties: {
      title: { type: "string" },
      description: { type: "string" },
      keyTasks: { type: "array", items: { type: "string" } },
      propertyName: { type: "string" },
    },
    required: ["title", "description", "keyTasks", "propertyName"],
    additionalProperties: false,
  };

  await handleAssistEndpoint(
    { req: req as AuthenticatedRequest, featureType: "job-draft", relatedRecordId, rawText: text, reviewedSanitizedText, previewToken, confirmed, systemPrompt, jsonSchema },
    res,
  );
});

// ─── POST /api/hasi-assist/provider-job-draft ─────────────────────────────────
// A provider-only, two-phase draft assistant for a brand-new Hasi Direct job.
// The selected organization and optional saved-property match are re-authorized
// before both preview and AI phases; they are never taken on trust from the browser.
router.post("/provider-job-draft", requireAuth("provider"), async (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const providerId = authReq.auth.providerId;
  const {
    text,
    sanitizedText: reviewedSanitizedText,
    previewToken,
    confirmed = false,
    organizationId,
    propertyId,
    propertyName,
  } = req.body as {
    text: string;
    sanitizedText?: string;
    previewToken?: string;
    confirmed?: boolean;
    organizationId?: string;
    propertyId?: string;
    propertyName?: string;
  };

  if (!providerId || !organizationId || !propertyId || !propertyName || propertyName.trim().length < 2 || propertyName.trim().length > 160) {
    res.status(400).json({ error: "An organization and an authorized saved property are required" });
    return;
  }

  const [acceptedAccess] = await db.select({ id: directClientOrgProvidersTable.id })
    .from(directClientOrgProvidersTable)
    .where(and(
      eq(directClientOrgProvidersTable.clientOrgId, organizationId),
      eq(directClientOrgProvidersTable.providerId, providerId),
      eq(directClientOrgProvidersTable.enabled, true),
    ))
    .limit(1);
  if (!acceptedAccess) {
    res.status(403).json({ error: "You do not have access to this organization" });
    return;
  }

  if (propertyId) {
    if (!await organizationHasPropertyAccess(organizationId, propertyId)) {
      res.status(403).json({ error: "The selected property is not authorized for this organization" });
      return;
    }
    const [property] = await db.select({ id: luchaPropertiesTable.id })
      .from(luchaPropertiesTable)
      .where(and(
        eq(luchaPropertiesTable.id, propertyId),
        eq(luchaPropertiesTable.isActive, true),
      ))
      .limit(1);
    if (!property) {
      res.status(400).json({ error: "The selected saved property is no longer available" });
      return;
    }
  }

  const categories = await db.select({ name: directCategoriesTable.name })
    .from(directCategoriesTable)
    .where(eq(directCategoriesTable.isActive, true))
    .limit(50);
  const categoryNames = categories.map((category) => category.name).join(", ");
  const systemPrompt = `You are Hasi Aruba's provider job-creation assistant.
  Turn the provider's running notes about a brand-new Direct maintenance job into a clean, editable draft.
- Preserve facts exactly; never invent a room, urgency, timing, access instruction, price, or service category.
- Ask one short, useful follow-up only when a detail needed for a useful draft is missing. Do not ask for details already present.
  - A category suggestion must be one of these Hasi Direct provider categories when clear: ${categoryNames}. Otherwise return an empty categoryName and ask the provider to choose one.
- Date and time must be returned only when they are explicit and unambiguous. Do not turn words like "tomorrow" into a date.
- Prices are provider-controlled. If the notes explicitly state 45, 55, or 65 as a price, return that option. If another clear numeric price is stated, return custom with that numeric value. Otherwise return tbd.
- Keep assistantMessage concise and never include contact details, addresses, URLs, or currency words.
Return only JSON.`;
  const jsonSchema = {
    type: "object",
    properties: {
      assistantMessage: { type: "string" },
      title: { type: "string" },
      description: { type: "string" },
      categoryName: { type: "string" },
      roomOrArea: { type: "string" },
      priority: { type: "string", enum: ["", "low", "normal", "high", "urgent"] },
      appointmentDatetime: { type: "string" },
      locationNote: { type: "string" },
      providerNotes: { type: "string" },
      priceMode: { type: "string", enum: ["45", "55", "65", "custom", "tbd"] },
      customPrice: { type: "number" },
      missingFields: { type: "array", items: { type: "string" } },
      readyForReview: { type: "boolean" },
    },
    required: [
      "assistantMessage", "title", "description", "categoryName", "roomOrArea",
      "priority", "appointmentDatetime", "locationNote", "providerNotes",
      "priceMode", "customPrice", "missingFields", "readyForReview",
    ],
    additionalProperties: false,
  };

  await handleAssistEndpoint(
    {
      req: authReq,
      featureType: "provider-job-draft",
      rawText: text,
      reviewedSanitizedText,
      previewToken,
      confirmed,
      systemPrompt,
      jsonSchema,
      tenantIdOverride: organizationId,
    },
    res,
  );
});

// ─── POST /api/hasi-assist/provider-response ─────────────────────────────────

router.post("/provider-response", async (req, res) => {
  const { text, sanitizedText: reviewedSanitizedText, previewToken, relatedRecordId, confirmed = false } = req.body as {
    text: string;
    sanitizedText?: string;
    previewToken?: string;
    relatedRecordId?: string;
    confirmed?: boolean;
  };

  const systemPrompt = `You are a professional writing assistant helping a service provider in Aruba respond to a job invitation on the Hasi Aruba platform.
Take the provider's rough notes and produce a professional, courteous response.
- Write from the provider's perspective in first person
- Be concise and professional
- Do NOT invent details not in the input
- Do NOT include personal contact info, prices, phone numbers, emails, or URLs
Return only the JSON.`;

  const jsonSchema = {
    type: "object",
    properties: {
      subject: { type: "string" },
      body: { type: "string" },
    },
    required: ["subject", "body"],
    additionalProperties: false,
  };

  await handleAssistEndpoint(
    { req: req as AuthenticatedRequest, featureType: "provider-response", relatedRecordId, rawText: text, reviewedSanitizedText, previewToken, confirmed, systemPrompt, jsonSchema },
    res,
  );
});

// ─── POST /api/hasi-assist/inspection-response ───────────────────────────────

router.post("/inspection-response", async (req, res) => {
  const { text, sanitizedText: reviewedSanitizedText, previewToken, relatedRecordId, confirmed = false } = req.body as {
    text: string;
    sanitizedText?: string;
    previewToken?: string;
    relatedRecordId?: string;
    confirmed?: boolean;
  };

  const systemPrompt = `You are a professional writing assistant helping a service provider write an inspection report for a property-services job on the Hasi Aruba platform.
Take the provider's rough inspection notes and produce a clear, structured report.
- Write professionally and factually
- Describe findings clearly without overstating or inventing details
- Do NOT include personal contact info, prices, phone numbers, emails, or URLs
Return only the JSON.`;

  const jsonSchema = {
    type: "object",
    properties: {
      summary: { type: "string" },
      findings: { type: "array", items: { type: "string" } },
      recommendations: { type: "array", items: { type: "string" } },
    },
    required: ["summary", "findings", "recommendations"],
    additionalProperties: false,
  };

  await handleAssistEndpoint(
    { req: req as AuthenticatedRequest, featureType: "inspection-response", relatedRecordId, rawText: text, reviewedSanitizedText, previewToken, confirmed, systemPrompt, jsonSchema },
    res,
  );
});

// ─── POST /api/hasi-assist/progress-update ───────────────────────────────────

router.post("/progress-update", async (req, res) => {
  const { text, sanitizedText: reviewedSanitizedText, previewToken, relatedRecordId, confirmed = false } = req.body as {
    text: string;
    sanitizedText?: string;
    previewToken?: string;
    relatedRecordId?: string;
    confirmed?: boolean;
  };

  const systemPrompt = `You are a professional writing assistant helping a service provider write a progress update for a job on the Hasi Aruba platform.
Take the provider's rough notes about what has been done so far and produce a concise, professional progress update.
- Write in first person from the provider's perspective
- Be specific about what has been completed and what remains
- Do NOT include personal contact info, prices, phone numbers, emails, or URLs
Return only the JSON.`;

  const jsonSchema = {
    type: "object",
    properties: {
      update: { type: "string" },
      completed: { type: "array", items: { type: "string" } },
      nextSteps: { type: "array", items: { type: "string" } },
    },
    required: ["update", "completed", "nextSteps"],
    additionalProperties: false,
  };

  await handleAssistEndpoint(
    { req: req as AuthenticatedRequest, featureType: "progress-update", relatedRecordId, rawText: text, reviewedSanitizedText, previewToken, confirmed, systemPrompt, jsonSchema },
    res,
  );
});

// ─── POST /api/hasi-assist/delay-update ──────────────────────────────────────

router.post("/delay-update", async (req, res) => {
  const { text, sanitizedText: reviewedSanitizedText, previewToken, relatedRecordId, confirmed = false } = req.body as {
    text: string;
    sanitizedText?: string;
    previewToken?: string;
    relatedRecordId?: string;
    confirmed?: boolean;
  };

  const systemPrompt = `You are a professional writing assistant helping a service provider communicate a delay on a job at the Hasi Aruba platform.
Take the provider's rough explanation and produce a professional, apologetic, and clear delay notification.
- Write in first person from the provider's perspective
- Be honest, brief, and professional
- Acknowledge the delay and provide a reason (if given) without oversharing
- Do NOT include personal contact info, specific prices, phone numbers, emails, or URLs
Return only the JSON.`;

  const jsonSchema = {
    type: "object",
    properties: {
      subject: { type: "string" },
      message: { type: "string" },
    },
    required: ["subject", "message"],
    additionalProperties: false,
  };

  await handleAssistEndpoint(
    { req: req as AuthenticatedRequest, featureType: "delay-update", relatedRecordId, rawText: text, reviewedSanitizedText, previewToken, confirmed, systemPrompt, jsonSchema },
    res,
  );
});

// ─── POST /api/hasi-assist/completion-description ────────────────────────────

router.post("/completion-description", async (req, res) => {
  const { text, sanitizedText: reviewedSanitizedText, previewToken, relatedRecordId, confirmed = false } = req.body as {
    text: string;
    sanitizedText?: string;
    previewToken?: string;
    relatedRecordId?: string;
    confirmed?: boolean;
  };

  const systemPrompt = `You are a professional writing assistant helping a service provider write a completion description for a finished job on the Hasi Aruba platform.
Take the provider's rough notes about what was done and produce a clear, professional completion description.
- Describe what was completed factually and professionally
- Do NOT include personal contact info, prices, phone numbers, emails, or URLs
- The description will be read by a property manager reviewing the completed work
Return only the JSON.`;

  const jsonSchema = {
    type: "object",
    properties: {
      description: { type: "string" },
      workCompleted: { type: "array", items: { type: "string" } },
    },
    required: ["description", "workCompleted"],
    additionalProperties: false,
  };

  await handleAssistEndpoint(
    { req: req as AuthenticatedRequest, featureType: "completion-description", relatedRecordId, rawText: text, reviewedSanitizedText, previewToken, confirmed, systemPrompt, jsonSchema },
    res,
  );
});

// ─── POST /api/hasi-assist/invoice-description ───────────────────────────────

router.post("/invoice-description", async (req, res) => {
  const { text, sanitizedText: reviewedSanitizedText, previewToken, relatedRecordId, confirmed = false } = req.body as {
    text: string;
    sanitizedText?: string;
    previewToken?: string;
    relatedRecordId?: string;
    confirmed?: boolean;
  };

  const systemPrompt = `You are a professional writing assistant helping a service provider write clear invoice line-item descriptions for work completed on Hasi Aruba.
Take the provider's rough notes about what was done and produce professional invoice line-item descriptions.
- Keep descriptions concise and professional (suitable for an invoice)
- Do NOT include personal contact info, specific monetary amounts, phone numbers, emails, or URLs
- Do NOT invent items not mentioned in the input
Return only the JSON.`;

  const jsonSchema = {
    type: "object",
    properties: {
      lineItems: {
        type: "array",
        items: {
          type: "object",
          properties: {
            description: { type: "string" },
          },
          required: ["description"],
          additionalProperties: false,
        },
      },
      notes: { type: "string" },
    },
    required: ["lineItems", "notes"],
    additionalProperties: false,
  };

  await handleAssistEndpoint(
    { req: req as AuthenticatedRequest, featureType: "invoice-description", relatedRecordId, rawText: text, reviewedSanitizedText, previewToken, confirmed, systemPrompt, jsonSchema },
    res,
  );
});

// ─── POST /api/hasi-assist/translate ─────────────────────────────────────────

router.post("/translate", async (req, res) => {
  const { text, sanitizedText: reviewedSanitizedText, previewToken, targetLanguage, relatedRecordId, confirmed = false } = req.body as {
    text: string;
    sanitizedText?: string;
    previewToken?: string;
    targetLanguage?: string;
    relatedRecordId?: string;
    confirmed?: boolean;
  };

  const SUPPORTED_LANGUAGES: Record<string, string> = {
    en: "English",
    nl: "Dutch",
    es: "Spanish",
    pap: "Papiamento",
  };

  const target = targetLanguage ?? "en";
  if (!SUPPORTED_LANGUAGES[target]) {
    res.status(400).json({ error: "UNSUPPORTED_LANGUAGE", supportedLanguages: Object.keys(SUPPORTED_LANGUAGES) });
    return;
  }

  const langName = SUPPORTED_LANGUAGES[target];
  const systemPrompt = `You are a professional translator for Hasi Aruba, a property services platform in Aruba.
Translate the provided text into ${langName} accurately and professionally.
- Maintain the same tone and formality as the original
- Do not add, remove, or change meaning
- Do NOT translate any placeholder tokens like [MAP_LINK], [PHONE_NUMBER], [EMAIL_ADDRESS], [BUDGET], [DATE], [TIME], [REDACTED], [PROPERTY], [ADDRESS] — leave them exactly as-is
Return only the JSON.`;

  const jsonSchema = {
    type: "object",
    properties: {
      translatedText: { type: "string" },
      detectedSourceLanguage: { type: "string" },
    },
    required: ["translatedText", "detectedSourceLanguage"],
    additionalProperties: false,
  };

  await handleAssistEndpoint(
    {
      req: req as AuthenticatedRequest,
      featureType: "translate",
      relatedRecordId,
      rawText: text,
      reviewedSanitizedText,
      previewToken,
      confirmed,
      systemPrompt,
      jsonSchema,
      extraFields: { targetLanguage: target },
    },
    res,
  );
});

// ─── POST /api/hasi-assist/record-approval ───────────────────────────────────

router.post("/record-approval", async (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const { eventId, finalApprovedText } = req.body as {
    eventId: string;
    finalApprovedText: string;
  };

  if (!eventId || !finalApprovedText) {
    res.status(400).json({ error: "eventId and finalApprovedText are required" });
    return;
  }

  if (finalApprovedText.length > 10000) {
    res.status(400).json({ error: "finalApprovedText too long" });
    return;
  }

  // Validate the approved text for PII/sensitive patterns before persisting.
  // The schema contract guarantees raw protected values are never stored.
  const textValidation = validatePlainText(finalApprovedText);
  if (!textValidation.ok) {
    res.status(422).json({
      error: "APPROVED_TEXT_CONTAINS_SENSITIVE_DATA",
      rejectedBy: textValidation.rejectedBy,
      message: "The approved text contains sensitive data that cannot be stored. Please remove any contact details, URLs, or financial information before approving.",
    });
    return;
  }

  // Verify the row belongs to the requesting user and is in a completed state
  const [event] = await db
    .select({ id: aiAssistEventsTable.id, userId: aiAssistEventsTable.userId, requestStatus: aiAssistEventsTable.requestStatus })
    .from(aiAssistEventsTable)
    .where(
      and(
        eq(aiAssistEventsTable.id, eventId),
        eq(aiAssistEventsTable.userId, authReq.auth.sub),
      ),
    )
    .limit(1);

  if (!event) {
    res.status(404).json({ error: "Event not found or not owned by this user" });
    return;
  }

  if (event.requestStatus !== "success") {
    res.status(409).json({ error: "Only successful AI events can be approved" });
    return;
  }

  await db.update(aiAssistEventsTable)
    .set({
      finalApprovedText,
      approvedByUser: authReq.auth.sub,
      approvedAt: new Date(),
    })
    .where(eq(aiAssistEventsTable.id, eventId));

  res.json({ ok: true });
});

export default router;
