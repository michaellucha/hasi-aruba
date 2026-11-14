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
  "intake.added_to_description": { en: "Added to your description. Send photos or tap Done.", es: "Agregado a tu descripción. Envía fotos o toca Listo." },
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

  // ── Providers ───────────────────────────────────────────────────────────────
  "prov.menu": {
    en: "Hasi Aruba · Providers 🔧\nHi {name}! Job alerts on WhatsApp are {alerts}.\nWhat would you like to do?",
    es: "Hasi Aruba · Proveedores 🔧\n¡Hola {name}! Las alertas de trabajo por WhatsApp están {alerts}.\n¿Qué te gustaría hacer?",
  },
  "prov.alerts_on": { en: "ON", es: "ACTIVADAS" },
  "prov.alerts_off": { en: "OFF", es: "DESACTIVADAS" },
  "prov.btn_alerts_on": { en: "Turn alerts on", es: "Activar alertas" },
  "prov.btn_alerts_off": { en: "Pause alerts", es: "Pausar alertas" },
  "prov.btn_invites": { en: "Open jobs", es: "Trabajos abiertos" },
  "prov.btn_help": { en: "Talk to a person", es: "Hablar con alguien" },
  "prov.alerts_now_on": {
    en: "✅ Job alerts are ON. New jobs that match your services and areas will arrive here. Reply \"pause\" any time to stop them.",
    es: "✅ Alertas ACTIVADAS. Los trabajos que coincidan con tus servicios y zonas llegarán aquí. Responde \"pausa\" para detenerlas.",
  },
  "prov.alerts_now_off": { en: "Job alerts are paused. You'll still see jobs in the provider portal.", es: "Alertas pausadas. Seguirás viendo trabajos en el portal de proveedores." },
  "prov.no_invites": { en: "No open jobs for you right now. We'll message you when one comes in.", es: "No hay trabajos abiertos para ti ahora. Te avisaremos cuando llegue uno." },
  "prov.invites_list": { en: "Your open jobs. Pick one to see it and send a price.", es: "Tus trabajos abiertos. Elige uno para verlo y enviar un precio." },
  "prov.job_alert": {
    en: "Hasi Aruba · New job 🔧\n{category} · {area}{urgent}\n\n{title}\n{description}\n\n📷 {photos} photo(s) · Request {requestNumber}\nDetails: {link}",
    es: "Hasi Aruba · Nuevo trabajo 🔧\n{category} · {area}{urgent}\n\n{title}\n{description}\n\n📷 {photos} foto(s) · Solicitud {requestNumber}\nDetalles: {link}",
  },
  "prov.urgent": { en: " · URGENT", es: " · URGENTE" },
  "prov.btn_quote": { en: "Send a price", es: "Enviar precio" },
  "prov.btn_inspect": { en: "Inspect first", es: "Inspeccionar" },
  "prov.btn_decline": { en: "Not for me", es: "No me interesa" },
  "prov.on_call_link": {
    en: "This is an on-call job. Please answer it in the provider portal: {link}",
    es: "Es un trabajo de guardia. Respóndelo en el portal de proveedores: {link}",
  },
  "prov.invite_closed": { en: "This job is no longer open for quotes.", es: "Este trabajo ya no está abierto para cotizar." },
  "prov.ask_labour": { en: "Labour price in AWG? (numbers only, e.g. 150)", es: "¿Precio de mano de obra en AWG? (solo números, ej. 150)" },
  "prov.ask_materials": { en: "Materials in AWG? Type the amount, or tap No materials.", es: "¿Materiales en AWG? Escribe el monto o toca Sin materiales." },
  "prov.btn_no_materials": { en: "No materials", es: "Sin materiales" },
  "prov.bad_amount": { en: "Please send just a number in AWG, e.g. 150 or 99.50.", es: "Envía solo un número en AWG, ej. 150 o 99.50." },
  "prov.ask_when": { en: "When can you start?", es: "¿Cuándo puedes empezar?" },
  "prov.when_today": { en: "Today", es: "Hoy" },
  "prov.when_tomorrow": { en: "Tomorrow", es: "Mañana" },
  "prov.when_week": { en: "This week", es: "Esta semana" },
  "prov.ask_note": {
    en: "Anything the customer should know? (what's included, warranty, duration). Or tap Skip.",
    es: "¿Algo que el cliente deba saber? (qué incluye, garantía, duración). O toca Omitir.",
  },
  "prov.btn_skip": { en: "Skip", es: "Omitir" },
  "prov.quote_summary": {
    en: "Your quote for {requestNumber}:\nLabour AWG {labour}\nMaterials AWG {materials}\nTotal AWG {total}\nStart: {when}\n{note}",
    es: "Tu cotización para {requestNumber}:\nMano de obra AWG {labour}\nMateriales AWG {materials}\nTotal AWG {total}\nInicio: {when}\n{note}",
  },
  "prov.btn_send_quote": { en: "Send quote", es: "Enviar cotización" },
  "prov.btn_change": { en: "Change", es: "Cambiar" },
  "prov.quote_sent": {
    en: "✅ Quote sent for {requestNumber}. We'll tell you right here if the customer chooses you.",
    es: "✅ Cotización enviada para {requestNumber}. Te avisaremos aquí si el cliente te elige.",
  },
  "prov.quote_failed": {
    en: "Sorry, the quote could not be sent ({reason}). You can also answer in the portal: {link}",
    es: "Lo siento, no se pudo enviar la cotización ({reason}). También puedes responder en el portal: {link}",
  },
  "prov.ask_insp_type": { en: "What kind of inspection visit?", es: "¿Qué tipo de visita de inspección?" },
  "prov.insp_free": { en: "Free", es: "Gratis" },
  "prov.insp_paid": { en: "Paid", es: "Pagada" },
  "prov.insp_deducted": { en: "Paid, deducted", es: "Pagada, descontada" },
  "prov.ask_insp_fee": { en: "Inspection fee in AWG?", es: "¿Costo de la inspección en AWG?" },
  "prov.ask_insp_note": { en: "What do you need to check on site? (one or two lines for the customer)", es: "¿Qué necesitas revisar en el lugar? (una o dos líneas para el cliente)" },
  "prov.insp_summary": {
    en: "Your inspection request for {requestNumber}:\nVisit: {fee}\nWhat you'll check: “{note}”",
    es: "Tu solicitud de inspección para {requestNumber}:\nVisita: {fee}\nQué revisarás: “{note}”",
  },
  "prov.btn_send_inspection": { en: "Send request", es: "Enviar solicitud" },
  "prov.insp_sent": { en: "✅ Inspection request sent for {requestNumber}. We'll tell you here if the customer accepts.", es: "✅ Solicitud de inspección enviada para {requestNumber}. Te avisaremos aquí si el cliente acepta." },
  "prov.ask_decline": { en: "Why are you passing on this one? (helps us send better jobs)", es: "¿Por qué no tomas este trabajo? (nos ayuda a enviarte mejores trabajos)" },
  "prov.decline_busy": { en: "Too busy", es: "Muy ocupado" },
  "prov.decline_scope": { en: "Not my type of work", es: "No es mi tipo de trabajo" },
  "prov.decline_area": { en: "Too far", es: "Muy lejos" },
  "prov.declined": { en: "Thanks, noted. We won't send this job again.", es: "Gracias, anotado. No te enviaremos este trabajo de nuevo." },
  "prov.update": { en: "Hasi Aruba · {title}\n{body}{link}", es: "Hasi Aruba · {title}\n{body}{link}" },

  // ── Quotes for the customer ─────────────────────────────────────────────────
  "quotes.ready": {
    en: "Hasi Aruba · {requestNumber} 🎉\nYou have {count} option(s). Providers stay anonymous until you choose. Tap to compare.",
    es: "Hasi Aruba · {requestNumber} 🎉\nTienes {count} opción(es). Los proveedores son anónimos hasta que elijas. Toca para comparar.",
  },
  "quotes.button": { en: "See options", es: "Ver opciones" },
  "quotes.none": { en: "No options to choose from yet for {requestNumber}. We'll message you as soon as one arrives.", es: "Aún no hay opciones para {requestNumber}. Te escribiremos en cuanto llegue una." },
  "quotes.row_quote": { en: "AWG {price}", es: "AWG {price}" },
  "quotes.row_inspection": { en: "Inspection {fee}", es: "Inspección {fee}" },
  "quotes.free": { en: "free", es: "gratis" },
  "quotes.row_desc": { en: "Start: {when} · {rating} · {jobs} jobs done", es: "Inicio: {when} · {rating} · {jobs} trabajos" },
  "quotes.no_rating": { en: "new on Hasi", es: "nuevo en Hasi" },
  "quotes.detail_quote": {
    en: "{provider} · {badges}\nTotal AWG {price}\n{lines}\nStart: {when}{duration}\n{included}{notes}{rating}",
    es: "{provider} · {badges}\nTotal AWG {price}\n{lines}\nInicio: {when}{duration}\n{included}{notes}{rating}",
  },
  "quotes.detail_inspection": {
    en: "{provider} · {badges}\nWants to see the job first: inspection {fee}.\n{notes}{rating}\nAfter the visit you get a final price and decide then.",
    es: "{provider} · {badges}\nQuiere ver el trabajo primero: inspección {fee}.\n{notes}{rating}\nDespués de la visita recibes un precio final y decides.",
  },
  "quotes.btn_choose": { en: "Choose this one", es: "Elegir esta" },
  "quotes.btn_accept_inspection": { en: "Book inspection", es: "Agendar inspección" },
  "quotes.btn_others": { en: "Other options", es: "Otras opciones" },
  "quotes.confirm": { en: "Choose {provider} for {what}? The other providers will be told politely.", es: "¿Elegir a {provider} por {what}? Avisaremos amablemente a los demás." },
  "quotes.btn_yes": { en: "Yes, choose", es: "Sí, elegir" },
  "quotes.btn_back": { en: "Back", es: "Atrás" },
  "quotes.chosen": {
    en: "✅ Done! You chose {provider} for {requestNumber}.\nThey'll contact you to plan the visit. You can message them right here through Hasi.",
    es: "✅ ¡Listo! Elegiste a {provider} para {requestNumber}.\nTe contactarán para planear la visita. Puedes escribirles aquí mismo a través de Hasi.",
  },
  "quotes.inspection_booked": {
    en: "✅ Inspection booked with {provider} for {requestNumber}. They'll contact you to set a time.",
    es: "✅ Inspección agendada con {provider} para {requestNumber}. Te contactarán para fijar la hora.",
  },
  "quotes.already_chosen": { en: "A provider was already chosen for {requestNumber}.", es: "Ya se eligió un proveedor para {requestNumber}." },
  "quotes.failed": { en: "Sorry, that didn't work ({reason}). You can also choose on the website: {link}", es: "Lo siento, no funcionó ({reason}). También puedes elegir en la web: {link}" },
  "update.generic": { en: "Hasi Aruba · {requestNumber}\n{title}\n{body}\n{link}", es: "Hasi Aruba · {requestNumber}\n{title}\n{body}\n{link}" },

  // ── Chat through Hasi ───────────────────────────────────────────────────────
  "chat.relay": { en: "Hasi Aruba · {ref}\n{sender}: {body}", es: "Hasi Aruba · {ref}\n{sender}: {body}" },
  "chat.sender_hasi": { en: "Hasi", es: "Hasi" },
  "chat.sender_customer": { en: "Customer", es: "Cliente" },
  "chat.sender_provider": { en: "Your provider", es: "Tu proveedor" },
  "chat.attachment": { en: "📎 sent a file", es: "📎 envió un archivo" },
  "chat.reply_hint": {
    en: "Reply here to answer. Your number stays private; the message goes through Hasi.",
    es: "Responde aquí para contestar. Tu número sigue privado; el mensaje pasa por Hasi.",
  },
  "chat.which_job": { en: "Which job is this message for?", es: "¿Para qué trabajo es este mensaje?" },
  "chat.not_for_job": { en: "Not for a job", es: "No es para un trabajo" },
  "chat.not_sent": { en: "OK, not sent to anyone. Type \"menu\" for options.", es: "Bien, no se envió a nadie. Escribe \"menú\" para ver opciones." },
  "chat.sent": { en: "✓ Sent to {who} ({ref}).", es: "✓ Enviado a {who} ({ref})." },
  "chat.who_hasi": { en: "Hasi", es: "Hasi" },
  "chat.who_provider": { en: "your provider", es: "tu proveedor" },
  "chat.who_customer": { en: "the customer", es: "el cliente" },
  "chat.failed": { en: "Sorry, that message could not be delivered ({reason}). Please try again, or use the website chat: {link}", es: "Lo siento, no se pudo entregar el mensaje ({reason}). Intenta de nuevo o usa el chat web: {link}" },
  "chat.closed": { en: "That job's chat is closed. Type \"menu\" for options.", es: "El chat de ese trabajo está cerrado. Escribe \"menú\" para ver opciones." },

  // ── Booking and completion ──────────────────────────────────────────────────
  "job.selected_provider": {
    en: "Hasi Aruba 🎉 You were chosen for {ref} ({category}, {area}).\nPropose a visit time, or message the customer here.",
    es: "Hasi Aruba 🎉 Te eligieron para {ref} ({category}, {area}).\nPropón una hora de visita o escríbele al cliente aquí.",
  },
  "job.card_provider": { en: "Hasi Aruba · {ref}\n{category} · {area}\nStatus: {status}{appt}", es: "Hasi Aruba · {ref}\n{category} · {area}\nEstado: {status}{appt}" },
  "job.appt_line": { en: "\nVisit: {when}", es: "\nVisita: {when}" },
  "job.btn_propose": { en: "Propose a time", es: "Proponer hora" },
  "job.btn_done": { en: "Mark job done", es: "Trabajo terminado" },
  "job.ask_day": { en: "Which day?", es: "¿Qué día?" },
  "job.ask_time": { en: "What time on {day}? (Aruba time)", es: "¿A qué hora el {day}? (hora de Aruba)" },
  "job.btn_today": { en: "Today", es: "Hoy" },
  "job.btn_tomorrow": { en: "Tomorrow", es: "Mañana" },
  "job.btn_other_day": { en: "Another day", es: "Otro día" },
  "job.proposed": { en: "✅ Proposed {when} for {ref}. We'll tell you when the customer confirms.", es: "✅ Propuesto {when} para {ref}. Te avisaremos cuando el cliente confirme." },
  "job.ask_final_price": { en: "Final price charged for {ref}, in AWG? (total the customer pays)", es: "¿Precio final cobrado por {ref} en AWG? (total que paga el cliente)" },
  "job.ask_completion_note": { en: "Anything to note (work done, warranty)? Or tap Skip.", es: "¿Algo que anotar (trabajo hecho, garantía)? O toca Omitir." },
  "job.marked_done": { en: "✅ Marked as done: AWG {price}. The customer will be asked to confirm.", es: "✅ Marcado como terminado: AWG {price}. Se le pedirá al cliente que confirme." },
  "job.failed": { en: "Sorry, that didn't work ({reason}). You can also do it in the portal: {link}", es: "Lo siento, no funcionó ({reason}). También puedes hacerlo en el portal: {link}" },
  "job.not_yours": { en: "That job isn't available here anymore.", es: "Ese trabajo ya no está disponible aquí." },
  "appt.proposed": {
    en: "Hasi Aruba · {ref}\n{provider} proposes a visit on {when}. Does that work?",
    es: "Hasi Aruba · {ref}\n{provider} propone una visita el {when}. ¿Te funciona?",
  },
  "appt.btn_ok": { en: "Confirm", es: "Confirmar" },
  "appt.btn_change": { en: "Other time", es: "Otra hora" },
  "appt.confirmed": { en: "✅ Visit confirmed for {when}. We'll remind you before.", es: "✅ Visita confirmada para el {when}. Te lo recordaremos antes." },
  "appt.ask_change": { en: "What time would suit you better? We'll pass it on.", es: "¿Qué hora te conviene más? Se lo pasaremos." },
  "appt.change_sent": { en: "Sent. {provider} will propose a new time.", es: "Enviado. {provider} propondrá una nueva hora." },
  "done.ask": {
    en: "Hasi Aruba · {ref}\n{provider} marked the job as done and reported AWG {price}. Is that right?",
    es: "Hasi Aruba · {ref}\n{provider} marcó el trabajo como terminado e indicó AWG {price}. ¿Es correcto?",
  },
  "done.btn_ok": { en: "Yes, paid AWG {price}", es: "Sí, pagué AWG {price}" },
  "done.btn_amount": { en: "Other amount", es: "Otro monto" },
  "done.btn_issue": { en: "There's a problem", es: "Hay un problema" },
  "done.ask_amount": { en: "How much did you pay in total, in AWG?", es: "¿Cuánto pagaste en total, en AWG?" },
  "done.ask_issue": { en: "Sorry to hear that. What's wrong? Hasi will look into it.", es: "Lamentamos oírlo. ¿Qué pasó? Hasi lo revisará." },
  "done.thanks": { en: "✅ Thank you! Job {ref} is complete. We'd love a quick review: {link}", es: "✅ ¡Gracias! El trabajo {ref} está completo. Nos encantaría tu opinión: {link}" },
  "done.issue_sent": { en: "Thanks, Hasi has the details and will contact you soon.", es: "Gracias, Hasi tiene los detalles y te contactará pronto." },

  // ── Monthly statement (providers) ───────────────────────────────────────────
  "st.ready": {
    en: "Hasi Aruba · Fee statement {number}\nPeriod {period} · Total due AWG {total}\nPay here: {payUrl}\nTap \"I've paid\" once it's done and we'll confirm.",
    es: "Hasi Aruba · Estado de cuenta {number}\nPeríodo {period} · Total a pagar AWG {total}\nPaga aquí: {payUrl}\nToca \"Ya pagué\" cuando lo hayas hecho y lo confirmaremos.",
  },
  "st.btn_paid": { en: "I've paid", es: "Ya pagué" },
  "st.paid_thanks": { en: "Thanks! Hasi will check the payment and confirm here.", es: "¡Gracias! Hasi revisará el pago y lo confirmará aquí." },
  "st.already_paid": { en: "Statement {number} is already marked as paid. Thank you!", es: "El estado {number} ya está pagado. ¡Gracias!" },

  // ── Linking a website request ───────────────────────────────────────────────
  "link.done": {
    en: "✅ Linked! Updates for request {requestNumber} (quotes, messages, visit times) will now come here.",
    es: "✅ ¡Vinculado! Las novedades de la solicitud {requestNumber} (cotizaciones, mensajes, visitas) llegarán aquí.",
  },
  "link.bad": {
    en: "That link code doesn't match. Please use the WhatsApp button on your request's status page.",
    es: "Ese código no coincide. Usa el botón de WhatsApp en la página de estado de tu solicitud.",
  },
  "done.already": { en: "Job {ref} is already confirmed. Thank you!", es: "El trabajo {ref} ya está confirmado. ¡Gracias!" },

  // ── My requests / help / fallbacks ──────────────────────────────────────────
  "mine.none": { en: "You have no open requests with this number yet.", es: "Aún no tienes solicitudes abiertas con este número." },
  "mine.list": { en: "Your requests:\n{lines}", es: "Tus solicitudes:\n{lines}" },
  "help.body": {
    en: "For a question without a request, please email support@hasiaruba.com and the Hasi team will help you. To get a repair done, tap New request: you can chat with Hasi there.",
    es: "Para una pregunta sin solicitud, escribe a support@hasiaruba.com y el equipo de Hasi te ayudará. Para una reparación, toca Nueva solicitud: ahí puedes chatear con Hasi.",
  },
  "help.ask_message": {
    en: "Type your question and send it. It goes to the Hasi team in your request's chat, and their answer comes back here.",
    es: "Escribe tu pregunta y envíala. Llega al equipo de Hasi en el chat de tu solicitud y su respuesta llegará aquí.",
  },
  "fallback.thanks": { en: "You're welcome! 🙂", es: "¡Con gusto! 🙂" },
  "fallback.not_understood": {
    en: "Sorry, I didn't catch that. Please use the buttons, or type \"menu\" to start over.",
    es: "Perdón, no entendí. Usa los botones o escribe \"menú\" para empezar de nuevo.",
  },
  "fallback.unsupported": {
    en: "Sorry, I can only read text, photos and videos here. Please type your message.",
    es: "Lo siento, aquí solo puedo leer texto, fotos y videos. Escribe tu mensaje, por favor.",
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
