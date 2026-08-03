import { db } from "@workspace/db";
import { emailOutboxTable } from "@workspace/db";
import { generateId } from "./tokens";
import { logger } from "./logger";

interface EmailOptions {
  to: string;
  subject: string;
  html: string;
}

/**
 * Send an email via Resend if configured, otherwise store in dev outbox.
 * Never crashes the app on missing credentials.
 */
/**
 * Send an email via Resend, falling back to the outbox on Resend failure.
 * Resolves only when the message is either dispatched by Resend or durably
 * queued in the outbox. Throws when BOTH Resend AND outbox persistence fail
 * so callers must not advance delivery-state DB fields on a thrown error.
 */
export async function sendEmail(options: EmailOptions): Promise<void> {
  const resendKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL ?? "noreply@hasiaruba.com";

  if (resendKey && resendKey !== "dev") {
    let resendFailed = false;
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: fromEmail,
          to: options.to,
          subject: options.subject,
          html: options.html,
        }),
      });
      if (!response.ok) {
        const text = await response.text();
        logger.error({ status: response.status, body: text }, "Resend API error");
        resendFailed = true;
      } else {
        logger.info({ to: options.to, subject: options.subject }, "Email sent via Resend");
        return;
      }
    } catch (err) {
      logger.error({ err }, "Failed to send email via Resend");
      resendFailed = true;
    }
    if (resendFailed) {
      // throws if DB write fails — propagates to caller as "not durably accepted"
      await storeInOutbox(options, "failed");
    }
  } else {
    // Dev mode: throws on DB failure so caller knows delivery state is not guaranteed
    await storeInOutbox(options, "queued");
    logger.info({ to: options.to, subject: options.subject }, "Email stored in dev outbox (Resend not configured)");
  }
}

/**
 * Persist email to the outbox for admin retry.
 * Throws on DB failure so callers know durable acceptance was not achieved.
 */
async function storeInOutbox(options: EmailOptions, status: string): Promise<void> {
  await db.insert(emailOutboxTable).values({
    id: generateId(),
    to: options.to,
    subject: options.subject,
    htmlBody: options.html,
    status,
  });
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

// ─────────────────────────────────────────────────────────────────────────────
// Chat message fallback email
// ─────────────────────────────────────────────────────────────────────────────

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
  const en = `
    <h2>New Message Waiting — ${jobRef}</h2>
    <p>You have a new message waiting for job <strong>${jobRef}</strong>.</p>
    <p>Log in to view and reply:</p>
    <p><a href="${viewUrl}" class="btn">View Job Messages</a></p>
    <p style="font-size:12px;color:#999;">You are receiving this because you have unread messages on job ${jobRef}.</p>`;
  const es = `
    <h2>Nuevo Mensaje en Espera — ${jobRef}</h2>
    <p>Tienes un nuevo mensaje esperando para el trabajo <strong>${jobRef}</strong>.</p>
    <p>Inicia sesión para ver y responder:</p>
    <p><a href="${viewUrl}" class="btn">Ver Mensajes del Trabajo</a></p>
    <p style="font-size:12px;color:#999;">Recibes esto porque tienes mensajes sin leer en el trabajo ${jobRef}.</p>`;
  const content = lang === "es" ? es : en;
  const subject =
    lang === "es"
      ? `Nuevo mensaje — ${jobRef}`
      : `New message — ${jobRef}`;
  return buildEmail(lang, subject, content);
}

export function customerRequestConfirmation(lang: "en" | "es", requestNumber: string, statusUrl: string, whatsapp: string): string {
  const findRequestUrl = statusUrl.replace(/\/status\/[^?#/]+$/, '/find-request');
  const en = `
    <h2>Request Received!</h2>
    <p>Your service request <strong>${requestNumber}</strong> has been received. Our team will review it and contact matching providers.</p>
    <p><a href="${statusUrl}" class="btn">View Your Request Status</a></p>
    <p>You can also reach us via WhatsApp: <a href="https://wa.me/${whatsapp.replace(/\D/g, '')}">${whatsapp}</a></p>
    <p>Request number: <strong>${requestNumber}</strong></p>
    <p>Save this email — your request link is unique to you.</p>
    <p style="font-size:12px;color:#999;margin-top:16px;">Lost your tracking link? Visit <a href="${findRequestUrl}" style="color:#999;">${findRequestUrl}</a></p>`;
  const es = `
    <h2>¡Solicitud Recibida!</h2>
    <p>Tu solicitud de servicio <strong>${requestNumber}</strong> ha sido recibida. Nuestro equipo la revisará y contactará a los proveedores.</p>
    <p><a href="${statusUrl}" class="btn">Ver Estado de tu Solicitud</a></p>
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

export function providerSelectedEmail(lang: "en" | "es", requestNumber: string, customerName: string, customerWhatsapp: string, customerEmail: string): string {
  const en = `
    <h2>You've Been Selected! — ${requestNumber}</h2>
    <p>Great news! The customer has selected you for their service request <strong>${requestNumber}</strong>.</p>
    <p>Customer contact details:</p>
    <ul>
      <li>Name: <strong>${customerName}</strong></li>
      <li>WhatsApp: <strong>${customerWhatsapp}</strong></li>
      <li>Email: <strong>${customerEmail}</strong></li>
    </ul>
    <p>Please contact the customer to confirm the appointment. Good luck!</p>`;
  const es = `
    <h2>¡Has sido seleccionado! — ${requestNumber}</h2>
    <p>¡Buenas noticias! El cliente te ha seleccionado para su solicitud <strong>${requestNumber}</strong>.</p>
    <ul>
      <li>Nombre: <strong>${customerName}</strong></li>
      <li>WhatsApp: <strong>${customerWhatsapp}</strong></li>
      <li>Email: <strong>${customerEmail}</strong></li>
    </ul>`;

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

export function customerSelectionConfirmationEmail(lang: "en" | "es", customerName: string, requestNumber: string, providerName: string): string {
  const en = `
    <h2>Provider Selected — ${requestNumber}</h2>
    <p>Hi ${customerName},</p>
    <p>You've selected <strong>${providerName}</strong> for your service request <strong>${requestNumber}</strong>.</p>
    <p>The provider will contact you on WhatsApp within 24 hours to confirm the appointment.</p>
    <p>Thank you for using Hasi Aruba!</p>`;
  const es = `
    <h2>Proveedor Seleccionado — ${requestNumber}</h2>
    <p>Hola ${customerName},</p>
    <p>Has seleccionado a <strong>${providerName}</strong> para tu solicitud <strong>${requestNumber}</strong>.</p>
    <p>El proveedor te contactará por WhatsApp en las próximas 24 horas para confirmar la cita.</p>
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

export function preferredProviderOpportunityEmail(lang: "en" | "es", requestNumber: string, category: string, area: string, responseUrl: string, minutesRemaining: number): string {
  const en = `
    <h2>⭐ Early Access — New Service Request ${requestNumber}</h2>
    <p>As a <strong>Hasi Preferred Provider</strong>, you have exclusive early access to this opportunity for the next <strong>${minutesRemaining} minutes</strong>.</p>
    <p>A customer is looking for a <strong>${category}</strong> professional in <strong>${area}</strong>.</p>
    <p><a href="${responseUrl}" class="btn">View Request &amp; Respond</a></p>
    <p>Please respond promptly — this exclusive window closes in ${minutesRemaining} minutes, after which other providers will also be invited.</p>`;
  const es = `
    <h2>⭐ Acceso Anticipado — Nueva Solicitud ${requestNumber}</h2>
    <p>Como <strong>Proveedor Preferido de Hasi</strong>, tienes acceso exclusivo a esta oportunidad durante los próximos <strong>${minutesRemaining} minutos</strong>.</p>
    <p>Un cliente busca un profesional de <strong>${category}</strong> en <strong>${area}</strong>.</p>
    <p><a href="${responseUrl}" class="btn">Ver Solicitud y Responder</a></p>
    <p>Por favor responde pronto — este período exclusivo cierra en ${minutesRemaining} minutos.</p>`;
  const content = lang === "es" ? es : en;
  const subject = lang === "es" ? `⭐ Acceso anticipado — ${requestNumber}` : `⭐ Early access — ${requestNumber}`;
  return buildEmail(lang, subject, content);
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
      <p>You've accepted an inspection with <strong>${otherPartyName}</strong> for request <strong>${requestNumber}</strong>.</p>
      <p>The provider will contact you to confirm the exact date and time. Please ensure access to the property is available.</p>
      <p>After the inspection, the provider will submit a final quote for your approval.</p>`;
    const enProvider = `
      <h2>Inspection Accepted — ${requestNumber}</h2>
      <p>Hi ${recipientName},</p>
      <p>The customer <strong>${otherPartyName}</strong> has accepted your inspection offer for request <strong>${requestNumber}</strong>.</p>
      <p>Please contact the customer to confirm the exact date and time for the inspection.</p>
      <p>After completing the inspection, submit your final quote through your provider dashboard.</p>`;
    const esCustomer = `
      <h2>Inspección Programada — ${requestNumber}</h2>
      <p>Hola ${recipientName},</p>
      <p>Has aceptado una inspección con <strong>${otherPartyName}</strong> para la solicitud <strong>${requestNumber}</strong>.</p>
      <p>El proveedor te contactará para confirmar la fecha y hora exacta.</p>
      <p>Después de la inspección, el proveedor enviará una cotización final para tu aprobación.</p>`;
    const esProvider = `
      <h2>Inspección Aceptada — ${requestNumber}</h2>
      <p>Hola ${recipientName},</p>
      <p>El cliente <strong>${otherPartyName}</strong> ha aceptado tu oferta de inspección para la solicitud <strong>${requestNumber}</strong>.</p>
      <p>Por favor contacta al cliente para confirmar la fecha y hora exacta de la inspección.</p>
      <p>Después de completar la inspección, envía tu cotización final desde tu panel de proveedor.</p>`;
    const content = lang === "es"
      ? (isCustomer ? esCustomer : esProvider)
      : (isCustomer ? enCustomer : enProvider);
    const subject = lang === "es"
      ? (isCustomer ? `Inspección programada — ${requestNumber}` : `Inspección aceptada — ${requestNumber}`)
      : (isCustomer ? `Inspection scheduled — ${requestNumber}` : `Inspection accepted — ${requestNumber}`);
    return buildEmail(lang, subject, content);
    }
    
// ─── Hasi Direct email templates ────────────────────────────────────────────

/** Shared Hasi Direct branded header/footer wrapper */
export function buildDirectEmail(lang: "en" | "es", title: string, content: string): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>${title}</title>
<style>
body { font-family: Arial, sans-serif; background: #f0f4f8; margin: 0; padding: 20px; }
.container { max-width: 600px; margin: 0 auto; background: white; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,0.08); }
.header { background: #0B2545; padding: 24px 32px; display: flex; align-items: center; gap: 12px; }
.header h1 { color: white; margin: 0; font-size: 22px; }
.header .subtitle { color: #22D3EE; margin: 4px 0 0; font-size: 13px; }
.badge { display: inline-block; background: #164e78; color: #22D3EE; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; padding: 3px 10px; border-radius: 100px; margin-bottom: 10px; }
.body { padding: 32px; color: #1e293b; line-height: 1.65; }
.footer { background: #f8fafc; padding: 16px 32px; font-size: 12px; color: #94a3b8; border-top: 1px solid #e2e8f0; }
.btn { display: inline-block; background: #0369a1; color: white !important; padding: 12px 28px; border-radius: 6px; text-decoration: none; margin: 16px 0; font-weight: 600; }
.info-row { display: flex; gap: 8px; margin: 8px 0; font-size: 14px; }
.label { color: #64748b; min-width: 140px; }
.value { color: #1e293b; font-weight: 500; }
.note-box { background: #fef3c7; border-left: 4px solid #f59e0b; padding: 12px 16px; border-radius: 0 6px 6px 0; margin: 16px 0; font-size: 14px; }
.note-box.danger { background: #fee2e2; border-left-color: #ef4444; }
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <div>
      <div class="badge">Hasi Direct</div>
      <h1 style="margin:0;">Hasi Aruba</h1>
      <p class="subtitle">${lang === "es" ? "Asignaciones privadas de clientes" : "Private client assignments"}</p>
    </div>
  </div>
  <div class="body">${content}</div>
  <div class="footer">
    <p>Hasi Direct &mdash; ${lang === "es" ? "Plataforma de asignaciones privadas" : "Private Assignment Platform"}</p>
    <p>HasiAruba.com | ${process.env.HASI_SUPPORT_EMAIL ?? "support@hasiaruba.com"}</p>
  </div>
</div>
</body>
</html>`;
}

/** Sent to provider when invited to a Hasi Direct assignment */
export function directAssignmentInviteEmail(
  lang: "en" | "es",
  assignmentNumber: string,
  propertyName: string,
  title: string,
  clientOrgName: string,
  detailUrl: string,
): string {
  const en = `
    <h2>New Hasi Direct Assignment — ${assignmentNumber}</h2>
    <p>You have been invited to a private assignment from <strong>${clientOrgName}</strong>.</p>
    <div class="info-row"><span class="label">Assignment:</span><span class="value">${assignmentNumber}</span></div>
    <div class="info-row"><span class="label">Property:</span><span class="value">${propertyName}</span></div>
    <div class="info-row"><span class="label">Job:</span><span class="value">${title}</span></div>
    <p>Please log in to review the details and accept or decline this assignment.</p>
    <a href="${detailUrl}" class="btn">View Assignment</a>
    <p style="font-size:13px;color:#64748b;">Access instructions will be revealed once you accept.</p>`;
  const es = `
    <h2>Nueva Asignación Hasi Direct — ${assignmentNumber}</h2>
    <p>Has sido invitado a una asignación privada de <strong>${clientOrgName}</strong>.</p>
    <div class="info-row"><span class="label">Asignación:</span><span class="value">${assignmentNumber}</span></div>
    <div class="info-row"><span class="label">Propiedad:</span><span class="value">${propertyName}</span></div>
    <div class="info-row"><span class="label">Trabajo:</span><span class="value">${title}</span></div>
    <p>Inicia sesión para revisar los detalles y aceptar o rechazar esta asignación.</p>
    <a href="${detailUrl}" class="btn">Ver Asignación</a>
    <p style="font-size:13px;color:#64748b;">Las instrucciones de acceso se revelarán al aceptar.</p>`;
  const subject = lang === "es"
    ? `Nueva asignación Hasi Direct — ${assignmentNumber}`
    : `New Hasi Direct assignment — ${assignmentNumber}`;
  return buildDirectEmail(lang, subject, lang === "es" ? es : en);
}

/** Sent to provider when changes are requested on their completion submission */
export function directChangesRequestedEmail(
  lang: "en" | "es",
  assignmentNumber: string,
  propertyName: string,
  notes: string,
  detailUrl: string,
): string {
  const en = `
    <h2>Changes Requested — ${assignmentNumber}</h2>
    <p>The Hasi team has reviewed your completion submission for <strong>${propertyName}</strong> and requires some changes before approval.</p>
    <div class="note-box">
      <strong>Admin notes:</strong><br>${notes}
    </div>
    <p>Please update your submission with the requested changes.</p>
    <a href="${detailUrl}" class="btn">View Assignment</a>`;
  const es = `
    <h2>Cambios Solicitados — ${assignmentNumber}</h2>
    <p>El equipo de Hasi revisó tu envío de finalización para <strong>${propertyName}</strong> y requiere algunos cambios antes de aprobar.</p>
    <div class="note-box">
      <strong>Notas del admin:</strong><br>${notes}
    </div>
    <p>Por favor actualiza tu envío con los cambios solicitados.</p>
    <a href="${detailUrl}" class="btn">Ver Asignación</a>`;
  const subject = lang === "es"
    ? `Cambios solicitados — ${assignmentNumber}`
    : `Changes requested — ${assignmentNumber}`;
  return buildDirectEmail(lang, subject, lang === "es" ? es : en);
}

/** Sent to provider when their completion is approved */
export function directCompletionApprovedEmail(
  lang: "en" | "es",
  assignmentNumber: string,
  propertyName: string,
  approvedAmount: number,
  currency: string,
  detailUrl: string,
): string {
  const amountStr = `${currency} ${approvedAmount.toFixed(2)}`;
  const en = `
    <h2>Completion Approved — ${assignmentNumber}</h2>
    <p>Great news! Your completion submission for <strong>${propertyName}</strong> has been approved.</p>
    <div class="info-row"><span class="label">Approved amount:</span><span class="value">${amountStr}</span></div>
    <p>The assignment is now marked as ready for invoicing. You will be notified when the invoice is processed.</p>
    <a href="${detailUrl}" class="btn">View Assignment</a>`;
  const es = `
    <h2>Finalización Aprobada — ${assignmentNumber}</h2>
    <p>¡Buenas noticias! Tu envío de finalización para <strong>${propertyName}</strong> ha sido aprobado.</p>
    <div class="info-row"><span class="label">Monto aprobado:</span><span class="value">${amountStr}</span></div>
    <p>La asignación está ahora marcada como lista para facturación.</p>
    <a href="${detailUrl}" class="btn">Ver Asignación</a>`;
  const subject = lang === "es"
    ? `Finalización aprobada — ${assignmentNumber}`
    : `Completion approved — ${assignmentNumber}`;
  return buildDirectEmail(lang, subject, lang === "es" ? es : en);
}

/** Sent to provider when their completion is rejected */
export function directCompletionRejectedEmail(
  lang: "en" | "es",
  assignmentNumber: string,
  propertyName: string,
  reason: string,
  detailUrl: string,
): string {
  const en = `
    <h2>Completion Rejected — ${assignmentNumber}</h2>
    <p>Your completion submission for <strong>${propertyName}</strong> has been reviewed and could not be approved at this time.</p>
    <div class="note-box danger">
      <strong>Reason:</strong><br>${reason}
    </div>
    <p>Please contact the Hasi team if you have questions.</p>
    <a href="${detailUrl}" class="btn">View Assignment</a>`;
  const es = `
    <h2>Finalización Rechazada — ${assignmentNumber}</h2>
    <p>Tu envío de finalización para <strong>${propertyName}</strong> fue revisado y no pudo ser aprobado en este momento.</p>
    <div class="note-box danger">
      <strong>Motivo:</strong><br>${reason}
    </div>
    <p>Por favor contacta al equipo de Hasi si tienes preguntas.</p>
    <a href="${detailUrl}" class="btn">Ver Asignación</a>`;
  const subject = lang === "es"
    ? `Finalización rechazada — ${assignmentNumber}`
    : `Completion rejected — ${assignmentNumber}`;
  return buildDirectEmail(lang, subject, lang === "es" ? es : en);
}

/** Sent to provider when an assignment is cancelled */
export function directAssignmentCancelledEmail(
  lang: "en" | "es",
  assignmentNumber: string,
  propertyName: string,
  reason?: string,
): string {
  const en = `
    <h2>Assignment Cancelled — ${assignmentNumber}</h2>
    <p>The assignment for <strong>${propertyName}</strong> (${assignmentNumber}) has been cancelled.</p>
    ${reason ? `<div class="note-box"><strong>Reason:</strong><br>${reason}</div>` : ""}
    <p>If you believe this is an error, please contact the Hasi team.</p>`;
  const es = `
    <h2>Asignación Cancelada — ${assignmentNumber}</h2>
    <p>La asignación para <strong>${propertyName}</strong> (${assignmentNumber}) ha sido cancelada.</p>
    ${reason ? `<div class="note-box"><strong>Motivo:</strong><br>${reason}</div>` : ""}
    <p>Si crees que esto es un error, por favor contacta al equipo de Hasi.</p>`;
  const subject = lang === "es"
    ? `Asignación cancelada — ${assignmentNumber}`
    : `Assignment cancelled — ${assignmentNumber}`;
  return buildDirectEmail(lang, subject, lang === "es" ? es : en);
}
