import { db } from "@workspace/db";
import { emailOutboxTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { generateId } from "./tokens";
import { logger } from "./logger";

interface EmailOptions {
  to: string;
  subject: string;
  html: string;
  /**
   * A stable event identifier for retry-safe delivery. When reused, Resend treats
   * repeated requests as one message and the local outbox keeps one record.
   */
  idempotencyKey?: string;
  /**
   * false: a failed send is not retried from the outbox (lib/emailRetry), e.g. a password reset link or a
   * sign-in code that is stale hours later. Stored as attachment_count -1 ("not retried from the outbox").
   */
  retry?: boolean;
}

/** attachment_count of an outbox row that is never retried from the outbox (see EmailOptions.retry). */
export const OUTBOX_NOT_RETRIED = -1;

export interface EmailAttachment {
  filename: string;
  content: string; // base64-encoded content
}

interface EmailWithAttachmentsOptions extends EmailOptions {
  attachments?: EmailAttachment[];
}

export interface SendEmailResult {
  status: "sent" | "failed" | "queued";
  outboxId: string;
  resendMessageId: string | null;
  senderAddress: string;
  errorMessage: string | null;
}

/**
 * Send an email via Resend if configured, otherwise store in dev outbox.
 *
 * Security rules enforced here:
 *  - RESEND_API_KEY is read server-side only; never logged, included in errors,
 *    or returned to callers.
 *  - Email body HTML is never logged.
 *  - Customer tokens embedded in URLs are never extracted or logged.
 *  - reply_to is sourced from RESEND_REPLY_TO env var only.
 *
 * Idempotency:
 *  - An outbox record ID is generated before the Resend call and passed as the
 *    Idempotency-Key header, so a retried network request cannot produce a
 *    duplicate Resend delivery.
 *
 * Returns a SendEmailResult describing the outcome. Throws only when the DB
 * write also fails (both Resend AND outbox persistence failed).
 */
export async function sendEmail(options: EmailOptions): Promise<SendEmailResult> {
  return sendEmailInternal(options);
}

/**
 * Send an email with optional PDF attachments via Resend.
 * Attachments are base64-encoded content (Resend format).
 * Falls back to dev outbox when Resend is not configured; attachments are noted in outbox subject.
 */
export async function sendEmailWithAttachments(options: EmailWithAttachmentsOptions): Promise<SendEmailResult> {
  return sendEmailInternal(options);
}

async function sendEmailInternal(options: EmailWithAttachmentsOptions): Promise<SendEmailResult> {
  const resendKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL ?? "noreply@hasiaruba.com";
  const replyTo   = process.env.RESEND_REPLY_TO ?? undefined;

  // Generate the outbox ID first — used as the Resend idempotency key. Callers
  // may supply a stable event key when they need retries to remain one delivery.
  const outboxId = options.idempotencyKey ?? generateId();

  // WhatsApp customers have no email address (their updates go to WhatsApp): nothing to send.
  if (!options.to || !options.to.includes("@")) {
    return { status: "failed", outboxId, resendMessageId: null, senderAddress: fromEmail, errorMessage: "No email address (WhatsApp customer)" };
  }

  if (resendKey && resendKey !== "dev") {
    try {
      const payload: Record<string, unknown> = {
        from: fromEmail,
        to:   options.to,
        subject: options.subject,
        html: options.html,
      };
      if (replyTo) payload.reply_to = replyTo;
      if (options.attachments && options.attachments.length > 0) {
        payload.attachments = options.attachments.map(a => ({
          filename: a.filename,
          content: a.content,
        }));
      }

      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": outboxId,
        },
        body: JSON.stringify(payload),
      });

      if (response.ok) {
        const data = await response.json() as { id?: string };
        const resendMessageId = data.id ?? null;
        // Log only safe, non-sensitive fields — no body, no key, no tokens
        logger.info({ subject: options.subject, resendId: resendMessageId, attachmentCount: options.attachments?.length ?? 0 }, "Email sent via Resend");
        await storeInOutbox(outboxId, options, "sent", {
          resendMessageId,
          sentAt: new Date(),
          attemptCount: 1,
          attachmentCount: options.attachments?.length ?? 0,
        });
        return { status: "sent", outboxId, resendMessageId, senderAddress: fromEmail, errorMessage: null };
      }

      // Non-2xx: extract a safe error message (no key, no body HTML)
      const rawBody = await response.text().catch(() => "");
      const safeError = extractSafeResendError(response.status, rawBody);
      logger.error({ status: response.status, subject: options.subject }, "Resend API error");
      await storeInOutbox(outboxId, options, "failed", { errorMessage: safeError, attemptCount: 1, attachmentCount: options.attachments?.length ?? 0 });
      return { status: "failed", outboxId, resendMessageId: null, senderAddress: fromEmail, errorMessage: safeError };

    } catch (err) {
      const safeError = err instanceof Error ? err.message.slice(0, 200) : "Network error contacting Resend";
      logger.error({ subject: options.subject }, "Failed to reach Resend");
      // throws if DB write fails — propagates to caller
      await storeInOutbox(outboxId, options, "failed", { errorMessage: safeError, attemptCount: 1, attachmentCount: options.attachments?.length ?? 0 });
      return { status: "failed", outboxId, resendMessageId: null, senderAddress: fromEmail, errorMessage: safeError };
    }
  }

  // Dev mode: RESEND_API_KEY absent or set to "dev" — queue in outbox only
  await storeInOutbox(outboxId, options, "queued", { attemptCount: 0, attachmentCount: options.attachments?.length ?? 0 });
  logger.info({ subject: options.subject }, "Email stored in dev outbox (Resend not configured)");
  return { status: "queued", outboxId, resendMessageId: null, senderAddress: fromEmail, errorMessage: null };
}

/**
 * Hasi's admin notification address: the ADMIN_EMAIL setting (environment) that admin emails go to.
 * Null when it is not set; the caller then sends no admin copy rather than guess an address.
 */
export function adminNotificationEmail(): string | null {
  const v = process.env.ADMIN_EMAIL?.trim();
  return v && v.includes("@") ? v : null;
}

/** Extract a brief, non-sensitive error description from a Resend error response. */
function extractSafeResendError(httpStatus: number, rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as { message?: string; name?: string };
    const msg = parsed.message ?? parsed.name ?? "";
    // Keep the message but never include anything that looks like a key or token
    const cleaned = msg.slice(0, 200).replace(/re_[A-Za-z0-9]+/g, "[key]");
    return cleaned || `Resend API error HTTP ${httpStatus}`;
  } catch {
    return `Resend API error HTTP ${httpStatus}`;
  }
}

interface OutboxExtras {
  resendMessageId?: string | null;
  sentAt?: Date;
  errorMessage?: string;
  attemptCount?: number;
  attachmentCount?: number;
}

/**
 * Persist email to the outbox.
 * Logs and silently continues on DB failure — a schema drift between dev and prod
 * (e.g. missing columns after a code update before re-publish) must not block the
 * caller. Email delivery via Resend is unaffected; the outbox record is best-effort.
 */
async function storeInOutbox(
  id: string,
  options: EmailOptions,
  status: string,
  extras: OutboxExtras = {},
): Promise<void> {
  try {
    await db.insert(emailOutboxTable).values({
      id,
      to: options.to,
      subject: options.subject,
      htmlBody: options.html,
      status,
      resendMessageId: extras.resendMessageId ?? null,
      sentAt: extras.sentAt ?? null,
      errorMessage: extras.errorMessage ?? null,
      attemptCount: extras.attemptCount ?? 0,
      attachmentCount: options.retry === false ? OUTBOX_NOT_RETRIED : extras.attachmentCount ?? 0,
    }).onConflictDoUpdate({
      // A retry with the same idempotency key after a failed try: the record shows the retry's outcome.
      // A sent (or queued) record is never overwritten.
      target: emailOutboxTable.id,
      set: {
        status,
        resendMessageId: extras.resendMessageId ?? null,
        sentAt: extras.sentAt ?? null,
        errorMessage: extras.errorMessage ?? null,
        attemptCount: sql`${emailOutboxTable.attemptCount} + ${extras.attemptCount ?? 0}`,
        // When this try happened (the retry schedule in lib/emailRetry counts from it).
        updatedAt: new Date(),
      },
      setWhere: eq(emailOutboxTable.status, "failed"),
    });
  } catch (err) {
    // Do not propagate: outbox write failures (e.g. schema drift) must never
    // cause the parent request to fail. Resend delivery is independent.
    logger.error(
      { outboxId: id, subject: options.subject, err },
      "email_outbox insert failed — email was still delivered via Resend if applicable",
    );
  }
}

// Email template helpers
export function buildEmail(lang: "en" | "es", title: string, content: string): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>${title}</title>
<style>
body { font-family: Arial, sans-serif; background: #f5f5f5; margin: 0; padding: 20px; }
.container { max-width: 600px; margin: 0 auto; background: white; border-radius: 8px; overflow: hidden; }
.header { background: #0B2545; padding: 24px 32px; }
.header h1 { color: white; margin: 0; font-size: 24px; }
.header p { color: #00B4C6; margin: 4px 0 0; font-size: 14px; }
.body { padding: 32px; color: #333; line-height: 1.6; }
.footer { background: #f9f9f9; padding: 16px 32px; font-size: 12px; color: #999; border-top: 1px solid #eee; }
.btn { display: inline-block; background: #00B4C6; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; margin: 16px 0; }
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <h1>Hasi Aruba</h1>
    <p>${lang === "es" ? "Solicita. Compara. Elige." : "Request. Compare. Choose."}</p>
  </div>
  <div class="body">${content}</div>
  <div class="footer">
    <p>Hasi Aruba &mdash; ${lang === "es" ? "El mercado de servicios de Aruba" : "The Aruba Service Marketplace"}</p>
    <p>HasiAruba.com | ${process.env.HASI_SUPPORT_EMAIL ?? "support@hasiaruba.com"}</p>
  </div>
</div>
</body>
</html>`;
}

export function providerSettlementPaymentRequestEmail(
  providerName: string,
  statementNumber: string,
  totalDueAwg: number,
  viewUrl: string,
  paymentUrl: string,
): string {
  return buildEmail("en", "Hasi fee statement ready", `
    <h2>Your Hasi fee statement is ready</h2>
    <p>Hi ${providerName},</p>
    <p>Statement <strong>${statementNumber}</strong> has a balance of <strong>AWG ${Number(totalDueAwg).toFixed(2)}</strong>.</p>
    <p><a class="btn" href="${viewUrl}">View statement</a></p>
    <p>Use this payment link: <a href="${paymentUrl}">${paymentUrl}</a></p>
  `);
}

export function providerSettlementPaidEmail(
  providerName: string,
  statementNumber: string,
  viewUrl: string,
): string {
  return buildEmail("en", "Hasi fee payment confirmed", `
    <h2>Payment confirmed</h2>
    <p>Hi ${providerName},</p>
    <p>Thank you. Statement <strong>${statementNumber}</strong> has been marked paid.</p>
    <p><a class="btn" href="${viewUrl}">View paid statement</a></p>
  `);
}

// ─────────────────────────────────────────────────────────────────────────────
// Chat message fallback email
// ─────────────────────────────────────────────────────────────────────────────

export interface ChatMessageFallbackDigestItem {
  jobRef: string;
  viewUrl: string;
}

/**
 * Privacy-safe digest for one or more unread chat conversations.
 * Every item contains only a job reference and secure destination URL.
 */
export function chatMessageFallbackDigestEmail(
  lang: "en" | "es",
  items: ChatMessageFallbackDigestItem[],
): string {
  const safeItems = items.length > 0 ? items : [{ jobRef: "your job", viewUrl: "#" }];
  const links = safeItems
    .map(({ jobRef, viewUrl }) => `
      <li style="margin:0 0 12px;">
        <strong>${jobRef}</strong><br>
        <a href="${viewUrl}">${lang === "es" ? "Ver mensajes" : "View messages"}</a>
      </li>`)
    .join("");
  const en = `
    <h2>Unread Messages Waiting</h2>
    <p>You have unread messages in ${safeItems.length === 1 ? "this conversation" : `${safeItems.length} conversations`}:</p>
    <ul style="padding-left:20px;">${links}</ul>
    <p>Log in to view and reply.</p>
    <p style="font-size:12px;color:#999;">You are receiving one reminder for each conversation's current unread period. Opening a conversation clears its reminder.</p>`;
  const es = `
    <h2>Mensajes Sin Leer</h2>
    <p>Tienes mensajes sin leer en ${safeItems.length === 1 ? "esta conversación" : `${safeItems.length} conversaciones`}:</p>
    <ul style="padding-left:20px;">${links}</ul>
    <p>Inicia sesión para ver y responder.</p>
    <p style="font-size:12px;color:#999;">Recibes un recordatorio por cada período actual de mensajes sin leer. Abrir una conversación elimina su recordatorio.</p>`;
  const title = lang === "es"
    ? safeItems.length === 1 ? `Nuevo mensaje — ${safeItems[0].jobRef}` : `${safeItems.length} conversaciones con mensajes sin leer`
    : safeItems.length === 1 ? `New message — ${safeItems[0].jobRef}` : `${safeItems.length} conversations with unread messages`;
  return buildEmail(lang, title, lang === "es" ? es : en);
}

/**
 * Privacy-safe fallback email for unread chat messages.
 * Contains only: job reference number, a neutral "you have a message" prompt,
 * and a call-to-action link. No message body, address, or contact details.
 */
export function chatMessageFallbackEmail(
  lang: "en" | "es",
  jobRef: string,
  viewUrl: string,
): string {
  return chatMessageFallbackDigestEmail(lang, [{ jobRef, viewUrl }]);
}

export function customerRequestConfirmation(lang: "en" | "es", requestNumber: string, statusUrl: string, whatsapp: string, comparisonUrl?: string): string {
  const findRequestUrl = statusUrl.replace(/\/status\/[^?#/]+$/, '/find-request');
  const onCallExtraEn = comparisonUrl
    ? `<p>Since this is an <strong>on-call (urgent) request</strong>, providers will respond in real time. Check this link to see responses and select a provider as soon as they come in:</p>
       <p><a href="${comparisonUrl}" class="btn">See Provider Responses →</a></p>`
    : "";
  const onCallExtraEs = comparisonUrl
    ? `<p>Como esta es una <strong>solicitud on-call (urgente)</strong>, los proveedores responderán en tiempo real. Usa este enlace para ver las respuestas y seleccionar un proveedor:</p>
       <p><a href="${comparisonUrl}" class="btn">Ver Respuestas de Proveedores →</a></p>`
    : "";
  const en = `
    <h2>Request Received!</h2>
    <p>Your service request <strong>${requestNumber}</strong> has been received. Our team will review it and contact matching providers.</p>
    <p><a href="${statusUrl}" class="btn">View Your Request Status</a></p>
    ${onCallExtraEn}
    <p>You can also reach us via WhatsApp: <a href="https://wa.me/${whatsapp.replace(/\D/g, '')}">${whatsapp}</a></p>
    <p>Request number: <strong>${requestNumber}</strong></p>
    <p>Save this email — your request link is unique to you.</p>
    <p style="font-size:12px;color:#999;margin-top:16px;">Lost your tracking link? Visit <a href="${findRequestUrl}" style="color:#999;">${findRequestUrl}</a></p>`;
  const es = `
    <h2>¡Solicitud Recibida!</h2>
    <p>Tu solicitud de servicio <strong>${requestNumber}</strong> ha sido recibida. Nuestro equipo la revisará y contactará a los proveedores.</p>
    <p><a href="${statusUrl}" class="btn">Ver Estado de tu Solicitud</a></p>
    ${onCallExtraEs}
    <p>También puedes contactarnos por WhatsApp: <a href="https://wa.me/${whatsapp.replace(/\D/g, '')}">${whatsapp}</a></p>
    <p>Número de solicitud: <strong>${requestNumber}</strong></p>
    <p style="font-size:12px;color:#999;margin-top:16px;">¿Perdiste tu enlace? Visita <a href="${findRequestUrl}" style="color:#999;">${findRequestUrl}</a></p>`;

  const content = lang === "es" ? es : en;
  const subject = lang === "es" ? `Solicitud recibida — ${requestNumber}` : `Request received — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

export function providerInviteEmail(lang: "en" | "es", requestNumber: string, category: string, area: string, responseUrl: string): string {
  const en = `
    <h2>New Service Request — ${requestNumber}</h2>
    <p>A customer is looking for a <strong>${category}</strong> professional in <strong>${area}</strong>.</p>
    <p>You have been selected as a potential match. Please review the request and respond with a quote, inspection request, or decline.</p>
    <p><a href="${responseUrl}" class="btn">View Request & Respond</a></p>
    <p>This link is unique to you and will expire. Please respond promptly.</p>`;
  const es = `
    <h2>Nueva Solicitud de Servicio — ${requestNumber}</h2>
    <p>Un cliente busca un profesional de <strong>${category}</strong> en <strong>${area}</strong>.</p>
    <p>Has sido seleccionado como una posible coincidencia. Por favor revisa la solicitud y responde.</p>
    <p><a href="${responseUrl}" class="btn">Ver Solicitud y Responder</a></p>`;

  const content = lang === "es" ? es : en;
  const subject = lang === "es" ? `Nueva solicitud — ${requestNumber}` : `New request — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

/** To the chosen provider. The customer's phone and email are never included: they talk in the Hasi chat. */
export function providerSelectedEmail(lang: "en" | "es", requestNumber: string, customerName: string): string {
  const en = `
    <h2>You've Been Selected! — ${requestNumber}</h2>
    <p>Great news! <strong>${customerName}</strong> has selected you for service request <strong>${requestNumber}</strong>.</p>
    <p>Message the customer in your Hasi chat to agree on the visit: in the provider app, or on WhatsApp through the Hasi number. Phone numbers and emails are not shared; everything about this job goes through Hasi. Good luck!</p>`;
  const es = `
    <h2>Te eligieron — ${requestNumber}</h2>
    <p>Buenas noticias: <strong>${customerName}</strong> te eligió para la solicitud <strong>${requestNumber}</strong>.</p>
    <p>Escríbele al cliente en tu chat de Hasi para acordar la visita: en la app de proveedores o por WhatsApp a través del número de Hasi. No se comparten teléfonos ni correos; todo lo de este trabajo pasa por Hasi. Mucho éxito.</p>`;

  const content = lang === "es" ? es : en;
  const subject = lang === "es" ? `Seleccionado — ${requestNumber}` : `Selected — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

export function completionConfirmationEmail(lang: "en" | "es", requestNumber: string, providerName: string, finalPrice: number, confirmUrl: string): string {
  const en = `
    <h2>Was the Work Completed? — ${requestNumber}</h2>
    <p>${providerName} has marked your job as completed with a final price of <strong>AWG ${finalPrice.toFixed(2)}</strong>.</p>
    <p>Please confirm if the work was completed to your satisfaction:</p>
    <p><a href="${confirmUrl}" class="btn">Confirm or Report Issue</a></p>
    <p>Your confirmation is required to finalize the job and send a review invitation.</p>`;
  const es = `
    <h2>¿Se completó el trabajo? — ${requestNumber}</h2>
    <p>${providerName} ha marcado tu trabajo como completado con un precio final de <strong>AWG ${finalPrice.toFixed(2)}</strong>.</p>
    <p><a href="${confirmUrl}" class="btn">Confirmar o Reportar Problema</a></p>`;

  const content = lang === "es" ? es : en;
  const subject = lang === "es" ? `Confirmación requerida — ${requestNumber}` : `Confirmation required — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

export function quotesReadyEmail(lang: "en" | "es", customerName: string, requestNumber: string, comparisonUrl: string): string {
  const en = `
    <h2>Your Quotes Are Ready — ${requestNumber}</h2>
    <p>Hi ${customerName},</p>
    <p>Great news! We've collected quotes from qualified providers for your service request <strong>${requestNumber}</strong>.</p>
    <p>Compare your options and choose the provider that best fits your needs:</p>
    <p><a href="${comparisonUrl}" class="btn">Compare Quotes &amp; Choose</a></p>
    <p>Your comparison link: <a href="${comparisonUrl}">${comparisonUrl}</a></p>
    <p>This link is unique to your request. Take your time reviewing the options.</p>`;
  const es = `
    <h2>Tus Cotizaciones Están Listas — ${requestNumber}</h2>
    <p>Hola ${customerName},</p>
    <p>¡Buenas noticias! Hemos recopilado cotizaciones de proveedores calificados para tu solicitud <strong>${requestNumber}</strong>.</p>
    <p>Compara tus opciones y selecciona el proveedor que mejor se adapte a tus necesidades:</p>
    <p><a href="${comparisonUrl}" class="btn">Comparar Cotizaciones y Elegir</a></p>
    <p>Tu enlace: <a href="${comparisonUrl}">${comparisonUrl}</a></p>`;
  const content = lang === "es" ? es : en;
  const subject = lang === "es" ? `Tus cotizaciones están listas — ${requestNumber}` : `Your quotes are ready — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

export function customerSelectionConfirmationEmail(lang: "en" | "es", customerName: string, requestNumber: string, providerName: string, isOnCall = false): string {
  const supportLine = isOnCall
    ? (lang === "es"
        ? `<p>Si necesitas ayuda inmediata, llama o escríbenos por WhatsApp al <strong>5643480</strong>.</p>`
        : `<p>If you need immediate assistance, call or WhatsApp us at <strong>5643480</strong>.</p>`)
    : "";
  const en = `
    <h2>Provider Selected — ${requestNumber}</h2>
    <p>Hi ${customerName},</p>
    <p>You've selected <strong>${providerName}</strong> for your service request <strong>${requestNumber}</strong>.</p>
    <p>The provider will contact you on WhatsApp within 24 hours to confirm the appointment.</p>
    ${supportLine}
    <p>Thank you for using Hasi Aruba!</p>`;
  const es = `
    <h2>Proveedor Seleccionado — ${requestNumber}</h2>
    <p>Hola ${customerName},</p>
    <p>Has seleccionado a <strong>${providerName}</strong> para tu solicitud <strong>${requestNumber}</strong>.</p>
    <p>El proveedor te contactará por WhatsApp en las próximas 24 horas para confirmar la cita.</p>
    ${supportLine}
    <p>¡Gracias por usar Hasi Aruba!</p>`;
  const content = lang === "es" ? es : en;
  const subject = lang === "es" ? `Proveedor seleccionado — ${requestNumber}` : `Provider confirmed — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

// ─── Provider application emails ──────────────────────────────────────────

export function providerApplicationConfirmation(lang: "en" | "es", displayName: string): string {
  const en = `
    <h2>Application Received — Thank You!</h2>
    <p>Hi <strong>${displayName}</strong>,</p>
    <p>We've received your provider application for Hasi Aruba. Our team will review your information and get back to you within 2–3 business days.</p>
    <p><strong>What happens next?</strong></p>
    <ul>
      <li>Our team reviews your application</li>
      <li>You'll receive an email when your status changes</li>
      <li>Once approved, you'll start receiving job requests from customers</li>
    </ul>
    <p>You can already log in to update your profile and add work photos while you wait.</p>`;
  const es = `
    <h2>¡Solicitud Recibida — Gracias!</h2>
    <p>Hola <strong>${displayName}</strong>,</p>
    <p>Hemos recibido tu solicitud como proveedor en Hasi Aruba. Nuestro equipo revisará tu información y te responderá en 2–3 días hábiles.</p>
    <p><strong>¿Qué pasa después?</strong></p>
    <ul>
      <li>Nuestro equipo revisa tu solicitud</li>
      <li>Recibirás un correo cuando cambie tu estado</li>
      <li>Una vez aprobado, empezarás a recibir solicitudes de clientes</li>
    </ul>
    <p>Ya puedes iniciar sesión para actualizar tu perfil y agregar fotos mientras esperas.</p>`;
  const content = lang === "es" ? es : en;
  const title = lang === "es" ? "Solicitud de proveedor recibida" : "Provider application received";
  return buildEmail(lang, title, content);
}

export function adminNewApplicationNotification(displayName: string, email: string, adminUrl: string): string {
  const content = `
    <h2>New Provider Application</h2>
    <p>A new provider has applied to join Hasi Aruba and is awaiting review.</p>
    <ul>
      <li><strong>Name:</strong> ${displayName}</li>
      <li><strong>Email:</strong> ${email}</li>
    </ul>
    <p><a href="${adminUrl}" class="btn">Review Application</a></p>`;
  return buildEmail("en", "New provider application — Hasi Aruba", content);
}

export function providerStatusUpdateEmail(lang: "en" | "es", displayName: string, status: string, adminNotes?: string): string {
  const isApproved = status === "active";
  const isRejected = status === "rejected";

  const en_title = isApproved ? "Your application has been approved!" : isRejected ? "Application update — Hasi Aruba" : "Action required on your application";
  const es_title = isApproved ? "¡Tu solicitud ha sido aprobada!" : isRejected ? "Actualización de tu solicitud" : "Acción requerida en tu solicitud";

  const enContent = `
    <h2>${en_title}</h2>
    <p>Hi <strong>${displayName}</strong>,</p>
    ${isApproved ? `<p>🎉 Great news! Your provider application has been <strong>approved</strong>. You can now log in and start receiving job requests from customers.</p>` : ""}
    ${isRejected ? `<p>After reviewing your application, we're unable to approve it at this time.</p>${adminNotes ? `<p><strong>Reason:</strong> ${adminNotes}</p>` : ""}<p>If you have questions, please contact us at support@hasiaruba.com.</p>` : ""}
    ${!isApproved && !isRejected ? `<p>We've reviewed your application and need a bit more information before we can proceed.</p>${adminNotes ? `<p><strong>What we need:</strong> ${adminNotes}</p>` : ""}<p>Please log in to update your application.</p>` : ""}`;
  const esContent = `
    <h2>${es_title}</h2>
    <p>Hola <strong>${displayName}</strong>,</p>
    ${isApproved ? `<p>🎉 ¡Buenas noticias! Tu solicitud como proveedor ha sido <strong>aprobada</strong>. Ya puedes iniciar sesión y empezar a recibir solicitudes de clientes.</p>` : ""}
    ${isRejected ? `<p>Después de revisar tu solicitud, no podemos aprobarla en este momento.</p>${adminNotes ? `<p><strong>Motivo:</strong> ${adminNotes}</p>` : ""}<p>Si tienes preguntas, contáctanos en support@hasiaruba.com.</p>` : ""}
    ${!isApproved && !isRejected ? `<p>Hemos revisado tu solicitud y necesitamos un poco más de información antes de continuar.</p>${adminNotes ? `<p><strong>Qué necesitamos:</strong> ${adminNotes}</p>` : ""}<p>Por favor inicia sesión para actualizar tu solicitud.</p>` : ""}`;

  const content = lang === "es" ? esContent : enContent;
  const title = lang === "es" ? es_title : en_title;
  return buildEmail(lang, title, content);
}

export function generalReleaseOpportunityEmail(lang: "en" | "es", requestNumber: string, category: string, area: string, responseUrl: string): string {
  const en = `
    <h2>New Matching Opportunity — ${requestNumber}</h2>
    <p>A customer is looking for a <strong>${category}</strong> professional in <strong>${area}</strong>.</p>
    <p>You have been matched as a potential provider. Please review the request and respond with a quote, inspection request, or decline.</p>
    <p><a href="${responseUrl}" class="btn">View Request &amp; Respond</a></p>
    <p>This link is unique to you. Please respond promptly.</p>`;
  const es = `
    <h2>Nueva Oportunidad — ${requestNumber}</h2>
    <p>Un cliente busca un profesional de <strong>${category}</strong> en <strong>${area}</strong>.</p>
    <p>Has sido identificado como un posible proveedor. Por favor revisa la solicitud y responde.</p>
    <p><a href="${responseUrl}" class="btn">Ver Solicitud y Responder</a></p>`;
  const content = lang === "es" ? es : en;
  const subject = lang === "es" ? `Nueva oportunidad — ${requestNumber}` : `New opportunity — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

export function reviewInvitationEmail(lang: "en" | "es", requestNumber: string, providerName: string, reviewUrl: string): string {
  const en = `
    <h2>Leave a Verified Review</h2>
    <p>Thank you for using Hasi Aruba! We hope <strong>${providerName}</strong> did an excellent job on your request <strong>${requestNumber}</strong>.</p>
    <p>Your verified review helps other customers and rewards great providers:</p>
    <p><a href="${reviewUrl}" class="btn">Leave a Review</a></p>`;
  const es = `
    <h2>Deja una Reseña Verificada</h2>
    <p>¡Gracias por usar Hasi Aruba! Esperamos que <strong>${providerName}</strong> haya hecho un excelente trabajo.</p>
    <p><a href="${reviewUrl}" class="btn">Dejar una Reseña</a></p>`;

  const content = lang === "es" ? es : en;
  const subject = lang === "es" ? `Deja tu reseña — ${requestNumber}` : `Leave your review — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

export function newOptionAvailableEmail(lang: "en" | "es", customerName: string, requestNumber: string, comparisonUrl: string): string {
  const en = `
    <h2>New Option Available — ${requestNumber}</h2>
    <p>Hi ${customerName},</p>
    <p>A new provider option has been added for your service request <strong>${requestNumber}</strong>.</p>
    <p>Visit your options page to compare all available quotes and inspection offers:</p>
    <p><a href="${comparisonUrl}" class="btn">View Your Options</a></p>
    <p>Your link: <a href="${comparisonUrl}">${comparisonUrl}</a></p>`;
  const es = `
    <h2>Nueva Opción Disponible — ${requestNumber}</h2>
    <p>Hola ${customerName},</p>
    <p>Se ha agregado una nueva opción de proveedor para tu solicitud <strong>${requestNumber}</strong>.</p>
    <p>Visita tu página de opciones para comparar todas las cotizaciones y ofertas de inspección disponibles:</p>
    <p><a href="${comparisonUrl}" class="btn">Ver Tus Opciones</a></p>`;
  const content = lang === "es" ? es : en;
  const subject = lang === "es" ? `Nueva opción disponible — ${requestNumber}` : `New option available — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

/**
 * Sent to a customer when the FIRST actionable on-call provider responds.
 * Urgent tone — the whole point of on-call is speed.
 */
export function onCallProviderFirstResponseEmail(
  lang: "en" | "es",
  customerName: string,
  requestNumber: string,
  comparisonUrl: string,
): string {
  const en = `
    <h2>⚡ A Provider Is Available Now — ${requestNumber}</h2>
    <p>Hi ${customerName},</p>
    <p>Good news — a provider has responded to your urgent on-call request <strong>${requestNumber}</strong> and is ready to help.</p>
    <p>Open your comparison page to see their availability and choose:</p>
    <p><a href="${comparisonUrl}" class="btn">See Provider &amp; Choose</a></p>
    <p>Your link: <a href="${comparisonUrl}">${comparisonUrl}</a></p>
    <p>If you need immediate help from our team, call or WhatsApp us at <strong>5643480</strong>.</p>`;
  const es = `
    <h2>⚡ Un Proveedor Está Disponible Ahora — ${requestNumber}</h2>
    <p>Hola ${customerName},</p>
    <p>Buenas noticias — un proveedor respondió a tu solicitud urgente <strong>${requestNumber}</strong> y está listo para ayudarte.</p>
    <p>Abre tu página de comparación para ver su disponibilidad y elegir:</p>
    <p><a href="${comparisonUrl}" class="btn">Ver Proveedor y Elegir</a></p>
    <p>Tu enlace: <a href="${comparisonUrl}">${comparisonUrl}</a></p>
    <p>Si necesitas ayuda inmediata de nuestro equipo, llama o escríbenos por WhatsApp al <strong>5643480</strong>.</p>`;
  const content = lang === "es" ? es : en;
  const subject = lang === "es"
    ? `⚡ Proveedor disponible — ${requestNumber}`
    : `⚡ Provider available — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

/**
 * Sent to a customer when a SUBSEQUENT on-call provider responds (after the first).
 */
export function onCallProviderAdditionalResponseEmail(
  lang: "en" | "es",
  customerName: string,
  requestNumber: string,
  comparisonUrl: string,
): string {
  const en = `
    <h2>Another Provider Responded — ${requestNumber}</h2>
    <p>Hi ${customerName},</p>
    <p>Another provider has responded to your on-call request <strong>${requestNumber}</strong>. You now have more options to compare.</p>
    <p><a href="${comparisonUrl}" class="btn">Compare &amp; Choose</a></p>
    <p>Your link: <a href="${comparisonUrl}">${comparisonUrl}</a></p>
    <p>For immediate support, call or WhatsApp us at <strong>5643480</strong>.</p>`;
  const es = `
    <h2>Otro Proveedor Respondió — ${requestNumber}</h2>
    <p>Hola ${customerName},</p>
    <p>Otro proveedor respondió a tu solicitud on-call <strong>${requestNumber}</strong>. Ahora tienes más opciones para comparar.</p>
    <p><a href="${comparisonUrl}" class="btn">Comparar y Elegir</a></p>
    <p>Tu enlace: <a href="${comparisonUrl}">${comparisonUrl}</a></p>
    <p>Para soporte inmediato, llama o escríbenos por WhatsApp al <strong>5643480</strong>.</p>`;
  const content = lang === "es" ? es : en;
  const subject = lang === "es"
    ? `Nueva respuesta on-call — ${requestNumber}`
    : `New on-call response — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

/**
 * Sent to admin whenever a provider responds to an on-call request.
 */
export function adminOnCallResponseEmail(
  requestNumber: string,
  providerName: string,
  responseType: string,
  adminRequestUrl: string,
): string {
  const responseLabel: Record<string, string> = {
    available_now:       "Available now",
    estimated_arrival:   "Estimated arrival",
    call_out_fee:        "Call-out fee",
    hourly_rate:         "Hourly rate",
    fixed_quote:         "Fixed quote",
    inspection_required: "Inspection required",
    clarification:       "Needs clarification",
    declined:            "Declined",
  };
  const label = responseLabel[responseType] ?? responseType;
  const content = `
    <h2>On-Call Response Received — ${requestNumber}</h2>
    <p>A provider has responded to an on-call request.</p>
    <ul>
      <li><strong>Request:</strong> ${requestNumber}</li>
      <li><strong>Provider:</strong> ${providerName}</li>
      <li><strong>Response type:</strong> ${label}</li>
    </ul>
    <p><a href="${adminRequestUrl}" class="btn">View in Admin Panel</a></p>`;
  return buildEmail("en", `On-call response — ${requestNumber}`, content);
}

export function completionReminderEmail(lang: "en" | "es", requestNumber: string, providerName: string, confirmUrl: string): string {
  const en = `
    <h2>Reminder: Was the Work Completed? — ${requestNumber}</h2>
    <p>We're following up on your job with <strong>${providerName}</strong>.</p>
    <p>Please take a moment to let us know whether the work was completed:</p>
    <p><a href="${confirmUrl}" class="btn">Confirm or Report Issue</a></p>
    <p>Your response helps us close out the job and ensure you receive great service.</p>`;
  const es = `
    <h2>Recordatorio: ¿Se completó el trabajo? — ${requestNumber}</h2>
    <p>Hacemos seguimiento a tu trabajo con <strong>${providerName}</strong>.</p>
    <p>Por favor tómate un momento para indicarnos si el trabajo fue completado:</p>
    <p><a href="${confirmUrl}" class="btn">Confirmar o Reportar Problema</a></p>`;
  const content = lang === "es" ? es : en;
  const subject = lang === "es" ? `Recordatorio — ${requestNumber}` : `Reminder — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

export function antiBypassQuestionEmail(lang: "en" | "es", requestNumber: string, antiBypassUrl: string): string {
  const en = `
    <h2>A Quick Question About Your Experience — ${requestNumber}</h2>
    <p>We noticed that your recent job (${requestNumber}) was not completed through Hasi Aruba.</p>
    <p>We have one confidential question to help us improve the platform:</p>
    <p><a href="${antiBypassUrl}" class="btn">Answer One Question</a></p>
    <p>This takes less than 10 seconds and helps us serve you better.</p>`;
  const es = `
    <h2>Una pregunta sobre su experiencia — ${requestNumber}</h2>
    <p>Notamos que tu trabajo reciente (${requestNumber}) no fue completado a través de Hasi Aruba.</p>
    <p>Tenemos una pregunta confidencial para ayudarnos a mejorar la plataforma:</p>
    <p><a href="${antiBypassUrl}" class="btn">Responder una Pregunta</a></p>
    <p>Toma menos de 10 segundos y nos ayuda a servirte mejor.</p>`;
  const content = lang === "es" ? es : en;
  const subject = lang === "es" ? `Pregunta sobre su experiencia — ${requestNumber}` : `A question about your experience — ${requestNumber}`;
  return buildEmail(lang, subject, content);
}

export function inspectionCompletedEmail(
  lang: "en" | "es",
  recipientName: string,
  requestNumber: string,
  otherPartyName: string,
  isCustomer: boolean,
): string {
  const enCustomer = `
    <h2>Inspection Completed — ${requestNumber}</h2>
    <p>Hi ${recipientName},</p>
    <p>The provider <strong>${otherPartyName}</strong> has marked the inspection as completed for request <strong>${requestNumber}</strong>.</p>
    <p>They will now prepare a final quote for your approval. You should see it on your comparison page shortly.</p>
    <p>Once you've reviewed the final quote, you can accept it to proceed with the work — or you may decline and explore other options.</p>`;
  const enProvider = `
    <h2>Inspection Marked Complete — ${requestNumber}</h2>
    <p>Hi ${recipientName},</p>
    <p>You have marked the inspection for request <strong>${requestNumber}</strong> as completed.</p>
    <p>The customer <strong>${otherPartyName}</strong> is waiting for your final quote. Please submit it as soon as possible using your invite link so the customer can approve it.</p>`;
  const esCustomer = `
    <h2>Inspección Completada — ${requestNumber}</h2>
    <p>Hola ${recipientName},</p>
    <p>El proveedor <strong>${otherPartyName}</strong> ha marcado la inspección como completada para la solicitud <strong>${requestNumber}</strong>.</p>
    <p>Pronto preparará una cotización final para tu aprobación.</p>
    <p>Una vez que hayas revisado la cotización, puedes aceptarla para continuar o rechazarla y explorar otras opciones.</p>`;
  const esProvider = `
    <h2>Inspección Marcada como Completada — ${requestNumber}</h2>
    <p>Hola ${recipientName},</p>
    <p>Has marcado la inspección para la solicitud <strong>${requestNumber}</strong> como completada.</p>
    <p>El cliente <strong>${otherPartyName}</strong> espera tu cotización final. Por favor envíala a la brevedad usando tu enlace de invitación.</p>`;
  const content = lang === "es"
    ? (isCustomer ? esCustomer : esProvider)
    : (isCustomer ? enCustomer : enProvider);
  const subject = lang === "es"
    ? (isCustomer ? `Inspección completada — ${requestNumber}` : `Inspección marcada como completada — ${requestNumber}`)
    : (isCustomer ? `Inspection completed — ${requestNumber}` : `Inspection marked complete — ${requestNumber}`);
  return buildEmail(lang, subject, content);
}

export function providerDeclinedByCustomerEmail(
  lang: "en" | "es",
  providerName: string,
  requestNumber: string,
): string {
  const en = `
    <h2>Provider Declined — ${requestNumber}</h2>
    <p>Hi ${providerName},</p>
    <p>The customer has decided not to proceed with you for request <strong>${requestNumber}</strong>.</p>
    <p>Thank you for your time and effort. We hope to connect you with new opportunities soon.</p>`;
  const es = `
    <h2>Proveedor Rechazado — ${requestNumber}</h2>
    <p>Hola ${providerName},</p>
    <p>El cliente ha decidido no continuar contigo para la solicitud <strong>${requestNumber}</strong>.</p>
    <p>Gracias por tu tiempo y esfuerzo. Esperamos conectarte con nuevas oportunidades pronto.</p>`;
  const subject = lang === "es"
    ? `Solicitud no aceptada — ${requestNumber}`
    : `Request not accepted — ${requestNumber}`;
  return buildEmail(lang, subject, lang === "es" ? es : en);
}

// ─── Customer request status update email ────────────────────────────────────

/**
 * Generic bilingual status-update email for customers.
 * Only call this for statuses not covered by a dedicated template
 * (options_available → quotesReadyEmail, provider_selected → customerSelectionConfirmationEmail, etc.)
 */
export function customerRequestStatusEmail(
  lang: "en" | "es",
  customerName: string,
  requestNumber: string,
  status: string,
  trackingUrl: string,
  actionUrl?: string,
  actionLabel?: string,
): string {
  type LangMap = { title: string; body: string };
  const copy: Record<string, { en: LangMap; es: LangMap }> = {
    under_review: {
      en: {
        title: `Your Request Is Under Review — ${requestNumber}`,
        body: `<p>Hi ${customerName},</p><p>Our team is reviewing your service request <strong>${requestNumber}</strong>. We'll reach out to qualified providers shortly.</p>`,
      },
      es: {
        title: `Tu Solicitud Está en Revisión — ${requestNumber}`,
        body: `<p>Hola ${customerName},</p><p>Nuestro equipo está revisando tu solicitud <strong>${requestNumber}</strong>. Pronto contactaremos a los proveedores calificados.</p>`,
      },
    },
    providers_contacted: {
      en: {
        title: `Providers Contacted — ${requestNumber}`,
        body: `<p>Hi ${customerName},</p><p>We've reached out to qualified providers for your request <strong>${requestNumber}</strong>. Expect quotes or responses within 24–48 hours.</p>`,
      },
      es: {
        title: `Proveedores Contactados — ${requestNumber}`,
        body: `<p>Hola ${customerName},</p><p>Hemos contactado a los proveedores calificados para tu solicitud <strong>${requestNumber}</strong>. Recibirás cotizaciones en 24–48 horas.</p>`,
      },
    },
    work_in_progress: {
      en: {
        title: `Work Has Started — ${requestNumber}`,
        body: `<p>Hi ${customerName},</p><p>Work has started on your service request <strong>${requestNumber}</strong>. The provider is now on the job.</p>`,
      },
      es: {
        title: `Trabajo Iniciado — ${requestNumber}`,
        body: `<p>Hola ${customerName},</p><p>El trabajo en tu solicitud <strong>${requestNumber}</strong> ha comenzado. El proveedor ya está en marcha.</p>`,
      },
    },
    issue_reported: {
      en: {
        title: `Issue Reported — ${requestNumber}`,
        body: `<p>Hi ${customerName},</p><p>An issue has been reported on job <strong>${requestNumber}</strong>. Our team will review this and follow up with you shortly.</p>`,
      },
      es: {
        title: `Problema Reportado — ${requestNumber}`,
        body: `<p>Hola ${customerName},</p><p>Se ha reportado un problema en el trabajo <strong>${requestNumber}</strong>. Nuestro equipo lo revisará y te dará seguimiento pronto.</p>`,
      },
    },
    cancelled: {
      en: {
        title: `Request Cancelled — ${requestNumber}`,
        body: `<p>Hi ${customerName},</p><p>Your service request <strong>${requestNumber}</strong> has been cancelled. If you have questions, please contact us.</p>`,
      },
      es: {
        title: `Solicitud Cancelada — ${requestNumber}`,
        body: `<p>Hola ${customerName},</p><p>Tu solicitud de servicio <strong>${requestNumber}</strong> ha sido cancelada. Si tienes preguntas, por favor contáctanos.</p>`,
      },
    },
    looking_for_more_providers: {
      en: {
        title: `We're Looking for More Providers — ${requestNumber}`,
        body: `<p>Hi ${customerName},</p><p>We're looking for additional providers for your request <strong>${requestNumber}</strong>. We'll notify you as soon as new options are available.</p>`,
      },
      es: {
        title: `Buscando Más Proveedores — ${requestNumber}`,
        body: `<p>Hola ${customerName},</p><p>Estamos buscando proveedores adicionales para tu solicitud <strong>${requestNumber}</strong>. Te avisaremos en cuanto haya nuevas opciones.</p>`,
      },
    },
  };

  const entry = copy[status];
  if (!entry) return ""; // Unknown status — do not send

  const { title, body } = lang === "es" ? entry.es : entry.en;
  const actionBlock = actionUrl && actionLabel
    ? `<p><a href="${actionUrl}" class="btn">${actionLabel}</a></p>`
    : "";
  const trackingBlock = `<p style="font-size:13px;color:#999;">Track your request: <a href="${trackingUrl}" style="color:#00B4C6;">${trackingUrl}</a></p>`;

  const content = `${body}${actionBlock}${trackingBlock}`;
  return buildEmail(lang, title, content);
}

// ─── Password reset email ──────────────────────────────────────────────────────

export function passwordResetEmail(lang: "en" | "es", resetUrl: string): string {
  const en = `
    <h2>Reset Your Password</h2>
    <p>We received a request to reset the password for your Hasi Aruba provider account.</p>
    <p>Click the button below to choose a new password. This link expires in <strong>1 hour</strong>.</p>
    <p><a href="${resetUrl}" class="btn">Reset My Password</a></p>
    <p style="font-size:12px;color:#999;">If you did not request a password reset, you can safely ignore this email. Your password will not change.</p>
    <p style="font-size:12px;color:#999;">For security, never share this link with anyone.</p>`;
  const es = `
    <h2>Restablecer tu Contraseña</h2>
    <p>Recibimos una solicitud para restablecer la contraseña de tu cuenta de proveedor en Hasi Aruba.</p>
    <p>Haz clic en el botón para elegir una nueva contraseña. Este enlace expira en <strong>1 hora</strong>.</p>
    <p><a href="${resetUrl}" class="btn">Restablecer mi Contraseña</a></p>
    <p style="font-size:12px;color:#999;">Si no solicitaste restablecer tu contraseña, puedes ignorar este correo. Tu contraseña no cambiará.</p>
    <p style="font-size:12px;color:#999;">Por seguridad, nunca compartas este enlace con nadie.</p>`;
  const subject = lang === "es" ? "Restablecer contraseña — Hasi Aruba" : "Reset your password — Hasi Aruba";
  return buildEmail(lang, subject, lang === "es" ? es : en);
}

export function inspectionScheduledEmail(
  lang: "en" | "es",
  recipientName: string,
  requestNumber: string,
  otherPartyName: string,
  isCustomer: boolean,
): string {
  const enCustomer = `
    <h2>Inspection Scheduled — ${requestNumber}</h2>
    <p>Hi ${recipientName},</p>
    <p>You've scheduled an inspection with <strong>${otherPartyName}</strong> for request <strong>${requestNumber}</strong>.</p>
    <p>The provider will contact you to confirm the time and date.</p>`;
  const enProvider = `
    <h2>Inspection Accepted — ${requestNumber}</h2>
    <p>Hi ${recipientName},</p>
    <p>A customer (<strong>${otherPartyName}</strong>) has accepted your inspection offer for request <strong>${requestNumber}</strong>.</p>
    <p>Message them in your Hasi chat to confirm the appointment details.</p>`;
  const esCustomer = `
    <h2>Inspección Programada — ${requestNumber}</h2>
    <p>Hola ${recipientName},</p>
    <p>Has programado una inspección con <strong>${otherPartyName}</strong> para la solicitud <strong>${requestNumber}</strong>.</p>
    <p>El proveedor te contactará para confirmar la fecha y hora.</p>`;
  const esProvider = `
    <h2>Inspección Aceptada — ${requestNumber}</h2>
    <p>Hola ${recipientName},</p>
    <p>El cliente <strong>${otherPartyName}</strong> ha aceptado tu oferta de inspección para la solicitud <strong>${requestNumber}</strong>.</p>
    <p>Escríbele en tu chat de Hasi para confirmar los detalles de la cita.</p>`;
  const content = lang === "es"
    ? (isCustomer ? esCustomer : esProvider)
    : (isCustomer ? enCustomer : enProvider);
  const subject = lang === "es"
    ? (isCustomer ? `Inspección programada — ${requestNumber}` : `Inspección aceptada — ${requestNumber}`)
    : (isCustomer ? `Inspection scheduled — ${requestNumber}` : `Inspection accepted — ${requestNumber}`);
  return buildEmail(lang, subject, content);
}

// ─── Hasi Direct email templates ──────────────────────────────────────────────

export function directAssignmentInviteEmail(
  lang: "en" | "es",
  assignmentNumber: string,
  propertyName: string,
  title: string,
  orgName: string,
  inviteUrl: string,
): string {
  const en = `
    <h2>New Hasi Direct Assignment — ${assignmentNumber}</h2>
    <p>You have been invited to a Hasi Direct assignment from <strong>${orgName}</strong>.</p>
    <ul>
      <li><strong>Assignment:</strong> ${assignmentNumber}</li>
      <li><strong>Property:</strong> ${propertyName}</li>
      <li><strong>Work:</strong> ${title}</li>
    </ul>
    <p><a href="${inviteUrl}" class="btn">View Assignment &amp; Respond</a></p>
    <p>This invitation is exclusive to you. Please review and respond promptly.</p>`;
  const es = `
    <h2>Nueva Asignación Hasi Direct — ${assignmentNumber}</h2>
    <p>Has sido invitado a una asignación de Hasi Direct de parte de <strong>${orgName}</strong>.</p>
    <ul>
      <li><strong>Asignación:</strong> ${assignmentNumber}</li>
      <li><strong>Propiedad:</strong> ${propertyName}</li>
      <li><strong>Trabajo:</strong> ${title}</li>
    </ul>
    <p><a href="${inviteUrl}" class="btn">Ver Asignación y Responder</a></p>`;
  const subject = lang === "es"
    ? `Nueva asignación Hasi Direct — ${assignmentNumber}`
    : `New Hasi Direct assignment — ${assignmentNumber}`;
  return buildEmail(lang, subject, lang === "es" ? es : en);
}

export function directAssignmentDueDateReminderEmail(
  lang: "en" | "es",
  assignmentNumber: string,
  propertyName: string,
  dueDate: string,
  assignmentUrl: string,
): string {
  const en = `
    <h2>Due Date Reminder — ${assignmentNumber}</h2>
    <p>This Hasi Direct assignment is due soon and still needs to be completed.</p>
    <ul>
      <li><strong>Assignment:</strong> ${assignmentNumber}</li>
      <li><strong>Property:</strong> ${propertyName}</li>
      <li><strong>Due date:</strong> ${dueDate}</li>
    </ul>
    <p>Please complete the work and submit it for review before the due date.</p>
    <p><a href="${assignmentUrl}" class="btn">View Assignment</a></p>`;
  const es = `
    <h2>Recordatorio de Fecha Límite — ${assignmentNumber}</h2>
    <p>Esta asignación de Hasi Direct vence pronto y aún debe completarse.</p>
    <ul>
      <li><strong>Asignación:</strong> ${assignmentNumber}</li>
      <li><strong>Propiedad:</strong> ${propertyName}</li>
      <li><strong>Fecha límite:</strong> ${dueDate}</li>
    </ul>
    <p>Por favor completa el trabajo y envíalo para revisión antes de la fecha límite.</p>
    <p><a href="${assignmentUrl}" class="btn">Ver Asignación</a></p>`;
  const subject = lang === "es"
    ? `Recordatorio: fecha límite próxima — ${assignmentNumber}`
    : `Reminder: due date approaching — ${assignmentNumber}`;
  return buildEmail(lang, subject, lang === "es" ? es : en);
}

export function directAssignmentCancelledEmail(
  lang: "en" | "es",
  assignmentNumber: string,
  propertyName: string,
): string {
  const en = `
    <h2>Assignment Cancelled — ${assignmentNumber}</h2>
    <p>The Hasi Direct assignment <strong>${assignmentNumber}</strong> for <strong>${propertyName}</strong> has been cancelled.</p>
    <p>No further action is required from you.</p>`;
  const es = `
    <h2>Asignación Cancelada — ${assignmentNumber}</h2>
    <p>La asignación de Hasi Direct <strong>${assignmentNumber}</strong> para <strong>${propertyName}</strong> ha sido cancelada.</p>
    <p>No se requiere ninguna acción adicional de tu parte.</p>`;
  const subject = lang === "es"
    ? `Asignación cancelada — ${assignmentNumber}`
    : `Assignment cancelled — ${assignmentNumber}`;
  return buildEmail(lang, subject, lang === "es" ? es : en);
}

export function directCompletionApprovedEmail(
  lang: "en" | "es",
  assignmentNumber: string,
  propertyName: string,
  approvedAmount: number,
  currency: string,
  viewUrl: string,
): string {
  const en = `
    <h2>Completion Approved — ${assignmentNumber}</h2>
    <p>Your completion report for <strong>${assignmentNumber}</strong> (${propertyName}) has been approved.</p>
    <p><strong>Approved amount:</strong> ${currency} ${approvedAmount.toFixed(2)}</p>
    <p><a href="${viewUrl}" class="btn">View Assignment</a></p>`;
  const es = `
    <h2>Completación Aprobada — ${assignmentNumber}</h2>
    <p>Tu informe de completación para <strong>${assignmentNumber}</strong> (${propertyName}) ha sido aprobado.</p>
    <p><strong>Monto aprobado:</strong> ${currency} ${approvedAmount.toFixed(2)}</p>
    <p><a href="${viewUrl}" class="btn">Ver Asignación</a></p>`;
  const subject = lang === "es"
    ? `Completación aprobada — ${assignmentNumber}`
    : `Completion approved — ${assignmentNumber}`;
  return buildEmail(lang, subject, lang === "es" ? es : en);
}

export function directChangesRequestedEmail(
  lang: "en" | "es",
  assignmentNumber: string,
  propertyName: string,
  notes: string,
  viewUrl: string,
): string {
  const en = `
    <h2>Changes Requested — ${assignmentNumber}</h2>
    <p>The admin has requested changes to your completion report for <strong>${assignmentNumber}</strong> (${propertyName}).</p>
    <p><strong>Notes:</strong> ${notes}</p>
    <p><a href="${viewUrl}" class="btn">View &amp; Update</a></p>`;
  const es = `
    <h2>Cambios Solicitados — ${assignmentNumber}</h2>
    <p>El administrador ha solicitado cambios en tu informe de completación para <strong>${assignmentNumber}</strong> (${propertyName}).</p>
    <p><strong>Notas:</strong> ${notes}</p>
    <p><a href="${viewUrl}" class="btn">Ver y Actualizar</a></p>`;
  const subject = lang === "es"
    ? `Cambios solicitados — ${assignmentNumber}`
    : `Changes requested — ${assignmentNumber}`;
  return buildEmail(lang, subject, lang === "es" ? es : en);
}

// ─── Appointment scheduling emails ───────────────────────────────────────────

/** Escape user-supplied text before interpolating into HTML email bodies. */
function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// All appointment times are stored as UTC; display in Aruba local time (UTC-4, no DST).
const ARUBA_TZ = "America/Aruba";
function fmtApptDate(d: Date): string {
  return d.toLocaleDateString("en", { weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: ARUBA_TZ });
}
function fmtApptTime(d: Date): string {
  return d.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: ARUBA_TZ });
}

export function appointmentProposedEmail(
  lang: "en" | "es",
  requestNumber: string,
  providerName: string,
  startsAt: Date,
  endsAt: Date | null,
  statusUrl: string,
  notes: string | null,
): string {
  const dateStr = fmtApptDate(startsAt);
  const timeStr = fmtApptTime(startsAt);
  const endStr = endsAt ? ` – ${fmtApptTime(endsAt)}` : "";
  const safeProvider = escHtml(providerName);
  const safeNotes = notes ? escHtml(notes) : null;
  // statusUrl is server-generated, not user-supplied — no escaping needed
  const en = `
    <h2>Visit Date Proposed — ${escHtml(requestNumber)}</h2>
    <p><strong>${safeProvider}</strong> has proposed a visit date for your request.</p>
    <table style="border-collapse:collapse;margin:16px 0;">
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Date:</td><td><strong>${dateStr}</strong></td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Time:</td><td><strong>${timeStr}${endStr}</strong></td></tr>
      ${safeNotes ? `<tr><td style="padding:4px 12px 4px 0;color:#666;">Notes:</td><td>${safeNotes}</td></tr>` : ""}
    </table>
    <p>Please confirm or request a different time by visiting your request status page.</p>
    <p><a href="${statusUrl}" class="btn">View &amp; Confirm</a></p>`;
  const es = `
    <h2>Fecha de Visita Propuesta — ${escHtml(requestNumber)}</h2>
    <p><strong>${safeProvider}</strong> ha propuesto una fecha de visita para tu solicitud.</p>
    <table style="border-collapse:collapse;margin:16px 0;">
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Fecha:</td><td><strong>${dateStr}</strong></td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Hora:</td><td><strong>${timeStr}${endStr}</strong></td></tr>
      ${safeNotes ? `<tr><td style="padding:4px 12px 4px 0;color:#666;">Notas:</td><td>${safeNotes}</td></tr>` : ""}
    </table>
    <p>Confirma o solicita un horario diferente en la página de estado de tu solicitud.</p>
    <p><a href="${statusUrl}" class="btn">Ver y Confirmar</a></p>`;
  const subject = lang === "es"
    ? `Fecha de visita propuesta — ${requestNumber}`
    : `Visit date proposed — ${requestNumber}`;
  return buildEmail(lang, subject, lang === "es" ? es : en);
}

export function appointmentConfirmedEmail(
  lang: "en" | "es",
  requestNumber: string,
  customerName: string,
  startsAt: Date,
  endsAt: Date | null,
): string {
  const dateStr = fmtApptDate(startsAt);
  const timeStr = fmtApptTime(startsAt);
  const endStr = endsAt ? ` – ${fmtApptTime(endsAt)}` : "";
  const safeName = escHtml(customerName);
  const en = `
    <h2>Appointment Confirmed — ${escHtml(requestNumber)}</h2>
    <p><strong>${safeName}</strong> has confirmed the appointment.</p>
    <table style="border-collapse:collapse;margin:16px 0;">
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Date:</td><td><strong>${dateStr}</strong></td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Time:</td><td><strong>${timeStr}${endStr}</strong></td></tr>
    </table>
    <p>The visit is confirmed. You will receive a reminder 24 hours before.</p>`;
  const es = `
    <h2>Cita Confirmada — ${escHtml(requestNumber)}</h2>
    <p><strong>${safeName}</strong> ha confirmado la cita.</p>
    <table style="border-collapse:collapse;margin:16px 0;">
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Fecha:</td><td><strong>${dateStr}</strong></td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Hora:</td><td><strong>${timeStr}${endStr}</strong></td></tr>
    </table>
    <p>La visita está confirmada. Recibirás un recordatorio 24 horas antes.</p>`;
  const subject = lang === "es"
    ? `Cita confirmada — ${requestNumber}`
    : `Appointment confirmed — ${requestNumber}`;
  return buildEmail(lang, subject, lang === "es" ? es : en);
}

export function appointmentChangeRequestedEmail(
  lang: "en" | "es",
  requestNumber: string,
  customerName: string,
  message: string | null,
): string {
  const safeName = escHtml(customerName);
  const safeReqNum = escHtml(requestNumber);
  const safeMsg = message ? escHtml(message) : null;
  const en = `
    <h2>Different Time Requested — ${safeReqNum}</h2>
    <p><strong>${safeName}</strong> would like a different appointment time for request <strong>${safeReqNum}</strong>.</p>
    ${safeMsg ? `<p><strong>Message:</strong> ${safeMsg}</p>` : ""}
    <p>Please propose a new date and time through your provider portal.</p>`;
  const es = `
    <h2>Solicitud de Cambio de Horario — ${safeReqNum}</h2>
    <p><strong>${safeName}</strong> ha solicitado un horario diferente para la solicitud <strong>${safeReqNum}</strong>.</p>
    ${safeMsg ? `<p><strong>Mensaje:</strong> ${safeMsg}</p>` : ""}
    <p>Por favor, propone una nueva fecha y hora desde tu portal de proveedor.</p>`;
  const subject = lang === "es"
    ? `Cambio de horario solicitado — ${requestNumber}`
    : `Different time requested — ${requestNumber}`;
  return buildEmail("en", subject, lang === "es" ? es : en);
}

export function appointmentReminderEmail(
  lang: "en" | "es",
  recipient: "customer" | "provider",
  requestNumber: string,
  otherPartyName: string,
  startsAt: Date,
  endsAt: Date | null,
  statusUrl: string | null,
): string {
  const dateStr = fmtApptDate(startsAt);
  const timeStr = fmtApptTime(startsAt);
  const endStr = endsAt ? ` – ${fmtApptTime(endsAt)}` : "";
  const ctaLink = statusUrl ? `<p><a href="${statusUrl}" class="btn">View Request</a></p>` : "";
  const isCustomer = recipient === "customer";
  const en = `
    <h2>Appointment Reminder — ${requestNumber}</h2>
    <p>This is a reminder that ${isCustomer ? `<strong>${otherPartyName}</strong> is scheduled to visit you` : `you have a visit scheduled with <strong>${otherPartyName}</strong>`} <strong>tomorrow</strong>.</p>
    <table style="border-collapse:collapse;margin:16px 0;">
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Date:</td><td><strong>${dateStr}</strong></td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Time:</td><td><strong>${timeStr}${endStr}</strong></td></tr>
    </table>
    ${ctaLink}`;
  const es = `
    <h2>Recordatorio de Cita — ${requestNumber}</h2>
    <p>Este es un recordatorio de que ${isCustomer ? `<strong>${otherPartyName}</strong> tiene programado visitarte` : `tienes una visita programada con <strong>${otherPartyName}</strong>`} <strong>mañana</strong>.</p>
    <table style="border-collapse:collapse;margin:16px 0;">
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Fecha:</td><td><strong>${dateStr}</strong></td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Hora:</td><td><strong>${timeStr}${endStr}</strong></td></tr>
    </table>
    ${ctaLink}`;
  const subject = lang === "es"
    ? `Recordatorio de cita — ${requestNumber}`
    : `Appointment reminder — ${requestNumber}`;
  return buildEmail(lang, subject, lang === "es" ? es : en);
}

export function directCompletionRejectedEmail(
  lang: "en" | "es",
  assignmentNumber: string,
  propertyName: string,
  reason: string,
  viewUrl: string,
): string {
  const en = `
    <h2>Completion Rejected — ${assignmentNumber}</h2>
    <p>Your completion report for <strong>${assignmentNumber}</strong> (${propertyName}) has been rejected.</p>
    <p><strong>Reason:</strong> ${reason}</p>
    <p><a href="${viewUrl}" class="btn">View Assignment</a></p>
    <p>Please contact your account manager if you have questions.</p>`;
  const es = `
    <h2>Completación Rechazada — ${assignmentNumber}</h2>
    <p>Tu informe de completación para <strong>${assignmentNumber}</strong> (${propertyName}) ha sido rechazado.</p>
    <p><strong>Motivo:</strong> ${reason}</p>
    <p><a href="${viewUrl}" class="btn">Ver Asignación</a></p>`;
  const subject = lang === "es"
    ? `Completación rechazada — ${assignmentNumber}`
    : `Completion rejected — ${assignmentNumber}`;
  return buildEmail(lang, subject, lang === "es" ? es : en);
}

// ─── Unanswered Public requests (lib/publicRequestFollowUp.ts) ───────────────

/** No provider has answered yet: Hasi invited more providers. */
export function requestMoreProvidersEmail(lang: "en" | "es", requestNumber: string, statusUrl: string): { subject: string; html: string } {
  const n = escHtml(requestNumber), url = escHtml(statusUrl);
  if (lang === "es") {
    return {
      subject: `Estamos buscando más proveedores — ${requestNumber}`,
      html: buildEmail("es", `Solicitud ${n}`, `
    <h2>Seguimos buscando — ${n}</h2>
    <p>Ningún proveedor ha respondido todavía a tu solicitud, así que la enviamos a más proveedores.</p>
    <p>Te avisamos en cuanto llegue una respuesta. Puedes seguir tu solicitud aquí:</p>
    <p><a href="${url}" class="btn">Ver mi solicitud</a></p>`),
    };
  }
  return {
    subject: `We're asking more providers — ${requestNumber}`,
    html: buildEmail("en", `Request ${n}`, `
    <h2>Still looking — ${n}</h2>
    <p>No provider has answered your request yet, so we sent it to more providers.</p>
    <p>We'll let you know as soon as one answers. You can follow your request here:</p>
    <p><a href="${url}" class="btn">View my request</a></p>`),
  };
}

/** Seven days without an answer: the request is closed; the customer can send it again. */
export function requestExpiredEmail(lang: "en" | "es", requestNumber: string, againUrl: string): { subject: string; html: string } {
  const n = escHtml(requestNumber), url = escHtml(againUrl);
  if (lang === "es") {
    return {
      subject: `Cerramos tu solicitud ${requestNumber}`,
      html: buildEmail("es", `Solicitud ${n}`, `
    <h2>Ningún proveedor respondió — ${n}</h2>
    <p>Lo sentimos: en 7 días ningún proveedor respondió a tu solicitud, así que la cerramos.</p>
    <p>Si todavía necesitas ayuda, puedes enviar tu solicitud de nuevo aquí:</p>
    <p><a href="${url}" class="btn">Enviar de nuevo</a></p>`),
    };
  }
  return {
    subject: `We closed your request ${requestNumber}`,
    html: buildEmail("en", `Request ${n}`, `
    <h2>No provider answered — ${n}</h2>
    <p>We're sorry: no provider answered your request within 7 days, so we closed it.</p>
    <p>If you still need help, you can send your request again here:</p>
    <p><a href="${url}" class="btn">Send it again</a></p>`),
  };
}
