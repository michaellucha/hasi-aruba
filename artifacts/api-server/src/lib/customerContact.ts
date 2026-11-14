/**
 * Customer messages that carry a personal link (anti-bypass question, review, completion
 * reminder). Website customers get the email as before; WhatsApp customers have no email address
 * and get the same link on WhatsApp. Returns true when the message went out by either channel.
 */
import { sendEmail } from "./email";

type Req = { id: string; email: string | null };

export async function emailOrWhatsapp(
  request: Req,
  email: { subject: string; html: string },
  whatsapp: { key: "cust.link_antibypass" | "cust.link_review" | "cust.link_confirm_reminder"; title: string; path: string; vars?: Record<string, string> },
): Promise<boolean> {
  if (request.email && request.email.includes("@")) {
    await sendEmail({ to: request.email, ...email });
    return true;
  }
  const { sendCustomerLink } = await import("./whatsapp/customerNotify");
  return sendCustomerLink(request.id, whatsapp);
}
