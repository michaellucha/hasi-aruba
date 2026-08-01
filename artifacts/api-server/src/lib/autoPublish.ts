/**
    * Auto-publish helper: when a provider submits a valid quote or inspection,
    * immediately approve it and notify the customer without requiring admin action.
    */
    import {
    db,
    customerRequestsTable,
    providerResponsesTable,
    platformSettingsTable,
    requestStatusHistoryTable,
    } from "@workspace/db";
    import { eq, and } from "drizzle-orm";
    import { generateSecureToken, generateId } from "./tokens";
    import { sendEmail, quotesReadyEmail, newOptionAvailableEmail } from "./email";
    import { logAudit } from "./audit";
    import { logger } from "./logger";

    // Statuses that can be upgraded to options_available when a first valid response arrives
    const UPGRADEABLE_STATUSES = new Set([
    "received",
    "under_review",
    "providers_contacted",
    "responses_received",
    ]);

    /**
    * Called immediately after a provider submits a quote or inspection response.
    * Approves the response, generates/reuses the comparison token, transitions the
    * request to options_available (if not already past that), and emails the customer.
    *
    * Non-fatal: failures are logged but never bubble up to the provider's submit response.
    */
    export async function autoPublishResponse(
    responseId: string,
    requestId: string,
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

      const isFirstPublish = !request.comparisonToken;
      const comparisonToken = request.comparisonToken ?? generateSecureToken();

      // Update comparison token and optionally upgrade status
      if (isFirstPublish || UPGRADEABLE_STATUSES.has(request.status)) {
        await db
          .update(customerRequestsTable)
          .set({
            comparisonToken,
            ...(UPGRADEABLE_STATUSES.has(request.status) ? { status: "options_available" } : {}),
          })
          .where(eq(customerRequestsTable.id, requestId));

        // Record status change in history when we actually upgrade status
        if (UPGRADEABLE_STATUSES.has(request.status)) {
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

      // 4. Email customer
      if (request.email) {
        if (isFirstPublish) {
          const html = quotesReadyEmail(lang, request.fullName, request.requestNumber, comparisonUrl);
          await sendEmail({
            to: request.email,
            subject:
              lang === "es"
                ? `Opciones disponibles — ${request.requestNumber}`
                : `Options available — ${request.requestNumber}`,
            html,
          }).catch(() => {});
        } else {
          const html = newOptionAvailableEmail(lang, request.fullName, request.requestNumber, comparisonUrl);
          await sendEmail({
            to: request.email,
            subject:
              lang === "es"
                ? `Nueva opción disponible — ${request.requestNumber}`
                : `New option available — ${request.requestNumber}`,
            html,
          }).catch(() => {});
        }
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

      logger.info({ responseId, requestId, isFirstPublish }, "autoPublish: response approved and customer notified");
    } catch (err) {
      // Non-fatal: provider still gets their success response
      logger.error({ err, responseId, requestId }, "autoPublish: unexpected failure");
    }
    }
    