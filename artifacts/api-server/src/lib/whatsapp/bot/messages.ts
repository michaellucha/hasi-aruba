/**
 * Every Hasi WhatsApp text, in English and Spanish, keyed by a stable id.
 * Hasi Design owns the wording (C:\Users\Finan\OpenBot\Shared\hasi-team\copy\whatsapp-messages.md);
 * keep keys stable so wording can change without touching the flows.
 * Limits: button title 20 chars, list row 24, list button 20, body 1024.
 */
export type Lang = "en" | "es";

type Entry = { en: string; es: string };

export const MESSAGES = {
  // ── Language & menu ─────────────────────────────────────────────────────────
  "lang.ask": {
    en: "Hasi Aruba 🔧 Sync Technologies' home-repair service.\nWhich language do you prefer?",
    es: "Hasi Aruba 🔧 Sync Technologies' home-repair service.\n¿Qué idioma prefieres?",
  },
  "lang.btn_en": { en: "English", es: "English" },
  "lang.btn_es": { en: "Español", es: "Español" },
  "menu.body": {
    en: "Hasi Aruba 🔧\nWe find trusted local providers for any repair, compare their prices for you and keep everything in this chat. Your number stays private.\n\nWhat would you like to do?",
    es: "Hasi Aruba 🔧\nEncontramos proveedores locales de confianza para cualquier reparación, comparamos sus precios y todo queda en este chat. Tu número se mantiene privado.\n\n¿Qué te gustaría hacer?",
  },
  "menu.btn_new": { en: "New request", es: "Nueva solicitud" },
  "menu.btn_mine": { en: "My requests", es: "Mis solicitudes" },
  "menu.btn_help": { en: "Talk to a person", es: "Hablar con alguien" },

  // ── Customer intake ─────────────────────────────────────────────────────────
  "intake.ask_category": { en: "What do you need help with?", es: "¿Con qué necesitas ayuda?" },
  "intake.list_button": { en: "Choose", es: "Elegir" },
  "intake.more": { en: "More options…", es: "Más opciones…" },
  "intake.ask_area": { en: "Where is the job? Choose the area.", es: "¿Dónde es el trabajo? Elige la zona." },
  "intake.ask_ac_units": { en: "How many AC units need service?", es: "¿Cuántas unidades de aire acondicionado necesitan servicio?" },
  "intake.ac_more": { en: "3 or more", es: "3 o más" },
  "intake.ask_ac_units_number": { en: "Please type the number of AC units (for example 4).", es: "Escribe el número de unidades (por ejemplo 4)." },
  "intake.ask_description": {
    en: "Describe the problem in a few words. The more detail, the better the quotes.\nExample: \"Bedroom AC is dripping water and not cooling.\"",
    es: "Describe el problema en pocas palabras. Más detalle = mejores cotizaciones.\nEjemplo: \"El aire del cuarto gotea agua y no enfría.\"",
  },
  "intake.description_short": { en: "Could you add a little more detail? (at least a few words)", es: "¿Puedes dar un poco más de detalle? (al menos unas palabras)" },
  "intake.ask_photos": {
    en: "Send photos or a short video of the problem 📷 They help providers quote accurately.\nTap Done when you're finished.",
    es: "Envía fotos o un video corto del problema 📷 Ayudan a cotizar con precisión.\nToca Listo cuando termines.",
  },
  "intake.photo_saved": { en: "Got it ({count}). Send more or tap Done.", es: "Recibido ({count}). Envía más o toca Listo." },
  "intake.photo_failed": { en: "Sorry, I couldn't save that file. Try another photo, or tap Done.", es: "Lo siento, no pude guardar ese archivo. Prueba otra foto o toca Listo." },
  "intake.btn_done": { en: "Done", es: "Listo" },
  "intake.btn_skip": { en: "No photos", es: "Sin fotos" },
  "intake.ask_timing": { en: "How soon do you need someone?", es: "¿Qué tan pronto necesitas a alguien?" },
  "intake.timing_urgent": { en: "Urgent (today)", es: "Urgente (hoy)" },
  "intake.timing_week": { en: "This week", es: "Esta semana" },
  "intake.timing_flexible": { en: "I'm flexible", es: "Soy flexible" },
  "intake.ask_inspection": {
    en: "If a provider needs to see the problem before giving a final price, is an inspection visit OK? (Each provider states if it's free or paid.)",
    es: "Si un proveedor necesita ver el problema antes de dar un precio final, ¿está bien una visita de inspección? (Cada proveedor indica si es gratis o pagada.)",
  },
  "intake.btn_yes": { en: "Yes, that's OK", es: "Sí, está bien" },
  "intake.btn_no": { en: "No, quotes only", es: "No, solo precios" },
  "intake.ask_name": { en: "What name should providers use for you?", es: "¿Qué nombre deben usar los proveedores?" },
  "intake.btn_use_name": { en: "Use {name}", es: "Usar {name}" },
  "intake.ask_email": {
    en: "And your email? We send your request number and receipt there.",
    es: "¿Y tu correo? Ahí enviamos tu número de solicitud y el recibo.",
  },
  "intake.email_invalid": { en: "That email doesn't look right. Please check it and send it again.", es: "Ese correo no parece correcto. Revísalo y envíalo de nuevo." },
  "intake.summary": {
    en: "Please check your request:\n\n🔧 {category}\n📍 {area}\n⏱ {timing}\n📝 {description}\n📷 {photos} photo(s)\n👤 {name} · {email}\n\nBy sending you agree to Hasi's terms: {termsUrl}",
    es: "Revisa tu solicitud:\n\n🔧 {category}\n📍 {area}\n⏱ {timing}\n📝 {description}\n📷 {photos} foto(s)\n👤 {name} · {email}\n\nAl enviar aceptas los términos de Hasi: {termsUrl}",
  },
  "intake.btn_send": { en: "Send request", es: "Enviar" },
  "intake.btn_restart": { en: "Start over", es: "Empezar de nuevo" },
  "intake.btn_cancel": { en: "Cancel", es: "Cancelar" },
  "intake.sent": {
    en: "✅ Request {requestNumber} received!\nWe're contacting matching providers now. Their quotes will arrive right here, and you choose the one you like.\n\nFollow it online: {statusUrl}",
    es: "✅ ¡Solicitud {requestNumber} recibida!\nYa estamos contactando proveedores. Sus cotizaciones llegarán aquí mismo y tú eliges la que prefieras.\n\nSíguela en línea: {statusUrl}",
  },
  "intake.failed": {
    en: "Sorry, something went wrong sending your request. Nothing was lost: tap Send request to try again, or type \"help\".",
    es: "Lo siento, algo falló al enviar tu solicitud. No se perdió nada: toca Enviar para intentar de nuevo o escribe \"ayuda\".",
  },
  "intake.cancelled": { en: "No problem, nothing was sent. Type \"menu\" any time to start again.", es: "Sin problema, no se envió nada. Escribe \"menú\" cuando quieras empezar de nuevo." },

  // ── My requests / help / fallbacks ──────────────────────────────────────────
  "mine.none": { en: "You have no open requests with this number yet.", es: "Aún no tienes solicitudes abiertas con este número." },
  "mine.list": { en: "Your requests:\n{lines}", es: "Tus solicitudes:\n{lines}" },
  "help.body": {
    en: "A person from Hasi will reply here as soon as possible (usually within the hour, 8am–8pm). You can also email support@hasiaruba.com.",
    es: "Una persona de Hasi te responderá aquí lo antes posible (normalmente en una hora, 8am–8pm). También puedes escribir a support@hasiaruba.com.",
  },
  "fallback.not_understood": {
    en: "Sorry, I didn't catch that. Please use the buttons, or type \"menu\" to start over.",
    es: "Perdón, no entendí. Usa los botones o escribe \"menú\" para empezar de nuevo.",
  },
  "fallback.unsupported": {
    en: "I can read text, photos, videos and voice notes. Please try one of those.",
    es: "Puedo leer texto, fotos, videos y notas de voz. Prueba con uno de esos.",
  },
} satisfies Record<string, Entry>;

export type MessageKey = keyof typeof MESSAGES;

export function t(lang: Lang, key: MessageKey, vars: Record<string, string | number> = {}): string {
  const entry = MESSAGES[key] as Entry;
  let s = entry[lang] ?? entry.en;
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** Spanish when the person writes Spanish words in their first message. */
export function guessLang(text: string): Lang | null {
  const s = text.toLowerCase();
  if (/\b(hola|buenos|buenas|necesito|ayuda|gracias|quiero|por favor|aire|plomero|electricista)\b/.test(s)) return "es";
  if (/\b(hi|hello|hey|need|help|please|thanks|good (morning|afternoon|evening))\b/.test(s)) return "en";
  return null;
}
