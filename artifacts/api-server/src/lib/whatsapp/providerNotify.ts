/**
 * Mirror provider notifications to WhatsApp (called from notify()).
 * Only for providers who turned alerts on in WhatsApp. New-job invites get a job card with
 * buttons; other notifications a short message with a link to the portal.
 * Outside WhatsApp's 24-hour window a Meta-approved template is used instead (paid per message),
 * and the provider's replies are routed back to Hasi.
 */
import { db, requestProviderInvitesTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import type { NotifyOptions } from "../notify";
import { logger } from "../logger";
import { whatsappEnabled } from "./config";
import { sendList, sendTemplate, sendText, windowOpen, templateLang } from "./cloudApi";
import { providerLinkSql } from "./providerLink";
import { claimForHasi } from "./service";
import { pool } from "@workspace/db";
import { loadInvite, sendJobCard } from "./bot/provider";
import { sendProviderJobCard } from "./bot/jobs";
import { sendDirectCard } from "./bot/direct";
import { jobsTable } from "@workspace/db";
import { asLang, bodyFor, t, tidy, titleFor, type Lang } from "./bot/messages";
import { publicUrl } from "./bot/util";

/** Template names Michael submits to Meta (wording by Hasi Design). */
export const TEMPLATES = {
  update: "hasi_update",         // {{1}} short title; quick reply: Show me
};

const INVITE_KEY = /^(generalrelease|directbooking|admininvite):([^:]+):([^:]+)$/;
/** `direct:{assignmentId}:…`, `direct:due-date-reminder:{assignmentId}:…`, `direct:nudge:{kind}:{assignmentId}:…` */
const DIRECT_KEY = /^direct:(?:due-date-reminder:|nudge:[a-z_]+:)?([^:]+):/;

type ProviderContact = { waId: string; language: Lang; lastInboundAt: Date | null };

async function optedInContacts(providerId: string): Promise<ProviderContact[]> {
  const r = await pool.query(
    `SELECT wa_id, language, last_inbound_at FROM wa_contacts WHERE provider_id = $1 AND provider_alerts_opt_in IS NOT NULL AND ${providerLinkSql()}`,
    [providerId],
  );
  return r.rows.map((x: { wa_id: string; language: string; last_inbound_at: string | null }) => ({
    waId: x.wa_id, language: asLang(x.language), lastInboundAt: x.last_inbound_at ? new Date(x.last_inbound_at) : null,
  }));
}

export type DigestItem = { assignmentId: string; number: string; kind: "answer" | "start" | "finish" | "overdue" | "fix"; propertyName: string | null; title: string | null };
export const DIGEST_TITLE = "Direct jobs need you";

/**
 * Several Hasi Direct jobs need the provider on the same day: one WhatsApp message listing them
 * (each row opens that job's card with its buttons) instead of one message per job. Outside the
 * 24-hour window the update template; its "Show me" opens the list of open jobs.
 */
export async function sendDirectDigest(providerId: string, items: DigestItem[]): Promise<void> {
  if (!whatsappEnabled() || items.length === 0) return;
  const { jobLabel } = await import("./bot/direct");
  for (const c of await optedInContacts(providerId)) {
    try {
      await claimForHasi(c.waId);
      if (windowOpen(c.lastInboundAt)) {
        const rows = items.slice(0, 10).map((i) => ({
          id: `dj:view:${i.assignmentId}`, title: i.number,
          description: [t(c.language, `dj.k_${i.kind}` as Parameters<typeof t>[1]), jobLabel(i.propertyName, i.title)].filter(Boolean).join(" · ").slice(0, 72),
        }));
        // The list shows at most 10 rows; the count matches what is shown.
        await sendList(c.waId, t(c.language, "dj.digest", { count: rows.length }), t(c.language, "intake.list_button"), [{ rows }], { header: "Hasi Aruba" });
      } else {
        await sendTemplate(c.waId, TEMPLATES.update, templateLang(c.language, TEMPLATES.update), [titleFor(templateLang(c.language, TEMPLATES.update), DIGEST_TITLE)], { quickReplyPayloads: ["prov:invites"] });
      }
    } catch (err) {
      logger.warn({ err: String(err), providerId }, "WhatsApp: Direct reminder digest failed");
    }
  }
}

export async function mirrorProviderNotification(opts: NotifyOptions): Promise<void> {
  if (!whatsappEnabled() || opts.recipientType !== "provider" || !opts.recipientId) return;
  // Chat messages reach WhatsApp with their real text through chatMirror.ts.
  if (opts.eventKey.startsWith("chat_msg:")) return;
  const contacts = await optedInContacts(opts.recipientId);
  if (contacts.length === 0) return;

  const invite = INVITE_KEY.exec(opts.eventKey);
  for (const c of contacts) {
    try {
      await claimForHasi(c.waId);
      const open = windowOpen(c.lastInboundAt);
      if (invite) {
        const [row] = await db.select({ id: requestProviderInvitesTable.id }).from(requestProviderInvitesTable)
          .where(and(eq(requestProviderInvitesTable.requestId, invite[2]), eq(requestProviderInvitesTable.providerId, opts.recipientId))).limit(1);
        const inv = row ? await loadInvite(row.id, opts.recipientId, c.language) : null;
        if (!inv) continue;
        if (open) await sendJobCard(c.waId, c.language, inv);
        // Outside the 24-hour window: the Utility update template (Meta rates a dedicated job-alert
        // template as Marketing, which costs more). "Show me" opens the job card, free from then on.
        else await sendTemplate(c.waId, TEMPLATES.update, templateLang(c.language, TEMPLATES.update), [titleFor(templateLang(c.language, TEMPLATES.update), opts.title)],
          { quickReplyPayloads: [`pv:${inv.inviteId}`] });
        continue;
      }
      // Chosen for a job, or the customer wants another time: job card with "Propose a time" / "Mark job done".
      const chosen = /^response:([^:]+):selected$/.exec(opts.eventKey);
      const change = /^appointment:change-requested:([^:]+):/.exec(opts.eventKey);
      if (chosen || change) {
        const [job] = chosen
          ? await db.select({ id: jobsTable.id }).from(jobsTable).where(eq(jobsTable.responseId, chosen[1])).limit(1)
          : [{ id: change![1] }];
        if (job) {
          if (open) {
            if (change) await sendText(c.waId, tidy(t(c.language, "prov.update", { title: titleFor(c.language, opts.title), body: bodyFor(c.language, opts.body), link: "" })));
            await sendProviderJobCard(c.waId, c.language, job.id, !!chosen);
          } else {
            await sendTemplate(c.waId, TEMPLATES.update, templateLang(c.language, TEMPLATES.update), [titleFor(templateLang(c.language, TEMPLATES.update), opts.title)], { quickReplyPayloads: [`pj:view:${job.id}`] });
          }
          continue;
        }
      }
      // A Hasi Direct assignment: its card with the buttons for the next step. Outside the window
      // the template's "Show me" opens that card (not the list of Public jobs).
      const direct = DIRECT_KEY.exec(opts.eventKey);
      if (direct) {
        const own = await pool.query("SELECT 1 FROM direct_assignment_invites WHERE assignment_id = $1 AND provider_id = $2 AND status IN ('invited', 'accepted') LIMIT 1", [direct[1], opts.recipientId]);
        if (own.rowCount) {
          if (open) {
            await sendText(c.waId, tidy(t(c.language, "prov.update", { title: titleFor(c.language, opts.title), body: "", link: "" })));
            await sendDirectCard(c.waId, c.language, opts.recipientId, direct[1]);
          } else {
            await sendTemplate(c.waId, TEMPLATES.update, templateLang(c.language, TEMPLATES.update), [titleFor(templateLang(c.language, TEMPLATES.update), opts.title)], { quickReplyPayloads: [`dj:view:${direct[1]}`] });
          }
          continue;
        }
      }
      const link = opts.linkPath ? `\n${await publicUrl()}${opts.linkPath}` : "";
      if (open) await sendText(c.waId, tidy(t(c.language, "prov.update", { title: titleFor(c.language, opts.title), body: bodyFor(c.language, opts.body), link })));
      else await sendTemplate(c.waId, TEMPLATES.update, templateLang(c.language, TEMPLATES.update), [titleFor(templateLang(c.language, TEMPLATES.update), opts.title)], { quickReplyPayloads: ["prov:invites"] });
    } catch (err) {
      logger.warn({ err: String(err), eventKey: opts.eventKey }, "WhatsApp: provider mirror failed");
    }
  }
}
