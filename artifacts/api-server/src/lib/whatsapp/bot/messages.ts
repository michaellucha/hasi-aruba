/**
 * Every Hasi WhatsApp text, in English and Spanish, keyed by a stable id.
 * Hasi Design owns the wording (C:\Users\Finan\OpenBot\Shared\hasi-team\copy\whatsapp-messages.md);
 * keep keys stable so wording can change without touching the flows.
 * Limits: button title 20 chars, list row 24, list button 20, body 1024.
 */
import {
  CATEGORY_LIST_NAMES_PAP, MESSAGES_PAP, NEW_MESSAGES, PAP_MONTHS, PAP_WEEKDAYS,
  TITLES_PAP as TITLES_PAP_COPY, TITLE_FALLBACK_PAP,
} from "./messages.pap";

export type Lang = "en" | "es" | "pap";

export const LANGS: readonly Lang[] = ["pap", "en", "es"];

/** Stored language (wa_contacts.language) → Lang; anything unknown is English. */
export function asLang(v: unknown): Lang {
  return v === "es" || v === "pap" ? v : "en";
}

/** The language the website and emails use: they have English and Spanish only. */
export function siteLang(lang: Lang): "en" | "es" {
  return lang === "es" ? "es" : "en";
}

/** A short inline word in the person's language (Papiamento falls back to English when missing). */
export function pick(lang: Lang, words: { en: string; es: string; pap?: string }): string {
  return lang === "pap" ? (words.pap ?? words.en) : words[lang];
}

/** Papiamento wording comes from Hasi Design (copy/messages.pap.ts); until a key has it, English. */
type Entry = { en: string; es: string; pap?: string };

export const MESSAGES = {
  // ── Language & menu ─────────────────────────────────────────────────────────
  "lang.ask": {
    en: "Hasi Aruba 🔧 is Sync Technologies' home-repair service. Tell us what needs fixing, local pros send you prices, and you choose.\n\nWhich language do you prefer? · Qué idioma prefieres?",
    es: "Hasi Aruba 🔧 es el servicio de reparaciones del hogar de Sync Technologies. Cuéntanos qué hay que arreglar, profesionales locales te envían precios y tú eliges.\n\nQué idioma prefieres? · Which language do you prefer?",
  },
  "lang.btn_en": { en: "English", es: "English" },
  "lang.btn_es": { en: "Español", es: "Español" },
  "lang.btn_pap": { en: "Papiamento", es: "Papiamento" },
  "menu.body": {
    en: "Hasi Aruba 🔧\nWe find trusted local providers for your repair, put their prices side by side and keep everything in this chat.\n\nWhat would you like to do?",
    es: "Hasi Aruba 🔧\nBuscamos proveedores locales de confianza para tu reparación, comparamos sus precios y todo queda en este chat.\n\nQué te gustaría hacer?",
  },
  "menu.btn_new": { en: "New request", es: "Nueva solicitud" },
  "menu.btn_mine": { en: "My requests", es: "Mis solicitudes" },
  "menu.btn_help": { en: "Talk to a person", es: "Hablar con alguien" },

  // ── Customer intake ─────────────────────────────────────────────────────────
  "intake.ask_category": { en: "What do you need help with?", es: "Con qué necesitas ayuda?" },
  "intake.list_button": { en: "Choose", es: "Elegir" },
  "intake.more": { en: "More options", es: "Más opciones" },
  "intake.ask_area": { en: "Where in Aruba is the job?", es: "En qué parte de Aruba es el trabajo?" },
  "intake.ask_ac_units": { en: "How many AC units need service?", es: "Cuántos aires acondicionados necesitan servicio?" },
  "intake.ac_more": { en: "3 or more", es: "3 o más" },
  "intake.ask_ac_units_number": { en: "How many AC units? Type the number, e.g. 4.", es: "Cuántos aires? Escribe el número, por ejemplo 4." },
  "intake.ask_description": {
    en: "In a few words, what's the problem? More detail means better prices.\nExample: _The bedroom AC drips water and doesn't cool._",
    es: "En pocas palabras, cuál es el problema? Con más detalle, mejores precios.\nEjemplo: _El aire del cuarto gotea agua y no enfría._",
  },
  "intake.description_short": { en: "Can you add a bit more detail? A few words help providers give the right price.", es: "Puedes dar un poco más de detalle? Unas palabras ayudan a dar el precio correcto." },
  "intake.ask_photos": {
    en: "Send photos or a short video of the problem 📷 They help providers give an accurate price.\nTap *Done* when you're finished.",
    es: "Envía fotos o un video corto del problema 📷 Ayudan a dar un precio exacto.\nToca *Listo* cuando termines.",
  },
  "intake.photo_saved": { en: "Received: {count}. Send more or tap *Done*.", es: "Recibidas: {count}. Envía más o toca *Listo*." },
  "intake.photo_failed": { en: "Sorry, that file didn't save. Try another photo, or tap *Done*.", es: "Lo siento, ese archivo no se guardó. Prueba otra foto o toca *Listo*." },
  "intake.added_to_description": { en: "Added to your description. Send photos, or tap *Done*.", es: "Agregado a tu descripción. Envía fotos o toca *Listo*." },
  "intake.btn_done": { en: "Done", es: "Listo" },
  "intake.btn_skip": { en: "No photos", es: "Sin fotos" },
  "intake.ask_timing": { en: "How soon do you need someone?", es: "Qué tan pronto necesitas a alguien?" },
  "intake.timing_urgent": { en: "Urgent (today)", es: "Urgente (hoy)" },
  "intake.timing_week": { en: "This week", es: "Esta semana" },
  "intake.timing_flexible": { en: "I'm flexible", es: "Soy flexible" },
  "intake.ask_inspection": {
    en: "Some providers need to see the problem before giving a final price. Is an inspection visit OK? Each provider says if it's free or paid.",
    es: "Algunos proveedores necesitan ver el problema antes de dar un precio final. Está bien una visita de inspección? Cada proveedor dice si es gratis o pagada.",
  },
  "intake.btn_yes": { en: "Yes, that's OK", es: "Sí, está bien" },
  "intake.btn_no": { en: "No, prices only", es: "No, solo precios" },
  "intake.ask_name": { en: "What's your name? Providers will see this name.", es: "Cómo te llamas? Los proveedores verán este nombre." },
  "intake.btn_use_name": { en: "Use {name}", es: "Usar {name}" },
  "intake.ask_email": {
    en: "And your email? We send your request number and receipt there.",
    es: "Y tu correo electrónico? Ahí te enviamos el número de solicitud y el recibo.",
  },
  "intake.email_invalid": { en: "That doesn't look like an email address. Please check it and send it again.", es: "Eso no parece un correo electrónico. Revísalo y envíalo de nuevo." },
  "intake.summary": {
    en: "Please check your request:\n\n🔧 {category}\n📍 {area}\n⏱ {timing}\n📝 {description}\n📷 Photos: {photos}\n👤 {name} · {email}\n\nBy sending, you agree to Hasi's terms: {termsUrl}",
    es: "Revisa tu solicitud:\n\n🔧 {category}\n📍 {area}\n⏱ {timing}\n📝 {description}\n📷 Fotos: {photos}\n👤 {name} · {email}\n\nAl enviar, aceptas los términos de Hasi: {termsUrl}",
  },
  "intake.btn_send": { en: "Send request", es: "Enviar solicitud" },
  "intake.btn_restart": { en: "Start over", es: "Empezar de nuevo" },
  "intake.btn_cancel": { en: "Cancel", es: "Cancelar" },
  "intake.sent": {
    en: "✅ Request {requestNumber} received!\nYou don't need to do anything else now. When a provider sends a price, it arrives right here and you choose.\n\nFollow it online: {statusUrl}",
    es: "✅ ¡Solicitud {requestNumber} recibida!\nNo tienes que hacer nada más por ahora. Cuando un proveedor envíe su precio, te llega aquí mismo y tú eliges.\n\nSíguela en línea: {statusUrl}",
  },
  "intake.failed": {
    en: "Sorry, your request didn't go through. Nothing is lost: tap *Send request* to try again, or type *help*.",
    es: "Lo siento, tu solicitud no se envió. No se perdió nada: toca *Enviar solicitud* para intentarlo de nuevo o escribe *ayuda*.",
  },
  // Simple flow (Nov 2026): problem → area → urgent? → send. Drafts; Hasi Design finalises.
  "intake.ask_problem": {
    en: "Hasi Aruba 🔧\nWhat's the problem?\nType it, send a photo, or send a voice message 🎤",
    es: "Hasi Aruba 🔧\nCuál es el problema?\nEscríbelo, manda una foto o un mensaje de voz 🎤",
  },
  "intake.ask_problem_after_photo": {
    en: "Photo received ✓\nNow tell us in a few words what's wrong, or send a voice message 🎤",
    es: "Foto recibida ✓\nAhora dinos en pocas palabras qué pasa, o manda un mensaje de voz 🎤",
  },
  "intake.photo_ok": { en: "Photo received ✓", es: "Foto recibida ✓" },
  "intake.voice_failed": {
    en: "Sorry, I couldn't understand that voice message. Please try again, or type it.",
    es: "Lo siento, no entendí ese mensaje de voz. Inténtalo otra vez o escríbelo.",
  },
  "intake.voice_too_long": {
    en: "That voice message is too long. Please keep it under 2 minutes.",
    es: "Ese mensaje de voz es muy largo. Que dure menos de 2 minutos, por favor.",
  },
  "intake.voice_limit": {
    en: "You have sent many voice messages today. Please type your message.",
    es: "Hoy ya mandaste muchos mensajes de voz. Por favor, escribe tu mensaje.",
  },
  "intake.ask_urgency": { en: "Is it urgent?", es: "Es urgente?" },
  "intake.btn_urgent": { en: "Yes, urgent", es: "Sí, urgente" },
  "intake.btn_not_urgent": { en: "No, this week", es: "No, esta semana" },
  "intake.summary_simple": {
    en: "Please check:\n\n🔧 {category}\n📍 {area}\n⏱ {timing}\n📝 {description}\n{photos}\nBy sending, you agree to Hasi's terms: {termsUrl}",
    es: "Revisa, por favor:\n\n🔧 {category}\n📍 {area}\n⏱ {timing}\n📝 {description}\n{photos}\nAl enviar, aceptas los términos de Hasi: {termsUrl}",
  },
  "intake.summary_photos": { en: "📷 Photos: {count}", es: "📷 Fotos: {count}" },
  "intake.btn_change": { en: "Change something", es: "Cambiar algo" },
  "intake.ask_change": { en: "What do you want to change?", es: "Qué quieres cambiar?" },
  "intake.btn_change_problem": { en: "The problem", es: "El problema" },
  "intake.btn_change_area": { en: "The place", es: "El lugar" },
  "intake.btn_change_type": { en: "Type of work", es: "Tipo de trabajo" },
  // Links that go by email to website customers; WhatsApp customers (no email) get them here.
  "cust.link_antibypass": {
    en: "Hasi Aruba · {requestNumber}\nWe would like to know how it went with your provider. Please answer one short question here:\n{link}",
    es: "Hasi Aruba · {requestNumber}\nNos gustaría saber cómo te fue con el proveedor. Responde una pregunta corta aquí:\n{link}",
  },
  "cust.link_review": {
    en: "Hasi Aruba · {requestNumber}\nThank you! How did {provider} do? Leave a short review here:\n{link}",
    es: "Hasi Aruba · {requestNumber}\n¡Gracias! Qué tal lo hizo {provider}? Deja una reseña corta aquí:\n{link}",
  },
  "cust.link_confirm_reminder": {
    en: "Hasi Aruba · {requestNumber}\nReminder: is the job done? Please confirm it here:\n{link}",
    es: "Hasi Aruba · {requestNumber}\nRecordatorio: el trabajo está hecho? Confírmalo aquí:\n{link}",
  },
  "cust.link_open": { en: "Here is your link:\n{link}", es: "Aquí está tu enlace:\n{link}" },

  // Short words that used to be inline in the code (moved here so they get Papiamento too).
  "word.provider": { en: "provider", es: "proveedor" },
  "word.deducted": { en: " (deducted)", es: " (se descuenta)" },
  "quotes.badge_id": { en: "ID verified", es: "ID verificada" },
  "quotes.badge_business": { en: "registered business", es: "empresa registrada" },
  "quotes.jobs_done": { en: "{count} jobs done", es: "{count} trabajos hechos" },
  "prov.section_jobs": { en: "Your jobs", es: "Tus trabajos" },
  "prov.section_quote": { en: "To quote", es: "Para cotizar" },
  "intake.customer_fallback_name": { en: "WhatsApp customer", es: "Cliente de WhatsApp" },
  "intake.cancelled": { en: "No problem, nothing was sent. Type *menu* whenever you're ready.", es: "Sin problema, no se envió nada. Escribe *menú* cuando quieras." },

  // ── Providers ───────────────────────────────────────────────────────────────
  "prov.menu": {
    en: "Hasi Aruba · Providers 🔧\nHi {name}! WhatsApp job alerts are {alerts}.\nWhat would you like to do?",
    es: "Hasi Aruba · Proveedores 🔧\n¡Hola, {name}! Las alertas de trabajo por WhatsApp están {alerts}.\nQué te gustaría hacer?",
  },
  "prov.alerts_on": { en: "ON", es: "ACTIVADAS" },
  "prov.alerts_off": { en: "OFF", es: "EN PAUSA" },
  "prov.btn_alerts_on": { en: "Turn alerts on", es: "Activar alertas" },
  "prov.btn_alerts_off": { en: "Pause alerts", es: "Pausar alertas" },
  "prov.btn_invites": { en: "Open jobs", es: "Trabajos abiertos" },
  "prov.btn_help": { en: "Talk to a person", es: "Hablar con alguien" },
  "prov.alerts_now_on": {
    en: "✅ Job alerts are on. New jobs for your services and areas come here as soon as they open. Reply *pause* anytime to stop them.",
    es: "✅ Alertas activadas. Los trabajos nuevos de tus servicios y zonas llegan aquí en cuanto se abren. Responde *pausa* cuando quieras detenerlas.",
  },
  "prov.alerts_now_off": { en: "Job alerts are paused. You'll still see new jobs in the provider portal.", es: "Alertas en pausa. Seguirás viendo los trabajos nuevos en el portal de proveedores." },
  "prov.no_invites": { en: "No open jobs for you right now. We'll message you here when one comes in.", es: "No tienes trabajos abiertos ahora. Te escribimos aquí cuando llegue uno." },
  "prov.invites_list": { en: "Your open jobs. Pick one to see it and send a price.", es: "Tus trabajos abiertos. Elige uno para verlo y enviar un precio." },
  "prov.open_list": { en: "Your open jobs. Pick one to see it.", es: "Tus trabajos abiertos. Elige uno para verlo.", pap: "Bo trabounan habri. Scoge un pa mira e." },
  "prov.job_alert": {
    en: "Hasi Aruba · New job 🔧\n*{category} · {area}*{urgent}\n\n{title}\n{description}\n\n📷 Photos: {photos} · Request {requestNumber}\nDetails: {link}",
    es: "Hasi Aruba · Nuevo trabajo 🔧\n*{category} · {area}*{urgent}\n\n{title}\n{description}\n\n📷 Fotos: {photos} · Solicitud {requestNumber}\nDetalles: {link}",
  },
  "prov.urgent": { en: " · URGENT", es: " · URGENTE" },
  "prov.btn_quote": { en: "Send a price", es: "Enviar precio" },
  "prov.btn_inspect": { en: "Inspect first", es: "Inspeccionar antes" },
  "prov.btn_decline": { en: "Not for me", es: "No me interesa" },
  "prov.on_call_link": {
    en: "This is an on-call job. Please answer it in the provider portal: {link}",
    es: "Es un trabajo de guardia. Respóndelo en el portal de proveedores: {link}",
  },
  "prov.invite_closed": { en: "This job is no longer open for quotes. New jobs will keep coming here.", es: "Este trabajo ya no está abierto para cotizar. Los trabajos nuevos te seguirán llegando aquí." },
  "prov.ask_labour": { en: "Labour price in AWG? Numbers only, e.g. *150*.", es: "Precio de mano de obra en AWG? Solo números, por ejemplo *150*." },
  "prov.ask_materials": { en: "Materials in AWG? Type the amount, or tap *No materials*.", es: "Materiales en AWG? Escribe el monto o toca *Sin materiales*." },
  "prov.btn_no_materials": { en: "No materials", es: "Sin materiales" },
  "prov.bad_amount": { en: "Please send just the amount in AWG, e.g. *150* or *99.50*.", es: "Envía solo el monto en AWG, por ejemplo *150* o *99.50*." },
  "prov.ask_when": { en: "When can you start?", es: "Cuándo puedes empezar?" },
  "prov.when_today": { en: "Today", es: "Hoy" },
  "prov.when_tomorrow": { en: "Tomorrow", es: "Mañana" },
  "prov.when_week": { en: "This week", es: "Esta semana" },
  "prov.ask_note": {
    en: "Anything the customer should know? What's included, warranty, how long it takes. Or tap *Skip*.",
    es: "Algo que el cliente deba saber? Qué incluye, garantía, cuánto tarda. O toca *Omitir*.",
  },
  "prov.btn_skip": { en: "Skip", es: "Omitir" },
  "prov.quote_summary": {
    en: "Check your quote for {requestNumber}:\nLabour: AWG {labour}\nMaterials: AWG {materials}\n*Total: AWG {total}*\nStart: {when}\n{note}",
    es: "Revisa tu cotización para {requestNumber}:\nMano de obra: AWG {labour}\nMateriales: AWG {materials}\n*Total: AWG {total}*\nInicio: {when}\n{note}",
  },
  "prov.btn_send_quote": { en: "Send quote", es: "Enviar cotización" },
  "prov.btn_change": { en: "Change", es: "Cambiar" },
  "prov.quote_sent": {
    en: "✅ Quote sent for {requestNumber}. We'll tell you here if the customer chooses you.",
    es: "✅ Cotización enviada para {requestNumber}. Te avisamos aquí si el cliente te elige.",
  },
  "prov.quote_failed": {
    en: "Sorry, the quote wasn't sent ({reason}). You can also answer in the provider portal: {link}",
    es: "Lo siento, la cotización no se envió ({reason}). También puedes responder en el portal de proveedores: {link}",
  },
  "prov.ask_insp_type": { en: "What kind of inspection visit?\n_Paid, deducted_ = the fee comes off your price if they go ahead.", es: "Qué tipo de visita de inspección?\n_Pagada, descontada_ = la tarifa se descuenta de tu precio si siguen adelante." },
  "prov.insp_free": { en: "Free", es: "Gratis" },
  "prov.insp_paid": { en: "Paid", es: "Pagada" },
  "prov.insp_deducted": { en: "Paid, deducted", es: "Pagada, descontada" },
  "prov.ask_insp_fee": { en: "Inspection fee in AWG? Numbers only, e.g. *50*.", es: "Tarifa de inspección en AWG? Solo números, por ejemplo *50*." },
  "prov.ask_insp_note": { en: "What do you need to check on site? One or two lines for the customer.", es: "Qué necesitas revisar en el lugar? Una o dos líneas para el cliente." },
  "prov.insp_summary": {
    en: "Check your inspection offer for {requestNumber}:\nVisit: {fee}\nYou'll check: “{note}”",
    es: "Revisa tu oferta de inspección para {requestNumber}:\nVisita: {fee}\nRevisarás: “{note}”",
  },
  "prov.btn_send_inspection": { en: "Send offer", es: "Enviar oferta" },
  "prov.insp_sent": { en: "✅ Inspection offer sent for {requestNumber}. We'll tell you here if the customer accepts.", es: "✅ Oferta de inspección enviada para {requestNumber}. Te avisamos aquí si el cliente acepta." },
  "prov.ask_decline": { en: "Why are you passing on this one? It helps us send you better matches.", es: "Por qué dejas pasar este trabajo? Nos ayuda a enviarte trabajos más adecuados." },
  "prov.decline_busy": { en: "Fully booked", es: "Sin disponibilidad" },
  "prov.decline_scope": { en: "Not my type of work", es: "Fuera de mi oficio" },
  "prov.decline_area": { en: "Too far", es: "Muy lejos" },
  "prov.declined": { en: "Thanks, noted. You won't get this job again.", es: "Gracias, anotado. No te enviaremos este trabajo de nuevo." },
  "prov.update": { en: "Hasi Aruba · {title}\n{body}{link}", es: "Hasi Aruba · {title}\n{body}{link}" },

  // ── Quotes for the customer ─────────────────────────────────────────────────
  "quotes.ready": {
    en: "Hasi Aruba · {requestNumber}\nGood news: you have options ({count}). Providers stay anonymous until you choose. Tap to compare.",
    es: "Hasi Aruba · {requestNumber}\nBuenas noticias: tienes opciones ({count}). Los proveedores son anónimos hasta que elijas. Toca para comparar.",
  },
  "quotes.button": { en: "See options", es: "Ver opciones" },
  "quotes.none": { en: "No options yet for {requestNumber}. We'll message you here as soon as one arrives.", es: "Aún no hay opciones para {requestNumber}. Te escribimos aquí en cuanto llegue una." },
  "quotes.row_quote": { en: "AWG {price}", es: "AWG {price}" },
  "quotes.row_inspection": { en: "Inspection {fee}", es: "Inspección {fee}" },
  "quotes.free": { en: "free", es: "gratis" },
  "quotes.row_desc": { en: "Start: {when} · {rating} · {jobs} jobs done", es: "Inicio: {when} · {rating} · {jobs} trabajos" },
  "quotes.no_rating": { en: "new on Hasi", es: "nuevo en Hasi" },
  "quotes.detail_quote": {
    en: "{provider} · {badges}\n*Total: AWG {price}*\n{lines}\nStart: {when}{duration}\n{included}{notes}{rating}",
    es: "{provider} · {badges}\n*Total: AWG {price}*\n{lines}\nInicio: {when}{duration}\n{included}{notes}{rating}",
  },
  "quotes.detail_inspection": {
    en: "{provider} · {badges}\nWants to see the job first: inspection {fee}.\n{notes}{rating}\nAfter the visit you get a final price, and decide then.",
    es: "{provider} · {badges}\nQuiere ver el trabajo primero: inspección {fee}.\n{notes}{rating}\nDespués de la visita recibes un precio final y decides.",
  },
  "quotes.btn_choose": { en: "Choose this one", es: "Elegir esta" },
  "quotes.btn_accept_inspection": { en: "Book inspection", es: "Agendar inspección" },
  "quotes.btn_others": { en: "Other options", es: "Otras opciones" },
  "quotes.confirm": { en: "Choose {provider} for {what}? We'll let the other providers know.", es: "Eliges a {provider} por {what}? Avisaremos a los demás proveedores." },
  "quotes.btn_yes": { en: "Yes, choose", es: "Sí, elegir" },
  "quotes.btn_back": { en: "Back", es: "Volver" },
  "quotes.chosen": {
    en: "✅ Done! You chose {provider} for {requestNumber}.\nThey'll propose a visit time. To message them, just type here: it goes through Hasi.",
    es: "✅ ¡Listo! Elegiste a {provider} para {requestNumber}.\nTe propondrá un horario de visita. Para escribirle, solo escribe aquí: pasa por Hasi.",
  },
  "quotes.inspection_booked": {
    en: "✅ Inspection booked with {provider} for {requestNumber}. They'll propose a time here.",
    es: "✅ Inspección agendada con {provider} para {requestNumber}. Te propondrá un horario aquí.",
  },
  "quotes.already_chosen": { en: "A provider was already chosen for {requestNumber}.", es: "Ya se eligió un proveedor para {requestNumber}." },
  "quotes.failed": { en: "Sorry, that didn't work ({reason}). You can also choose on the website: {link}", es: "Lo siento, no funcionó ({reason}). También puedes elegir en la web: {link}" },
  "update.generic": { en: "Hasi Aruba · {requestNumber}\n*{title}*\n{body}\n{link}", es: "Hasi Aruba · {requestNumber}\n*{title}*\n{body}\n{link}" },

  // ── Chat through Hasi ───────────────────────────────────────────────────────
  // Persona run (Hasi Check, 15 Nov): an older customer answers in his own words.
  "intake.hint_urgency": { en: "Please tap one of the two buttons below, or write *yes* or *no*.", es: "Toca uno de los dos botones de abajo o escribe *sí* o *no*.", pap: "Primi un di e dos botonnan aki bao, of skirbi *si* of *no*." },
  "intake.hint_confirm": { en: "To send it, write *yes* or tap the first button above. Nothing is sent before that.", es: "Para enviarla, escribe *sí* o toca el primer botón de arriba. Antes de eso no se envía nada.", pap: "Pa manda e, skirbi *si* of primi e prome boton aki riba. Prome cu esey nos no ta manda nada." },
  "card.tap_hint": { en: "Hasi Aruba: to answer, please tap one of the buttons below.", es: "Hasi Aruba: para responder, toca uno de los botones de abajo.", pap: "Hasi Aruba: pa contesta, primi un di e botonnan aki bao." },
  "quotes.li_labour": { en: "Labour", es: "Mano de obra", pap: "Mano di obra" },
  "quotes.li_materials": { en: "Materials", es: "Materiales", pap: "Material" },
  "quotes.row_desc_new": { en: "Start: {when} · {rating}", es: "Inicio: {when} · {rating}", pap: "Cuminsa: {when} · {rating}" },
  "chat.masked": {
    en: "Hasi Aruba: we don’t pass on phone numbers or email addresses. Please arrange everything here in this chat, so Hasi can help if something goes wrong.",
    es: "Hasi Aruba: no pasamos números de teléfono ni correos. Por favor, acuerda todo aquí en este chat, así Hasi puede ayudar si algo sale mal.",
    pap: "Hasi Aruba: nos no ta pasa number di telefon ni email. Por fabor, regla tur cos aki den e chat aki, asina Hasi por yuda si algo bai robes.",
  },
  "chat.relay": { en: "Hasi Aruba\n*{sender} · {ref}:*\n{body}", es: "Hasi Aruba\n*{sender} · {ref}:*\n{body}" },
  "chat.sender_hasi": { en: "Hasi team", es: "Equipo Hasi" },
  "chat.sender_customer": { en: "Customer", es: "Cliente" },
  "chat.sender_provider": { en: "Your provider", es: "Tu proveedor" },
  "chat.attachment": { en: "📎 sent a file", es: "📎 envió un archivo" },
  "chat.reply_hint": {
    en: "Reply here to answer. Your message goes through Hasi.",
    es: "Responde aquí para contestar. Tu mensaje pasa por Hasi.",
  },
  "chat.which_job": { en: "Which job is this message for?", es: "Para qué trabajo es este mensaje?" },
  "chat.not_for_job": { en: "Not about a job", es: "No es de un trabajo" },
  "chat.not_sent": { en: "OK, it wasn't sent to anyone. Type *menu* for options.", es: "Bien, no se envió a nadie. Escribe *menú* para ver opciones." },
  "chat.sent": { en: "✓ Sent to {who} ({ref}).", es: "✓ Enviado a {who} ({ref})." },
  "chat.sent_hasi": {
    en: "✓ Your message reached the Hasi team ({ref}). They'll answer you right here.",
    es: "✓ Tu mensaje llegó al equipo de Hasi ({ref}). Te responden aquí mismo.",
    pap: "✓ Bo mensahe a yega na e ekipo di Hasi ({ref}). Nan ta contesta bo aki mes.",
  },
  "chat.btn_newjob": { en: "New problem", es: "Problema nuevo" },
  "chat.who_hasi": { en: "the Hasi team", es: "el equipo de Hasi" },
  "chat.who_provider": { en: "your provider", es: "tu proveedor" },
  "chat.who_customer": { en: "the customer", es: "el cliente" },
  "chat.failed": { en: "Sorry, that message wasn't delivered ({reason}). Please try again, or use the chat on the website: {link}", es: "Lo siento, el mensaje no se entregó ({reason}). Inténtalo de nuevo o usa el chat de la web: {link}" },
  "chat.closed": { en: "This job's chat is closed. Type *menu* for options.", es: "El chat de este trabajo está cerrado. Escribe *menú* para ver opciones." },

  // ── Booking and completion ──────────────────────────────────────────────────
  "job.selected_provider": {
    en: "Hasi Aruba · Good news! You were chosen for {ref} ({category}, {area}).\nPropose a visit time, or message the customer here.",
    es: "Hasi Aruba · ¡Buenas noticias! Te eligieron para {ref} ({category}, {area}).\nPropón un horario de visita o escríbele al cliente aquí.",
  },
  "job.card_provider": { en: "Hasi Aruba · {ref}\n{category} · {area}\nStatus: {status}{appt}", es: "Hasi Aruba · {ref}\n{category} · {area}\nEstado: {status}{appt}" },
  "job.appt_line": { en: "\nVisit: {when}", es: "\nVisita: {when}" },
  "job.btn_propose": { en: "Propose a time", es: "Proponer horario" },
  "job.btn_done": { en: "Mark job done", es: "Trabajo terminado" },
  "job.ask_day": { en: "Which day can you visit?", es: "Qué día puedes ir?" },
  "job.ask_time": { en: "What time on {day}? Aruba time, e.g. *14:30*.", es: "A qué hora el {day}? Hora de Aruba, por ejemplo *14:30*." },
  "job.btn_today": { en: "Today", es: "Hoy" },
  "job.btn_tomorrow": { en: "Tomorrow", es: "Mañana" },
  "job.btn_other_day": { en: "Another day", es: "Otro día" },
  "job.proposed": { en: "✅ Proposed {when} for {ref}. We'll tell you when the customer confirms.", es: "✅ Propuesto: {when} para {ref}. Te avisamos cuando el cliente confirme." },
  "job.ask_final_price": { en: "Final price for {ref}, in AWG? The total the customer pays.", es: "Precio final de {ref} en AWG? El total que paga el cliente." },
  "job.ask_completion_note": { en: "Anything to note? Work done, warranty. Or tap *Skip*.", es: "Algo que anotar? Trabajo hecho, garantía. O toca *Omitir*." },
  "job.marked_done": { en: "✅ Marked as done: AWG {price}. We've asked the customer to confirm. The Hasi fee goes on your monthly statement.", es: "✅ Marcado como terminado: AWG {price}. Le pedimos al cliente que confirme. La tarifa de Hasi va en tu estado de cuenta mensual." },
  "job.invoice_hint": {
    en: "Need to give the customer an invoice? Make it in the provider portal: {link}",
    es: "Necesitas darle una factura al cliente? Créala en el portal de proveedores: {link}",
  },
  // Hasi Direct assignments for providers (bot/direct.ts). Wording by Hasi Design (copy/wa-direct.md).
  "dj.section": { en: "Direct jobs", es: "Trabajos Direct", pap: "Trabounan Direct" },
  "dj.l_due": { en: "📅 Finish by: {date}", es: "📅 Fecha límite: {date}", pap: "📅 Fecha pa caba: {date}" },
  "dj.l_overdue": { en: "⚠️ Was due: {date}", es: "⚠️ Venció el: {date}", pap: "⚠️ E fecha a pasa: {date}" },
  "dj.l_price": { en: "💰 Price: {price}", es: "💰 Precio: {price}", pap: "💰 Prijs: {price}" },
  "dj.digest": {
    en: "Jobs that need you today: {count}. Pick one to see what to do.",
    es: "Trabajos que te necesitan hoy: {count}. Elige uno para ver qué hacer.",
    pap: "Trabou cu ta warda bo awe: {count}. Scoge un pa mira kico bo mester haci.",
  },
  "dj.k_answer": { en: "Answer: accept or decline", es: "Responde: aceptar o rechazar", pap: "Contesta: acepta of rechasa" },
  "dj.k_start": { en: "Due today: start", es: "Para hoy: empezar", pap: "Pa awe: cuminsa" },
  "dj.k_finish": { en: "Due today: finish", es: "Para hoy: terminar", pap: "Pa awe: caba" },
  "dj.k_overdue": { en: "Overdue", es: "Atrasado", pap: "Atrasa" },
  "dj.k_fix": { en: "Changes needed", es: "Hay que corregir", pap: "Mester drecha" },
  "dj.l_map": { en: "🗺️ Map: {link}", es: "🗺️ Mapa: {link}", pap: "🗺️ Mapa: {link}" },
  "dj.l_guests": {
    en: "👥 Guests are staying. Go in only at the time agreed with {org}.",
    es: "👥 Hay huéspedes en la casa. Entra solo a la hora acordada con {org}.",
    pap: "👥 Tin huesped den cas. Drenta solamente na e ora cu bo a regla cu {org}.",
  },
  "dj.l_window": { en: "🕑 Free to work: {window}", es: "🕑 Libre para trabajar: {window}", pap: "🕑 Liber pa traha: {window}" },
  "dj.s_invited": { en: "New Hasi Direct job for you. Can you do it?", es: "Nuevo trabajo de Hasi Direct para ti. Puedes hacerlo?", pap: "Trabou nobo di Hasi Direct pa bo. Bo por haci e?" },
  "dj.s_accepted": { en: "You accepted this job. Tap *Start job* when you begin.", es: "Aceptaste este trabajo. Toca *Empezar trabajo* cuando comiences.", pap: "Bo a acepta e trabou aki. Primi *Cuminsa trabou* ora bo cuminsa." },
  "dj.s_in_progress": { en: "You are working on this job. When it is done, tap *Mark job done*.", es: "Estás trabajando en esto. Cuando termines, toca *Trabajo terminado*.", pap: "Bo ta traha riba e trabou aki. Ora bo caba, primi *Trabou ta cla*." },
  "dj.s_changes": { en: "{org} asks for a change before approving:\n“{notes}”\n\nFix it and send it again.", es: "{org} pide un cambio antes de aprobar:\n“{notes}”\n\nCorrígelo y envíalo otra vez.", pap: "{org} ta pidi un cambio prome cu nan aproba:\n“{notes}”\n\nDrecha esaki y manda e atrobe." },
  "dj.s_rejected": { en: "The finished job was not approved:\n“{notes}”\n\nFix it and send it again.", es: "El trabajo terminado no fue aprobado:\n“{notes}”\n\nCorrígelo y envíalo otra vez.", pap: "E trabou no a wordo aproba:\n“{notes}”\n\nDrecha esaki y manda e atrobe." },
  "dj.s_review": { en: "Sent for review. Nothing to do right now.", es: "Enviado para revisión. No tienes que hacer nada ahora.", pap: "Nos a manda e pa revision. Awor bo no mester haci nada." },
  "dj.s_approved": { en: "Approved ✓", es: "Aprobado ✓", pap: "Aproba ✓" },
  "dj.s_closed": { en: "This job is closed.", es: "Este trabajo está cerrado.", pap: "E trabou aki ta cera." },
  "dj.b_accept": { en: "Accept", es: "Aceptar", pap: "Acepta" },
  "dj.b_decline": { en: "Decline", es: "Rechazar", pap: "Rechasa" },
  "dj.b_start": { en: "Start job", es: "Empezar trabajo", pap: "Cuminsa trabou" },
  "dj.b_done": { en: "Mark job done", es: "Trabajo terminado", pap: "Trabou ta cla" },
  "dj.b_photos": { en: "Add photos", es: "Agregar fotos", pap: "Agrega foto" },
  "dj.b_problem": { en: "Report problem", es: "Reportar problema", pap: "Reporta problema" },
  "dj.b_fix": { en: "Fix it", es: "Corregir", pap: "Drecha" },
  "dj.b_thats_all": { en: "That's all", es: "Eso es todo", pap: "Esey ta tur" },
  "dj.b_continue": { en: "Continue", es: "Continuar", pap: "Sigui" },
  "dj.b_no_materials": { en: "No materials", es: "Sin materiales", pap: "Sin material" },
  "dj.b_receipt": { en: "Add receipt", es: "Agregar recibo", pap: "Agrega recibo" },
  "dj.b_send": { en: "Send", es: "Enviar", pap: "Manda" },
  "dj.b_change": { en: "Change", es: "Cambiar", pap: "Cambia" },
  "dj.decline_ask": { en: "Why can't you do {number}? Tap one, or write the reason.", es: "Por qué no puedes hacer {number}? Toca una opción o escribe el motivo.", pap: "Pakico bo no por haci {number}? Primi un opcion of skirbi e motibo." },
  "dj.r_busy": { en: "Too busy", es: "Sin tiempo", pap: "No tin tempo" },
  "dj.r_far": { en: "Too far", es: "Muy lejos", pap: "Demasiado leu" },
  "dj.r_other": { en: "Other reason", es: "Otro motivo", pap: "Otro motibo" },
  "dj.reason_ask": { en: "Write the reason in one message.", es: "Escribe el motivo en un solo mensaje.", pap: "Skirbi e motibo den un mensahe so." },
  "dj.declined": { en: "OK, {number} is declined. Thank you for answering.", es: "Listo, no tomas {number}. Gracias por responder.", pap: "Ta bon, bo no ta tuma {number}. Danki pa bo contesta." },
  "dj.started": { en: "✓ {number} started. Send photos while you work. When it is done, tap *Mark job done*.", es: "✓ {number} empezado. Envía fotos mientras trabajas. Cuando termines, toca *Trabajo terminado*.", pap: "✓ {number} a cuminsa. Manda foto mientras bo ta traha. Ora bo caba, primi *Trabou ta cla*." },
  "dj.photos_ask": { en: "Send the photos of {number} now, one or more. Tap *That's all* when you finish.", es: "Envía ahora las fotos de {number}, una o más. Toca *Eso es todo* cuando termines.", pap: "Manda e fotonan di {number} awor, un of mas. Primi *Esey ta tur* ora bo caba." },
  "dj.photo_saved": { en: "✓ Photo saved for {number}. Send more, or tap the button.", es: "✓ Foto guardada para {number}. Envía más o toca el botón.", pap: "✓ Foto warda pa {number}. Manda mas, of primi e boton." },
  "dj.photos_done": { en: "{n} photos saved for {number}.", es: "{n} fotos guardadas para {number}.", pap: "{n} foto warda pa {number}." },
  "dj.photo_done_1": { en: "1 photo saved for {number}.", es: "1 foto guardada para {number}.", pap: "1 foto warda pa {number}." },
  "dj.photo_failed": { en: "That file could not be saved. Please send it again.", es: "No se pudo guardar ese archivo. Envíalo otra vez.", pap: "Nos no por a warda esaki. Por fabor, manda e atrobe." },
  "dj.photo_note": { en: "Photo sent on WhatsApp", es: "Foto enviada por WhatsApp", pap: "Foto manda via WhatsApp" },
  "dj.need_photo": { en: "{number}: send at least one photo of the finished work.", es: "{number}: envía al menos una foto del trabajo terminado.", pap: "{number}: manda por lo menos un foto di e trabou cla." },
  "dj.done_photo_have_1": { en: "{number}: you have 1 photo saved. Send more now, or tap *Continue*.", es: "{number}: tienes 1 foto guardada. Envía más ahora o toca *Continuar*.", pap: "{number}: bo tin 1 foto warda. Manda mas awor, of primi *Sigui*." },
  "dj.done_photos_have": { en: "{number}: you have {n} photos saved. Send more now, or tap *Continue*.", es: "{number}: tienes {n} fotos guardadas. Envía más ahora o toca *Continuar*.", pap: "{number}: bo tin {n} foto warda. Manda mas awor, of primi *Sigui*." },
  "dj.desc_ask": { en: "What did you do? Write it in one message. Example: “Replaced the kitchen tap and checked that nothing leaks.”", es: "Qué hiciste? Escríbelo en un solo mensaje. Ejemplo: “Cambié la llave de la cocina y revisé que no gotee.”", pap: "Kico bo a haci? Skirbi e den un mensahe so. Por ehempel: “Mi a cambia e cranchi di cushina y a mira cu nada no ta lek.”" },
  "dj.desc_short": { en: "Please write a bit more: what you repaired or replaced (at least 6 words).", es: "Escribe un poco más: qué reparaste o cambiaste (mínimo 6 palabras).", pap: "Skirbi un poco mas: kico bo a drecha of cambia (minimo 6 palabra)." },
  "dj.materials_ask": { en: "Did you buy materials for this job?", es: "Compraste materiales para este trabajo?", pap: "Bo a cumpra material pa e trabou aki?" },
  "dj.receipt_ask": { en: "Send a photo of the receipt.", es: "Envía una foto del recibo.", pap: "Manda un foto di e recibo." },
  "dj.receipt_amount": { en: "What is the total on this receipt? Write the amount in florins, for example 45.", es: "Cuál es el total de este recibo? Escribe el monto en florines, por ejemplo 45.", pap: "Cuanto ta e total di e recibo aki? Skirbi e suma na florin, por ehempel 45." },
  "dj.receipt_saved": { en: "✓ Receipt saved ({amount}). Another receipt?", es: "✓ Recibo guardado ({amount}). Otro recibo?", pap: "✓ Recibo warda ({amount}). Un otro recibo?" },
  "dj.sum_receipts": { en: "{n} receipt(s), {amount}", es: "{n} recibo(s), {amount}", pap: "{n} recibo, {amount}" },
  "dj.sum_no_materials": { en: "none", es: "ninguno", pap: "nada" },
  "dj.summary": { en: "Check before sending {number}:\n• Photos: {photos}\n• Work: {desc}\n• Price: {price}\n• Materials: {materials}", es: "Revisa antes de enviar {number}:\n• Fotos: {photos}\n• Trabajo: {desc}\n• Precio: {price}\n• Materiales: {materials}", pap: "Revisa prome cu bo manda {number}:\n• Foto: {photos}\n• Trabou: {desc}\n• Prijs: {price}\n• Material: {materials}" },
  "dj.sent": { en: "✓ {number} sent for review. You get a message when it is approved.", es: "✓ {number} enviado para revisión. Te avisamos cuando esté aprobado.", pap: "✓ {number} a wordo manda pa revision. Nos ta avisa bo ora e ta aproba." },
  "dj.problem_ask": { en: "What is the problem with {number}? Write it in one message. The Hasi team reads it.", es: "Cuál es el problema con {number}? Escríbelo en un solo mensaje. El equipo de Hasi lo lee.", pap: "Kico ta e problema cu {number}? Skirbi e den un mensahe so. E ekipo di Hasi ta lesa esaki." },
  "dj.problem_sent_case": { en: "✓ Your message about {number} went to {org}. Their answer comes here.", es: "✓ Tu mensaje sobre {number} llegó a {org}. Su respuesta llega aquí.", pap: "✓ Bo mensahe tocante {number} a yega na {org}. Nan contesta ta yega aki." },
  "dj.problem_sent": { en: "✓ The Hasi team got your message about {number}. They answer here.", es: "✓ El equipo de Hasi recibió tu mensaje sobre {number}. Te responden aquí.", pap: "✓ E ekipo di Hasi a ricibi bo mensahe tocante {number}. Nan ta contesta bo aki." },
  "dj.failed": { en: "That did not work{reason}.\nYou can also do it here: {link}", es: "No funcionó{reason}.\nTambién puedes hacerlo aquí: {link}", pap: "E no a bai{reason}.\nBo por haci e aki tambe: {link}" },
  "dj.price_bad": { en: "Write only an amount from 1 to 100,000, for example 150.", es: "Escribe solo un monto de 1 a 100.000, por ejemplo 150.", pap: "Skirbi solamente un suma di 1 te 100.000, por ehempel 150." },
  "dj.price_ask": { en: "{number}: what is your price for the work, in florins? Write only the amount, for example 150. Materials come next.", es: "{number}: cuál es tu precio por el trabajo, en florines? Escribe solo el monto, por ejemplo 150. Los materiales van después.", pap: "{number}: cuanto ta bo prijs pa e trabou, na florin? Skirbi solamente e suma, por ehempel 150. Material ta bin despues." },
  "dj.photos_again": { en: "{number}: sorry, the photos you sent earlier were not saved. Please send them again.", es: "{number}: lo sentimos, las fotos que enviaste antes no se guardaron. Envíalas otra vez, por favor.", pap: "{number}: sorry, e fotonan cu bo a manda prome no a keda warda. Por fabor, manda nan atrobe." },
  "dj.pending_dropped": { en: "The photos for {number} were not saved, because you went to another job before sending it. When you finish {number}, send them again.", es: "Las fotos de {number} no se guardaron, porque pasaste a otro trabajo antes de enviarlo. Cuando termines {number}, envíalas otra vez.", pap: "E fotonan di {number} no a keda warda, pasobra bo a bai na otro trabou prome cu bo a manda e. Ora bo caba {number}, manda nan atrobe." },
  "dj.not_found": { en: "That job is not open for you anymore.", es: "Ese trabajo ya no está abierto para ti.", pap: "E trabou ey no ta habri pa bo mas." },
  "dj.type_please": { en: "Please write it as a text message.", es: "Escríbelo como mensaje de texto.", pap: "Por fabor, skirbi e den un mensahe di texto." },
  // Calls with Lucha (Lucha ↔ Hasi slice E). New Papiamento below is flagged for Hasi Design to check.
  "dj.b_call": { en: "📞 Call Lucha", es: "📞 Llamar a Lucha", pap: "📞 Yama Lucha" },
  "dj.problem_ask_call": {
    en: "What is the problem with {number}? Write it in one message, or tap *Call Lucha* to talk to Lucha now.",
    es: "Cuál es el problema con {number}? Escríbelo en un solo mensaje, o toca *Llamar a Lucha* para hablar con Lucha ahora.",
    pap: "Kico ta e problema cu {number}? Skirbi e den un mensahe so, of primi *Yama Lucha* pa papia cu Lucha awor.",
  },
  "dj.calling": { en: "📞 Lucha is calling you now about {number}. Please answer your phone.", es: "📞 Lucha te está llamando ahora por {number}. Contesta el teléfono, por favor.", pap: "📞 Lucha ta yama bo awor tocante {number}. Por fabor, contesta bo telefon." },
  "dj.call_back": { en: "Lucha's team cannot take your call right now. They will call you back about {number}.", es: "El equipo de Lucha no puede atender tu llamada ahora. Te devolverán la llamada por {number}.", pap: "E ekipo di Lucha no por atende bo yamada awor. Nan ta yama bo atrobe tocante {number}." },
  "dj.call_limit": { en: "Lucha cannot take more calls about {number} this hour. Please write here instead.", es: "Lucha no puede recibir más llamadas por {number} en esta hora. Escribe aquí, por favor.", pap: "Lucha no por tuma mas yamada tocante {number} den e ora aki. Por fabor, skirbi aki." },
  "dj.call_failed": { en: "The call could not be started. Please write here, or try again in a moment.", es: "No se pudo iniciar la llamada. Escribe aquí o inténtalo de nuevo en un momento.", pap: "Nos no por a cuminsa e yamada. Por fabor, skirbi aki, of purba atrobe den un rato." },
  "dj.call_unverified": { en: "Lucha calls only a confirmed WhatsApp number. Confirm yours in the provider portal first: {link}", es: "Lucha solo llama a un número de WhatsApp confirmado. Confirma el tuyo primero en el portal de proveedores: {link}", pap: "Lucha ta yama solamente un number di WhatsApp confirma. Confirma bo number prome den e portal di proveedor: {link}" },
  "dj.night_taken": { en: "{number}: thank you. Someone else already took this job.", es: "{number}: gracias. Otra persona ya tomó este trabajo.", pap: "{number}: danki. Otro hende a tuma e trabou aki caba." },
  "prov.night_on": {
    en: "🌙 Night calls are ON. Between 17:00 and 08:00 Lucha's number may call you about an urgent job. Press 1 on the call to take it, 2 if you can't. Write *night calls off* to stop them.",
    es: "🌙 Llamadas de noche ACTIVADAS. Entre las 17:00 y las 08:00 el número de Lucha puede llamarte por un trabajo urgente. Marca 1 en la llamada para tomarlo, 2 si no puedes. Escribe *llamadas de noche no* para pararlas.",
    pap: "🌙 Yamada di anochi ta ACTIVA. Entre 17:00 y 08:00 e telefon di Lucha por yama bo pa un trabou urgente. Primi 1 den e yamada pa tuma e trabou, 2 si bo no por. Skirbi *yamada di anochi no* pa para nan.",
  },
  "prov.night_off": { en: "Night calls are OFF. You still get new jobs here on WhatsApp.", es: "Llamadas de noche DESACTIVADAS. Sigues recibiendo trabajos nuevos aquí por WhatsApp.", pap: "Yamada di anochi ta PARA. Bo ta sigui ricibi trabou nobo aki via WhatsApp." },
  "prov.night_unverified": { en: "Your WhatsApp number is not confirmed yet, so night calls cannot reach you. Confirm it in the provider portal: {link}", es: "Tu número de WhatsApp aún no está confirmado, así que las llamadas de noche no te llegan. Confírmalo en el portal de proveedores: {link}", pap: "Bo number di WhatsApp no ta confirma ainda. Yamada di anochi ta yega solamente na un number confirma. Confirma e den e portal di proveedor: {link}" },
  "job.failed": { en: "Sorry, that didn't work ({reason}). You can also do it in the provider portal: {link}", es: "Lo siento, no funcionó ({reason}). También puedes hacerlo en el portal de proveedores: {link}" },
  "job.not_yours": { en: "That job isn't available here anymore.", es: "Ese trabajo ya no está disponible aquí." },
  "appt.proposed": {
    en: "Hasi Aruba · {ref}\n{provider} can visit on *{when}*. Does that work for you?",
    es: "Hasi Aruba · {ref}\n{provider} puede ir el *{when}*. Te queda bien?",
  },
  "appt.btn_ok": { en: "Confirm visit", es: "Confirmar visita" },
  "appt.btn_change": { en: "Another time", es: "Otro horario" },
  "appt.confirmed": { en: "✅ Visit confirmed for {when}. We'll remind you before.", es: "✅ Visita confirmada para el {when}. Te lo recordaremos antes." },
  "appt.ask_change": { en: "Which days or times suit you better? Type it and we'll pass it on.", es: "Qué días u horarios te convienen más? Escríbelo y se lo pasamos." },
  "appt.change_sent": { en: "✅ Sent. {provider} will propose a new time here.", es: "✅ Enviado. {provider} te propondrá un nuevo horario aquí." },
  "done.ask": {
    en: "Hasi Aruba · {ref}\n{provider} marked the job as done for AWG {price}. Is that what you paid?",
    es: "Hasi Aruba · {ref}\n{provider} marcó el trabajo como terminado por AWG {price}. Es lo que pagaste?",
  },
  "done.btn_ok": { en: "Paid AWG {price}", es: "Pagué AWG {price}" },
  "done.btn_amount": { en: "Other amount", es: "Otro monto" },
  "done.btn_issue": { en: "There's a problem", es: "Hay un problema" },
  "done.ask_amount": { en: "How much did you pay in total, in AWG?", es: "Cuánto pagaste en total, en AWG?" },
  "done.ask_issue": { en: "Sorry about that. What went wrong? Type it here and the Hasi team will look into it.", es: "Lo sentimos. Qué salió mal? Escríbelo aquí y el equipo de Hasi lo revisará." },
  "done.thanks": { en: "✅ Thank you! Job {ref} is complete.", es: "✅ Gracias. El trabajo {ref} está completo." },
  "done.issue_sent": { en: "Thanks for telling us. The Hasi team has the details and will contact you here.", es: "Gracias por avisarnos. El equipo de Hasi tiene los detalles y te contactará aquí." },

  // ── Monthly statement (providers) ───────────────────────────────────────────
  "st.ready": {
    en: "Hasi Aruba · Fee statement {number}\nPeriod {period}\n*Total due: AWG {total}*\nPay here: {payUrl}\nTap *I've paid* once it's done and we'll confirm.",
    es: "Hasi Aruba · Estado de cuenta {number}\nPeríodo {period}\n*Total a pagar: AWG {total}*\nPaga aquí: {payUrl}\nToca *Ya pagué* cuando lo hayas hecho y lo confirmaremos.",
  },
  "st.btn_paid": { en: "I've paid", es: "Ya pagué" },
  "st.paid_thanks": { en: "✅ Thanks! Hasi will check the payment and confirm here.", es: "✅ ¡Gracias! Hasi revisará el pago y lo confirmará aquí." },
  "st.already_paid": { en: "Statement {number} is already marked as paid. Thank you!", es: "El estado de cuenta {number} ya está pagado. ¡Gracias!" },

  // ── Linking a website request ───────────────────────────────────────────────
  "link.done": {
    en: "✅ Linked! Updates for request {requestNumber} now come here: quotes, messages from your provider and visit times.\n\nHasi Aruba is Sync Technologies' home-repair service. Type *menu* anytime.",
    es: "✅ ¡Vinculado! Las novedades de la solicitud {requestNumber} ahora llegan aquí: cotizaciones, mensajes del proveedor y horarios de visita.\n\nHasi Aruba es el servicio de reparaciones del hogar de Sync Technologies. Escribe *menú* cuando quieras.",
  },
  "link.bad": {
    en: "Sorry, that link code doesn't match a request. On your request's status page, tap *Get updates on WhatsApp* again and send the message without changing it.",
    es: "Lo siento, ese código no coincide con ninguna solicitud. En la página de estado de tu solicitud, toca *Recibir novedades por WhatsApp* otra vez y envía el mensaje sin cambiarlo.",
  },
  "done.already": { en: "Job {ref} is already confirmed. Thank you!", es: "El trabajo {ref} ya está confirmado. ¡Gracias!" },

  // ── My requests / help / fallbacks ──────────────────────────────────────────
  // "Do I have to wait?", "Who will help me?": where the request stands, per stage.
  "where.finding": {
    en: "{ref}: we're asking repair people for prices. You don't need to do anything. When a price comes in, it arrives here and you choose.",
    es: "{ref}: estamos pidiendo precios a técnicos. No tienes que hacer nada. Cuando llegue un precio, te llega aquí y tú eliges.",
    pap: "{ref}: nos ta pidi tecniconan un prijs. Bo no mester haci nada. Ora un prijs yega, nos ta manda bo e aki y bo ta scoge.",
  },
  "where.prices": {
    en: "{ref}: your prices are ready. Tap *See prices* to compare and choose.",
    es: "{ref}: tus precios están listos. Toca *Ver precios* para comparar y elegir.",
    pap: "{ref}: bo prijsnan ta cla. Primi *Mira prijs* pa compara y scoge.",
  },
  "where.btn_prices": {
    en: "See prices",
    es: "Ver precios",
    pap: "Mira prijs",
  },
  "where.chosen": {
    en: "{ref}: {provider} will do the job and will agree a time with you here.",
    es: "{ref}: {provider} hará el trabajo y acordará una hora contigo por aquí.",
    pap: "{ref}: {provider} lo haci e trabou. E ta bisa bo aki ki dia y ora e por bin.",
  },
  "where.final_price": {
    en: "{ref}: {provider} has seen the job and is preparing the final price.",
    es: "{ref}: {provider} ya vio el trabajo y está preparando el precio final.",
    pap: "{ref}: {provider} a mira e trabou caba y ta prepara e prijs final.",
  },
  "where.working": {
    en: "{ref}: {provider} is working on it. Write here if you need anything.",
    es: "{ref}: {provider} está trabajando en ello. Escribe aquí si necesitas algo.",
    pap: "{ref}: {provider} ta traha riba e trabou. Skirbi aki si bo mester algo.",
  },
  "where.confirm": {
    en: "{ref}: {provider} says the job is done. Tap *Confirm* to tell us how it went.",
    es: "{ref}: {provider} dice que el trabajo está terminado. Toca *Confirmar* para contarnos cómo quedó.",
    pap: "{ref}: {provider} ta bisa cu e trabou ta cla. Primi *Confirma* pa bisa nos con e tabata.",
  },
  "where.btn_confirm": {
    en: "Confirm",
    es: "Confirmar",
    pap: "Confirma",
  },
  "where.issue": {
    en: "{ref}: the Hasi team is looking into the problem and will contact you here.",
    es: "{ref}: el equipo de Hasi está revisando el problema y te contactará por aquí.",
    pap: "{ref}: e ekipo di Hasi ta mira e problema y lo contacta bo aki.",
  },
  "where.your_provider": {
    en: "your provider",
    es: "tu proveedor",
    pap: "bo proveedor",
  },
  "where.link": {
    en: "Follow it: {link}",
    es: "Síguela: {link}",
    pap: "Mira con e ta bayendo: {link}",
  },
  // Customer account = this WhatsApp number.
  "account.link": {
    en: "Your Hasi account is this WhatsApp number. Open it on the website here:\n{link}\n\nThe link works once, for 15 minutes. Don't share it.",
    es: "Tu cuenta de Hasi es este número de WhatsApp. Ábrela en la web aquí:\n{link}\n\nEl enlace funciona una vez, por 15 minutos. No lo compartas.",
    pap: "Bo cuenta di Hasi ta e number di WhatsApp aki. Habri bo cuenta aki:\n{link}\n\nE link ta traha un biaha so, pa 15 minuut. No comparti e cu ningun hende.",
  },
  "account.connected": {
    en: "✓ This WhatsApp number is now connected to your Hasi account. All your requests and messages are in one place now.",
    es: "✓ Este número de WhatsApp ya está conectado a tu cuenta de Hasi. Ahora todas tus solicitudes y mensajes están en un solo lugar.",
    pap: "✓ E number di WhatsApp aki ta conecta awor cu bo cuenta di Hasi. Awor tur bo trabounan y mensahenan ta hunto den un luga.",
  },
  "account.connect_bad": {
    en: "That code doesn't work or has expired. Open your account on the website and tap *Connect WhatsApp* again.",
    es: "Ese código no funciona o ya venció. Abre tu cuenta en la web y toca *Conectar WhatsApp* otra vez.",
    pap: "E codigo ey no ta traha, of e a vence caba. Habri bo cuenta riba e pagina di Hasi y primi atrobe e *boton di WhatsApp*.",
  },
  "prov.verify_ok": {
    en: "✓ Done. This WhatsApp number is now verified for your Hasi provider account.",
    es: "✓ Listo. Este número de WhatsApp quedó verificado para tu cuenta de proveedor de Hasi.",
    pap: "✓ Cla. E number di WhatsApp aki ta verifica awor pa bo cuenta di proveedor di Hasi.",
  },
  "prov.verify_bad": {
    en: "That code doesn't work or has expired. Get a new code on your profile in the provider portal and send it again.",
    es: "Ese código no funciona o ya venció. Pide un código nuevo en tu perfil del portal de proveedores y envíalo otra vez.",
    pap: "E codigo ey no ta traha, of e a vence caba. Pidi un codigo nobo riba bo perfil den e portal di proveedor y manda e atrobe.",
  },
  "prov.verify_mismatch": {
    en: "This code is for a provider account with a different WhatsApp number. First put this number on your profile in the provider portal, then get a new code.",
    es: "Este código es de una cuenta de proveedor con otro número de WhatsApp. Primero pon este número en tu perfil del portal de proveedores y luego pide un código nuevo.",
    pap: "E codigo aki ta pa un cuenta di proveedor cu otro number di WhatsApp. Prome pone e number aki riba bo perfil den e portal di proveedor, y despues pidi un codigo nobo.",
  },
  "prov.verify_in_use": {
    en: "This WhatsApp number is already verified for another provider account. Write to support@hasiaruba.com and we'll help.",
    es: "Este número de WhatsApp ya está verificado para otra cuenta de proveedor. Escribe a support@hasiaruba.com y te ayudamos.",
    pap: "E number di WhatsApp aki ta verifica caba pa otro cuenta di proveedor. Skirbi na support@hasiaruba.com y nos ta yuda bo.",
  },
  "account.connect_in_use": {
    en: "This WhatsApp number already belongs to another Hasi account. Write to support@hasiaruba.com and we'll help.",
    es: "Este número de WhatsApp ya pertenece a otra cuenta de Hasi. Escribe a support@hasiaruba.com y te ayudamos.",
    pap: "E number di WhatsApp aki ta di otro cuenta di Hasi caba. Skirbi na support@hasiaruba.com y nos ta yuda bo.",
  },
  "mine.none": { en: "You have no open requests with this number yet.", es: "Aún no tienes solicitudes abiertas con este número." },
  "mine.list": { en: "Your requests:\n{lines}", es: "Tus solicitudes:\n{lines}" },
  "help.body": {
    en: "Tell us what needs fixing and we'll pass it to local repair people. For any other question, write to support@hasiaruba.com.",
    es: "Cuéntanos qué hay que arreglar y se lo pasamos a técnicos de Aruba. Para otra pregunta, escribe a support@hasiaruba.com.",
  },
  "help.in_intake": {
    en: "Sure. First finish this request: it's only a few steps. Once it's sent, the Hasi team sees it and you can write to us right here.",
    es: "Claro. Primero termina esta solicitud: son solo unos pasos. Al enviarla, el equipo de Hasi la ve y puedes escribirnos aquí mismo.",
    pap: "Cla. Prome termina e trabou aki: ta solamente un par di paso. Ora bo manda e, e ekipo di Hasi ta mira e y bo por skirbi nos aki mes.",
  },
  "help.ask_message": {
    en: "Type your question and send it. It goes to the Hasi team in your request's chat, and their answer comes back here.",
    es: "Escribe tu pregunta y envíala. Llega al equipo de Hasi en el chat de tu solicitud y su respuesta te llega aquí.",
  },
  "fallback.thanks": { en: "You're welcome! 🙂", es: "¡Con gusto! 🙂" },
  "fallback.not_understood": {
    en: "Sorry, I didn't catch that. Tap one of the buttons, or type *menu* to start over.",
    es: "Perdón, no entendí. Toca uno de los botones o escribe *menú* para empezar de nuevo.",
  },
  "fallback.unsupported": {
    en: "Sorry, I can't read that here. Please type your message, or send a photo or a voice message.",
    es: "Lo siento, eso no lo puedo leer aquí. Escribe tu mensaje, o manda una foto o un mensaje de voz.",
  },
} satisfies Record<string, Entry>;

/**
 * Spanish for notification titles that are English-only today and reach WhatsApp as {title}
 * (update.generic, prov.update) or as template variables (hasi_update {{1}},
 * hasi_request_update {{2}}). Keyed by the exact English title in the API code.
 * Template-safe: no new line, no full stop at the end. The code's lookup ignores case.
 */
export const TITLES_ES: Record<string, string> = {
  "You've been selected! 🎉": "¡Te eligieron! 🎉",
  "Inspection completed": "Inspección terminada",
  "Inspection scheduled! 📅": "¡Inspección agendada! 📅",
  "Visit reminder": "Recordatorio de visita",
  "Appointment tomorrow": "Visita mañana",
  "Appointment confirmed": "Visita confirmada",
  "Different time requested": "Piden otro horario",
  "Please confirm work completion": "Confirma que el trabajo está terminado",
  "Completion submitted": "Trabajo marcado como terminado",
  "Completion approved": "Trabajo confirmado",
  "Completion rejected": "Trabajo no aprobado",
  "Completion changes requested": "Piden cambios en el cierre",
  "On-call response received": "Respuesta de guardia recibida",
  "New provider estimate": "Nueva estimación de un proveedor",
  "New option available": "Nueva opción disponible",
  "New opportunity": "Nueva oportunidad",
  "Job summary": "Resumen del trabajo",
  "Job details updated": "Detalles del trabajo actualizados",
  "Official quotation requested": "Piden una cotización oficial",
  "You have been added to a conversation": "Te agregaron a una conversación",
  // Hasi Direct and other provider titles (added after Hasi Check's review of 2e5cd6c)
  "New Hasi Direct Assignment": "Nueva asignación de Hasi Direct",
  "Assignment Cancelled": "Asignación cancelada",
  "Labour Price Increase Approved": "Aumento del precio de mano de obra aprobado",
  "Labour Price Request Declined": "Solicitud de precio de mano de obra rechazada",
  "Labour Price Request — Clarification Needed": "Precio de mano de obra: se necesita una aclaración",
  "Completion Review Reopened": "Se reabrió la revisión del trabajo terminado",
  "Changes Requested": "Cambios solicitados",
  "Due date approaching": "Se acerca la fecha límite",
  "Fecha límite próxima": "Se acerca la fecha límite",
  // Reminders for Direct jobs (lib/directNudges.ts)
  "Direct job waiting for your answer": "Un trabajo Direct espera tu respuesta",
  "Direct job due: time to start": "Es hora de empezar tu trabajo Direct",
  "Direct job due today": "Tu trabajo Direct vence hoy",
  "Direct job is overdue": "Tu trabajo Direct está atrasado",
  "Direct jobs need you": "Tus trabajos Direct te necesitan",
  "Changes still needed": "Todavía faltan cambios",
  "Property Access Shared": "Te compartieron el acceso a la propiedad",
  "📬 Direct booking request": "📬 Solicitud directa",
  // Titles chosen at runtime (provider.ts on-call response, autoPublish.ts first response)
  "A provider is available! 🔔": "¡Hay un proveedor disponible! 🔔",
  "New provider response": "Nueva respuesta de un proveedor",
  "New quote available": "Nueva cotización disponible",
  "Inspection offer available": "Nueva oferta de inspección",
  // WhatsApp link messages (customers without email)
  "A question about your job": "Una pregunta sobre tu trabajo",
  "How did it go?": "Qué tal salió?",
  // Unanswered public requests (lib/publicRequestFollowUp.ts)
  "We're asking more providers": "Estamos buscando más proveedores",
  "Your request was closed": "Cerramos tu solicitud",
  // "Not yet" / an issue sent back (lib/publicCompletion.ts)
  "The customer says the work is not finished": "El cliente dice que el trabajo no está terminado",
  // Hands-off invoices: missing details (lib/orgHandsOffInvoicing.ts)
  "Add your invoice details": "Agrega tus datos de factura",
  "Add your email address": "Agrega tu correo electrónico",
  // Lucha did not approve entry for the provider's time (lib/orgStaffDecisions.ts)
  "Choose another visit time": "Propón otro horario de visita",
};

/**
 * Short list-row titles per category (WhatsApp row title max 24). Keyed by service_categories.id.
 * Use these as the row title and the full database name as the row description.
 * A category not listed here (e.g. newly re-enabled by an admin): database name, cut to 24.
 */
export const CATEGORY_LIST_NAMES: Record<string, { en: string; es: string; pap?: string }> = {
  // The nine active categories (17 Nov 2026, lib/serviceCategories.ts).
  "cat-000": { en: "Handyman & maintenance", es: "Arreglos y mantenimiento" },
  "cat-001": { en: "Plumbing", es: "Plomería" },
  "cat-002": { en: "Electrical", es: "Electricidad" },
  "cat-003": { en: "Air conditioning", es: "Aire acondicionado" },
  "cat-012": { en: "Appliances", es: "Electrodomésticos" },
  "cat-009": { en: "Pool & garden", es: "Piscina y jardín" },
  "cat-010": { en: "Cleaning", es: "Limpieza" },
  "cat-016": { en: "Pest control", es: "Control de plagas" },
  "cat-015": { en: "Roofing", es: "Techos" },
  // Merged (inactive) categories, still named on their old requests.
  "cat-004": { en: "Painting", es: "Pintura" },
  "cat-005": { en: "Tiling & flooring", es: "Azulejos y pisos" },
  "cat-006": { en: "Carpentry", es: "Carpintería" },
  "cat-007": { en: "Masonry & construction", es: "Albañilería y obra" },
  "cat-008": { en: "Garden & landscaping", es: "Jardinería y paisajismo" },
  "cat-014": { en: "Security systems", es: "Sistemas de seguridad" },
  "cat-011": { en: "Moving & hauling", es: "Mudanzas y transporte" },
  "cat-013": { en: "Home electronics", es: "Electrónica del hogar" },
  "cat-099": { en: "Other property work", es: "Otro mantenimiento" },
};

/** A notification title in the person's language, without a trailing full stop (template-safe). */
/** Papiamento notification titles, same keys as TITLES_ES (Hasi Design, messages.pap.ts). */
export const TITLES_PAP: Record<string, string> = TITLES_PAP_COPY;

export function titleFor(lang: Lang, title: string): string {
  let s = title;
  if (lang === "es" || lang === "pap") {
    const table = lang === "es" ? TITLES_ES : TITLES_PAP;
    const key = Object.keys(table).find((k) => k.toLowerCase() === title.trim().toLowerCase());
    // No translation yet for this title: a neutral title in their language instead of English.
    s = key ? table[key] : lang === "es" ? "Novedad de Hasi" : TITLE_FALLBACK_PAP;
  }
  return s.replace(/[.\s]+$/, "");
}

/** Notification bodies are English-only in the API: Spanish and Papiamento contacts get title and link only. */
export function bodyFor(lang: Lang, body: string): string {
  return lang === "en" ? body : "";
}

/** Short category name for a list row or summary, in the person's language. */
export function categoryShortName(lang: Lang, id: string, nameEn: string, nameEs: string): string {
  const short = CATEGORY_LIST_NAMES[id];
  if (lang === "pap") return CATEGORY_LIST_NAMES_PAP[id] ?? short?.pap ?? short?.en ?? nameEn;
  return short?.[lang] ?? (lang === "es" ? nameEs : nameEn);
}


/**
 * A date (and time) in the person's language. Node has no Papiamento locale, so Papiamento is
 * built by hand from Hasi Design's names: "dialuna 16 nov, 10:00" (weekday when asked, day, month, 24-hour time).
 */
export function fmtDate(lang: Lang, d: Date, opts: Intl.DateTimeFormatOptions): string {
  if (lang !== "pap") return d.toLocaleString(lang === "es" ? "es-ES" : "en-US", opts);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: opts.timeZone, weekday: "short", day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map((p) => [p.type, p.value]));
  const weekday = PAP_WEEKDAYS[["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts["weekday"] ?? "")] ?? "";
  const month = PAP_MONTHS[Number(parts["month"]) - 1] ?? "";
  let s = opts.month || opts.day ? `${Number(parts["day"])} ${opts.month === "long" ? month : month.slice(0, 3)}` : "";
  if (opts.weekday && weekday) s = `${weekday} ${s}`.trim();
  if (opts.year) s += ` ${parts["year"]}`;
  if (opts.hour) s += `${s ? ", " : ""}${parts["hour"]}:${parts["minute"]}`;
  return s;
}

/** Database names (categories, areas): Spanish column for Spanish, English otherwise. */
export function dbName(lang: Lang, nameEn: string | null | undefined, nameEs: string | null | undefined): string {
  return (lang === "es" ? nameEs : nameEn) ?? nameEn ?? "";
}

/** Remove the empty lines left by an empty placeholder. */
export function tidy(text: string): string {
  return text.replace(/\n[ \t]*(?=\n)/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

export type MessageKey = keyof typeof MESSAGES;

export function t(lang: Lang, key: MessageKey, vars: Record<string, string | number> = {}): string {
  const entry = MESSAGES[key] as Entry;
  // Hasi Design's newest wording wins (messages.pap.ts); "media.unsupported" is their name for fallback.unsupported.
  const fresh = NEW_MESSAGES[key === "fallback.unsupported" ? "media.unsupported" : key];
  let s = (lang === "pap" ? MESSAGES_PAP[key] ?? fresh?.pap ?? entry.pap : fresh?.[lang] ?? entry[lang]) ?? entry.en;
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** The language of the words in a first message, when it is clear. Papiamento is checked first. */
export function guessLang(text: string): Lang | null {
  const s = text.toLowerCase();
  if (/\b(bon dia|bon tardi|bon nochi|danki|kico|kiko|awa|mi tin|mi ta|mi ke|mi mester|kiko|unda|kon ta|por fabor|yuda|ta core|ta kore|kibra|kapot|bo por|no ta|ta traha|mi tin un)\b/.test(s)) return "pap";
  if (/\b(hola|buenos|buenas|necesito|ayuda|gracias|quiero|por favor|aire|plomero|electricista)\b/.test(s)) return "es";
  if (/\b(hi|hello|hey|need|help|please|thanks|good (morning|afternoon|evening))\b/.test(s)) return "en";
  return null;
}
