/**
 * Auto-publish helper: when a provider submits a valid quote or inspection,
 * immediately approve it and notify the customer without requiring admin action.
 *
 * Idempotent notification contract
 * ─────────────────────────────────
 * firstQuoteNotifiedAt / firstInspectionNotifiedAt are claimed with an atomic
 * conditional UPDATE (WHERE IS NULL). Only the first autoPublish call for a
 * given response type succeeds and sends the "options available" email.
 * Subsequent responses of the same type are silently ignored here — the
 * background grouped-notifications job handles those.
 */
import {
  db,
  customerRequestsTable,
  providerResponsesTable,
  platformSettingsTable,
  requestStatusHistoryTable,
} from "@workspace/db";
import { notifyCustomersByRequest } from "./notify";
import { eq, and, isNull } from "drizzle-orm";
import { generateSecureToken, generateId } from "./tokens";
import { sendEmail, quotesReadyEmail } from "./email";
import { logAudit } from "./audit";
import { logger } from "./logger";

// Statuses that get upgraded to options_available when a first valid response arrives
const UPGRADEABLE_STATUSES = new Set([
  "received",
  "under_review",
  "providers_contacted",
  "responses_received",
]);

// Statuses where a new response can be auto-approved and shown on the comparison page,
// but the request status is NOT changed (the customer is already past options_available).
const APPROVE_ONLY_STATUSES = new Set([
  "inspection_scheduled",  // final quote arrives after an inspection
  "looking_for_more_providers", // customer asked for more options
]);

/**
 * Called immediately after a provider submits a quote or inspection response.
 * Approves the response, generates/reuses the comparison token, transitions the
 * request to options_available (if not already past that), and emails the customer
 * on the first response of each type (idempotent — subsequent responses are handled
 * by the background grouped-notifications job).
 *
 * Non-fatal: failures are logged but never bubble up to the provider's submit response.
 */
export async function autoPublishResponse(
  responseId: string,
  requestId: string,
  responseType: "quote" | "inspection",
): Promise<void> {
  try {
    // 1. Atomically approve the response — skip if already approved/selected
    const approved = await db
      .update(providerResponsesTable)
      .set({ status: "approved" })
      .where(
        and(
          eq(providerResponsesTable.id, responseId),
          eq(providerResponsesTable.status, "submitted"),
        ),
      )
      .returning({ id: providerResponsesTable.id });

    if (approved.length === 0) {
      logger.info({ responseId }, "autoPublish: response already approved or missing — skipping");
      return;
    }

    // 2. Load request
    const [request] = await db
      .select()
      .from(customerRequestsTable)
      .where(eq(customerRequestsTable.id, requestId))
      .limit(1);
    if (!request) return;

    const comparisonToken = request.comparisonToken ?? generateSecureToken();

    const shouldUpgrade = UPGRADEABLE_STATUSES.has(request.status);
    const approveOnly = APPROVE_ONLY_STATUSES.has(request.status);

    // Update comparison token and optionally upgrade status
    if (!request.comparisonToken || shouldUpgrade || approveOnly) {
      await db
        .update(customerRequestsTable)
        .set({
          comparisonToken,
          ...(shouldUpgrade ? { status: "options_available" } : {}),
        })
        .where(eq(customerRequestsTable.id, requestId));

      // Record status change in history when we actually upgrade status
      if (shouldUpgrade) {
        await db.insert(requestStatusHistoryTable).values({
          id: generateId(),
          requestId,
          status: "options_available",
          changedBy: "system",
          notes: "Auto-published: provider submitted a valid response",
        }).catch(() => {});
      }
    }

    // 3. Load settings for public URL
    const [settings] = await db
      .select()
      .from(platformSettingsTable)
      .where(eq(platformSettingsTable.id, "singleton"))
      .limit(1)
      .catch(() => [null]);
    const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
    const comparisonUrl = `${publicUrl}/comparison/${comparisonToken}`;
    const lang = (request.preferredLanguage as "en" | "es") ?? "en";

    // 4. Idempotent "first notification" claim — only the first autoPublish
    //    call per response type claims the slot and sends the email.
    //    Subsequent responses of the same type skip the email; the background
    //    grouped-notifications job handles those.
    //    A request made on WhatsApp has no email: the claim and the WhatsApp/push notification
    //    happen all the same, only the email is skipped (before, such a customer got nothing).
    {
      const notifyField =
        responseType === "quote" ? "firstQuoteNotifiedAt" : "firstInspectionNotifiedAt";
      const notifyColumn =
        responseType === "quote"
          ? customerRequestsTable.firstQuoteNotifiedAt
          : customerRequestsTable.firstInspectionNotifiedAt;

      const claimed = await db
        .update(customerRequestsTable)
        .set({ [notifyField]: new Date() })
        .where(
          and(
            eq(customerRequestsTable.id, requestId),
            isNull(notifyColumn),
          ),
        )
        .returning({ id: customerRequestsTable.id });

      if (claimed.length > 0) {
        // This is the first response of this type — send "options available" email
        if (request.email) {
          const html = quotesReadyEmail(lang, request.fullName, request.requestNumber, comparisonUrl);
          await sendEmail({
            to: request.email,
            subject:
              lang === "es"
                ? `Opciones disponibles — ${request.requestNumber}`
                : `Options available — ${request.requestNumber}`,
            html,
          }).catch(() => {});
        }

        // Notify customer via push (fire-and-forget)
        const pushTitle = responseType === "quote" ? "New quote available" : "Inspection offer available";
        const pushBody  = responseType === "quote"
          ? "A provider has submitted a quote for your request. Compare your options."
          : "A provider has offered an inspection for your request.";
        notifyCustomersByRequest(requestId, {
          eventKey: `customer:${requestId}:first_${responseType}`,
          title: pushTitle,
          body: pushBody,
          type: "quote",
        }).catch(() => {});
      }
      // else: not the first response of this type — background job handles grouped notification
    }

    // Notify customer when more options arrive after they requested more (fire-and-forget)
    if (shouldUpgrade && request.status === "looking_for_more_providers") {
      notifyCustomersByRequest(requestId, {
        eventKey: `customer:${requestId}:more_options:${responseId}`,
        title: "New option available",
        body: "An additional provider option is available for your request.",
        type: "quote",
      }).catch(() => {});
    }

    // 5. Audit log
    await logAudit({
      actor: "system",
      actorRole: "system",
      action: "auto_publish_response",
      entityType: "request",
      entityId: requestId,
      description: `Response ${responseId} auto-approved and published to customer comparison page`,
    }).catch(() => {});

    logger.info({ responseId, requestId, responseType }, "autoPublish: response approved and customer notified (if first of type)");
  } catch (err) {
    // Non-fatal: provider still gets their success response
    logger.error({ err, responseId, requestId }, "autoPublish: unexpected failure");
  }
}
