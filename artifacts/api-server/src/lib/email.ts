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
export async function sendEmail(options: EmailOptions): Promise<void> {
  const resendKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL ?? "noreply@hasiaruba.com";

  if (resendKey && resendKey !== "dev") {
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
        await storeInOutbox(options, "failed");
      } else {
        logger.info({ to: options.to, subject: options.subject }, "Email sent via Resend");
      }
    } catch (err) {
      logger.error({ err }, "Failed to send email via Resend");
      await storeInOutbox(options, "failed");
    }
  } else {
    await storeInOutbox(options, "queued");
    logger.info({ to: options.to, subject: options.subject }, "Email stored in dev outbox (Resend not configured)");
  }
}

async function storeInOutbox(options: EmailOptions, status: string): Promise<void> {
  try {
    await db.insert(emailOutboxTable).values({
      id: generateId(),
      to: options.to,
      subject: options.subject,
      htmlBody: options.html,
      status,
    });
  } catch (err) {
    logger.error({ err }, "Failed to store email in outbox");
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

export function customerRequestConfirmation(lang: "en" | "es", requestNumber: string, statusUrl: string, whatsapp: string): string {
  const en = `
    <h2>Request Received!</h2>
    <p>Your service request <strong>${requestNumber}</strong> has been received. Our team will review it and contact matching providers.</p>
    <p><a href="${statusUrl}" class="btn">View Your Request Status</a></p>
    <p>You can also reach us via WhatsApp: <a href="https://wa.me/${whatsapp.replace(/\D/g, '')}">${whatsapp}</a></p>
    <p>Request number: <strong>${requestNumber}</strong></p>
    <p>Save this email — your request link is unique to you.</p>`;
  const es = `
    <h2>¡Solicitud Recibida!</h2>
    <p>Tu solicitud de servicio <strong>${requestNumber}</strong> ha sido recibida. Nuestro equipo la revisará y contactará a los proveedores.</p>
    <p><a href="${statusUrl}" class="btn">Ver Estado de tu Solicitud</a></p>
    <p>También puedes contactarnos por WhatsApp: <a href="https://wa.me/${whatsapp.replace(/\D/g, '')}">${whatsapp}</a></p>
    <p>Número de solicitud: <strong>${requestNumber}</strong></p>`;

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
