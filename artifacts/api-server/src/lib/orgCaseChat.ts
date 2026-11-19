/**
 * Case updates as lines in the visit's chat (Michael, 18 Nov 2026: "I want all updates to appear in the chat").
 * Lucha Portal shows the provider chat of a case; the provider portal shows the same chat. A case event of the
 * kinds below also becomes a short system line there (never sent to WhatsApp: chatMirror skips system lines).
 * Events without a provider chat yet (offers, a new return visit) are shown by Lucha from the events themselves.
 *
 * Lucha does not render these event types a second time: price.confirmation_needed, price.confirmed,
 * verification.confirmed, verification.not_fixed, verification.evidence_requested, provider.reminded.
 */
import { eq } from "drizzle-orm";
import { db, directAssignmentsTable } from "@workspace/db";
import { publishJobEvent } from "./chatService";
import { masked } from "./customerPrivacy";
import { logger } from "./logger";

export const CHAT_LINE_TYPES: ReadonlySet<string> = new Set([
  "price.confirmation_needed", "price.confirmed",
  "verification.confirmed", "verification.not_fixed", "verification.evidence_requested",
  "provider.reminded",
]);

const awg = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? `AWG ${n.toFixed(2)}` : "");
const text = (v: unknown, max = 300) => (typeof v === "string" ? masked(v.trim()).slice(0, max) : "");

/** The line for one event, or null when it has none. `n` is the visit's number (HD-0101). */
export function chatLineFor(type: string, data: Record<string, unknown>, n: string): string | null {
  switch (type) {
    case "price.confirmation_needed":
      return data.reason === "changed"
        ? `The price for ${n} changed to ${awg(data.total)} (work and materials). Waiting for Lucha to confirm it.`
        : `Price for ${n}: ${awg(data.total)} (work and materials). Waiting for Lucha to confirm it.`;
    case "price.confirmed":
      return `Lucha confirmed the price for ${n}: ${awg(data.total)}.`;
    case "verification.confirmed":
      return `Lucha checked ${n}: the work is fixed.`;
    case "verification.not_fixed": {
      const why = text(data.reason);
      return `Lucha checked ${n}: not fixed yet.${why ? ` ${why}` : ""}`;
    }
    case "verification.evidence_requested": {
      const items = Array.isArray(data.items) ? data.items.map((x) => text(x, 200)).filter(Boolean) : [];
      return `Lucha asked for more on ${n}${items.length ? `: ${items.join("; ")}` : ""}.`;
    }
    case "provider.reminded": {
      const t = text(data.text);
      return t ? `Reminder sent: ${t}` : null;
    }
    default:
      return null;
  }
}

/** Posts the line for a recorded case event (fire-and-forget safe; never throws). */
export async function postCaseChatLine(eventId: string, type: string, data: Record<string, unknown>): Promise<void> {
  try {
    if (!CHAT_LINE_TYPES.has(type) || typeof data.visitId !== "string") return;
    const [a] = await db.select({ number: directAssignmentsTable.assignmentNumber }).from(directAssignmentsTable)
      .where(eq(directAssignmentsTable.id, data.visitId)).limit(1);
    if (!a) return;
    const line = chatLineFor(type, data, a.number);
    if (!line) return;
    await publishJobEvent({ directAssignmentId: data.visitId, side: "provider", eventKey: `case_line:${eventId}`, body: line, notificationLevel: "silent" });
  } catch (err) {
    logger.warn({ err: String(err), eventId, type }, "case chat line failed");
  }
}
