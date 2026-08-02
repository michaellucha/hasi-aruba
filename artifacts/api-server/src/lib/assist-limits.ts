/**
 * Rate-limiting and feature-toggle helpers for Hasi Assist.
 *
 * Rate limit enforcement is atomic: `atomicReserveSlot` acquires a
 * PostgreSQL advisory lock keyed on the userId, then counts events and
 * inserts the audit row inside the same transaction. This prevents
 * concurrent requests from bypassing limits by racing between the count
 * check and the insert.
 */

import { db, aiAssistEventsTable, platformSettingsTable } from "@workspace/db";
import { eq, and, gte, count, sql } from "drizzle-orm";

// ─── Feature toggles ──────────────────────────────────────────────────────────

export interface AssistSettings {
  assistEnabled: boolean;
  assistJobEnabled: boolean;
  assistProviderEnabled: boolean;
  assistCompletionEnabled: boolean;
  assistTranslationEnabled: boolean;
  assistDailyLimitPerUser: number;
  assistHourlyLimitPerUser: number;
  assistDailyLimitPerOrg: number;
  assistModelOverride: string | null;
}

export async function getAssistSettings(): Promise<AssistSettings> {
  const [row] = await db
    .select({
      assistEnabled: platformSettingsTable.assistEnabled,
      assistJobEnabled: platformSettingsTable.assistJobEnabled,
      assistProviderEnabled: platformSettingsTable.assistProviderEnabled,
      assistCompletionEnabled: platformSettingsTable.assistCompletionEnabled,
      assistTranslationEnabled: platformSettingsTable.assistTranslationEnabled,
      assistDailyLimitPerUser: platformSettingsTable.assistDailyLimitPerUser,
      assistHourlyLimitPerUser: platformSettingsTable.assistHourlyLimitPerUser,
      assistDailyLimitPerOrg: platformSettingsTable.assistDailyLimitPerOrg,
      assistModelOverride: platformSettingsTable.assistModelOverride,
    })
    .from(platformSettingsTable)
    .where(eq(platformSettingsTable.id, "singleton"))
    .limit(1)
    .catch(() => []);

  return {
    assistEnabled: row?.assistEnabled ?? false,
    assistJobEnabled: row?.assistJobEnabled ?? true,
    assistProviderEnabled: row?.assistProviderEnabled ?? true,
    assistCompletionEnabled: row?.assistCompletionEnabled ?? true,
    assistTranslationEnabled: row?.assistTranslationEnabled ?? true,
    assistDailyLimitPerUser: row?.assistDailyLimitPerUser ?? 20,
    assistHourlyLimitPerUser: row?.assistHourlyLimitPerUser ?? 10,
    assistDailyLimitPerOrg: row?.assistDailyLimitPerOrg ?? 100,
    assistModelOverride: row?.assistModelOverride ?? null,
  };
}

// ─── Atomic rate-limit reservation ───────────────────────────────────────────

export type RateLimitReason = "user_hourly" | "user_daily" | "org_daily" | "disabled";

export interface SlotReservationResult {
  allowed: boolean;
  eventId?: string;
  reason?: RateLimitReason;
}

export interface SlotValues {
  id: string;
  tenantId: string;
  userId: string;
  userRole: string;
  featureType: string;
  relatedRecordId: string | null;
  modelName: string;
  sanitizedInput: string;
  sanitizedInputHash: string;
}

/**
 * Atomically checks rate limits and inserts the audit row in one transaction.
 *
 * Uses `pg_advisory_xact_lock(hashtext(userId))` to serialise concurrent
 * requests from the same user. The lock is automatically released when the
 * transaction commits or rolls back — no explicit unlock needed.
 *
 * Returns `{ allowed: false, reason }` if any limit is exceeded (no row is
 * inserted). Returns `{ allowed: true, eventId }` on success.
 *
 * Throws on unexpected DB errors (caller should treat this as 503).
 */
export async function atomicReserveSlot(
  values: SlotValues,
  settings: AssistSettings,
): Promise<SlotReservationResult> {
  const { userId, tenantId } = values;

  return db.transaction(async (tx) => {
    // Acquire an advisory lock scoped to this user for the lifetime of the
    // transaction. Concurrent requests for the same user will queue here
    // rather than racing through the count checks below.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${userId}))`);

    const now = new Date();
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const dayStart = new Date(now);
    dayStart.setUTCHours(0, 0, 0, 0);

    // Per-user hourly limit
    const [hourlyRow] = await tx
      .select({ cnt: count() })
      .from(aiAssistEventsTable)
      .where(
        and(
          eq(aiAssistEventsTable.userId, userId),
          gte(aiAssistEventsTable.createdAt, oneHourAgo),
        ),
      );
    if ((hourlyRow?.cnt ?? 0) >= settings.assistHourlyLimitPerUser) {
      return { allowed: false, reason: "user_hourly" as RateLimitReason };
    }

    // Per-user daily limit (all roles, including platform/admin)
    const [dailyRow] = await tx
      .select({ cnt: count() })
      .from(aiAssistEventsTable)
      .where(
        and(
          eq(aiAssistEventsTable.userId, userId),
          gte(aiAssistEventsTable.createdAt, dayStart),
        ),
      );
    if ((dailyRow?.cnt ?? 0) >= settings.assistDailyLimitPerUser) {
      return { allowed: false, reason: "user_daily" as RateLimitReason };
    }

    // Per-org daily limit (non-platform tenants only)
    if (tenantId !== "platform") {
      const [orgRow] = await tx
        .select({ cnt: count() })
        .from(aiAssistEventsTable)
        .where(
          and(
            eq(aiAssistEventsTable.tenantId, tenantId),
            gte(aiAssistEventsTable.createdAt, dayStart),
          ),
        );
      if ((orgRow?.cnt ?? 0) >= settings.assistDailyLimitPerOrg) {
        return { allowed: false, reason: "org_daily" as RateLimitReason };
      }
    }

    // All limits clear — insert the audit row inside the same transaction
    await tx.insert(aiAssistEventsTable).values({
      id: values.id,
      tenantId: values.tenantId,
      userId: values.userId,
      userRole: values.userRole,
      featureType: values.featureType,
      relatedRecordId: values.relatedRecordId,
      promptVersion: "v1",
      modelName: values.modelName,
      requestStatus: "pending",
      sanitizedInput: values.sanitizedInput,
      sanitizedInputHash: values.sanitizedInputHash,
    });

    return { allowed: true, eventId: values.id };
  });
}
