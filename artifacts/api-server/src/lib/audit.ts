import { db } from "@workspace/db";
import { auditLogsTable } from "@workspace/db";
import { generateId } from "./tokens";
import { logger } from "./logger";

interface AuditEntry {
  actor: string;
  actorRole?: string;
  action: string;
  entityType: string;
  entityId?: string;
  description: string;
  metadata?: Record<string, unknown>;
}

export async function logAudit(entry: AuditEntry): Promise<void> {
  try {
    await db.insert(auditLogsTable).values({
      id: generateId(),
      actor: entry.actor,
      actorRole: entry.actorRole ?? "system",
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      description: entry.description,
      metadata: entry.metadata ? JSON.stringify(entry.metadata) : undefined,
    });
  } catch (err) {
    logger.error({ err, entry }, "Failed to write audit log");
  }
}
