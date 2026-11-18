/**
 * Hasi Aruba WhatsApp bot: Papiamento (Aruba) + the new short customer flow.
 * Owner: Hasi Design. Source keys: wt-hasi …/lib/whatsapp/bot/messages.ts (d72036e).
 *
 * Spelling: Aruban Papiamento, checked against the official 2009 PAw vocabulary
 * (papiamento.aw) and Aruba Theory's house style: Spanish c in loanwords (cu, y, cuminsa,
 * cancela, codigo), native words as in the vocabulary (kico, trabou, bishita, prijs, mañan,
 * skirbi, vos, drecha). Michael reviews the Papiamento: see "Words to check" in the reply
 * and copy/whatsapp-messages.md.
 *
 * Tone (all languages): for older people. Short sentences, everyday words, one question per
 * message, emojis only as small markers. Spanish uses no opening ¿ (Michael, 2026-11-15);
 * the closing ? stays. Keywords the bot must accept in pap: "menu", "yuda"
 * (help), "pausa" (already accepted for Spanish).
 *
 * Checked by script (tools/check_pap.py): every key in use has pap; same {placeholders} and
 * same number of *bold* markers as the English; buttons ≤ 20, list rows ≤ 24 (with long
 * sample values), bodies ≤ 1024; titles have no full stop and no new line.
 */

/**
 * New and changed keys for the 4-step customer flow:
 * problem (text, photo or voice) → area → urgent yes/no → Send.
 */
export const NEW_MESSAGES: Record<string, { en: string; es: string; pap: string }> = {
  // Changed: three languages. Sent before the language is known, so each version names all three.
  "lang.ask": {
    en: "Hasi Aruba 🔧 is Sync Technologies' home-repair service. Tell us what is broken. Local repair people send you a price, and you choose.\n\nWhich language? · Ki idioma? · Qué idioma?",
    es: "Hasi Aruba 🔧 es el servicio de reparaciones de casa de Sync Technologies. Dinos qué está roto. Técnicos de Aruba te mandan un precio y tú eliges.\n\nQué idioma? · Ki idioma? · Which language?",
    pap: "Hasi Aruba 🔧 ta e servicio di drecha cas di Sync Technologies. Bisa nos kico a daña. Tecniconan di Aruba ta manda bo un prijs, y bo ta scoge.\n\nKi idioma? · Which language? · Qué idioma?",
  },
  "lang.btn_pap": { en: "Papiamento", es: "Papiamento", pap: "Papiamento" },
  "lang.btn_en": { en: "English", es: "English", pap: "English" },
  "lang.btn_es": { en: "Español", es: "Español", pap: "Español" },

  // Step 1: the problem
  "intake.ask_problem": {
    en: "What is the problem? 🔧\nType it, send a photo 📷, or send a voice message 🎤",
    es: "Cuál es el problema? 🔧\nEscríbelo, manda una foto 📷 o manda un mensaje de voz 🎤",
    pap: "Kico ta e problema? 🔧\nSkirbi nos, manda un foto 📷, of manda un mensahe di vos 🎤",
  },
  "intake.ask_problem_after_photo": {
    en: "Photo received ✓\nNow tell us in a few words what is wrong. Type it, or send a voice message 🎤",
    es: "Foto recibida ✓\nAhora dinos en pocas palabras qué pasa. Escríbelo o manda un mensaje de voz 🎤",
    pap: "Foto ricibi ✓\nAwor bisa nos den poco palabra kico ta malo. Skirbi nos, of manda un mensahe di vos 🎤",
  },
  "intake.photo_ok": { en: "Photo received ✓", es: "Foto recibida ✓", pap: "Foto ricibi ✓" },
  // Changed: the 4-step flow has no Done button, so these no longer mention it.
  "intake.photo_saved": { en: "Photos received: {count} ✓", es: "Fotos recibidas: {count} ✓", pap: "Foto ricibi: {count} ✓" },
  "intake.photo_failed": {
    en: "Sorry, that photo did not come through. Please send it again.",
    es: "Lo siento, esa foto no llegó bien. Mándala otra vez, por favor.",
    pap: "Sorry, e foto no a yega bon. Por fabor, manda e foto atrobe.",
  },
  "intake.voice_failed": {
    en: "Sorry, we could not understand that voice message. Please try again, or type it.",
    es: "Lo siento, no entendimos ese mensaje de voz. Inténtalo otra vez o escríbelo.",
    pap: "Sorry, nos no a comprende e mensahe di vos. Purba atrobe, of skirbi nos.",
  },
  "intake.voice_too_long": {
    en: "That voice message is too long. Please keep it under 2 minutes.",
    es: "Ese mensaje de voz es muy largo. Por favor, que dure menos de 2 minutos.",
    pap: "E mensahe di vos ta demasiado largo. Por fabor, manda un di menos cu 2 minuut.",
  },

  // Sent when a number has sent more than 15 voice messages in a day.
  "intake.voice_limit": {
    en: "You have sent many voice messages today. Please type your message. Thank you!",
    es: "Hoy ya mandaste muchos mensajes de voz. Por favor, escribe tu mensaje. ¡Gracias!",
    pap: "Bo a manda hopi mensahe di vos awe. Por fabor, skirbi bo mensahe. Danki!",
  },

  // Step 3: urgent yes/no
  "intake.ask_urgency": { en: "Is it urgent?", es: "Es urgente?", pap: "Ta urgente?" },
  "intake.btn_urgent": { en: "Yes, urgent", es: "Sí, urgente", pap: "Si, urgente" },
  "intake.btn_not_urgent": { en: "No, this week", es: "No, esta semana", pap: "No, e siman aki" },

  // Step 4: check and send
  "intake.summary_simple": {
    en: "Is this right?\n\n🔧 {category}\n📍 {area}\n⏱ {timing}\n📝 {description}\n{photos}\nWhen you send it, you agree to Hasi's terms: {termsUrl}",
    es: "Está bien así?\n\n🔧 {category}\n📍 {area}\n⏱ {timing}\n📝 {description}\n{photos}\nAl enviarlo, aceptas los términos de Hasi: {termsUrl}",
    pap: "Tur cos ta bon asina?\n\n🔧 {category}\n📍 {area}\n⏱ {timing}\n📝 {description}\n{photos}\nOra bo manda esaki, bo ta acepta e condicionnan di Hasi: {termsUrl}",
  },
  "intake.summary_photos": { en: "📷 Photos: {count}", es: "📷 Fotos: {count}", pap: "📷 Foto: {count}" },
  "intake.btn_send": { en: "Send", es: "Enviar", pap: "Manda" },
  // Changed: names the shorter Send button.
  "intake.failed": {
    en: "Sorry, it did not go through. Nothing is lost: tap *Send* to try again, or type *help*.",
    es: "Lo siento, no se envió. No se perdió nada: toca *Enviar* para intentarlo otra vez o escribe *ayuda*.",
    pap: "Sorry, e no a bai. Nada no a perde: primi *Manda* pa purba atrobe, of skirbi *yuda*.",
  },
  "intake.btn_change": { en: "Change something", es: "Cambiar algo", pap: "Cambia algo" },
  "intake.ask_change": { en: "What do you want to change?", es: "Qué quieres cambiar?", pap: "Kico bo kier cambia?" },
  "intake.btn_change_problem": { en: "The problem", es: "El problema", pap: "E problema" },
  "intake.btn_change_area": { en: "The place", es: "El lugar", pap: "E luga" },
  "intake.btn_change_type": { en: "Type of work", es: "Tipo de trabajo", pap: "Tipo di trabou" },

  // Links for WhatsApp customers without email (118015c). One instruction each: tap the link.
  "cust.link_antibypass": {
    en: "Hasi Aruba · {requestNumber}\nHow did it go with your provider? Please tap the link and answer one short question:\n{link}",
    es: "Hasi Aruba · {requestNumber}\nCómo te fue con el proveedor? Toca el enlace y responde una pregunta corta:\n{link}",
    pap: "Hasi Aruba · {requestNumber}\nCon e tabata cu bo proveedor? Por fabor primi e link y contesta un pregunta cortico:\n{link}",
  },
  "cust.link_review": {
    en: "Hasi Aruba · {requestNumber}\nThank you! How did {provider} do? Tap the link to leave a short review:\n{link}",
    es: "Hasi Aruba · {requestNumber}\n¡Gracias! Qué tal lo hizo {provider}? Toca el enlace para dejar una reseña corta:\n{link}",
    pap: "Hasi Aruba · {requestNumber}\nDanki! Con {provider} a haci e trabou? Primi e link pa duna un opinion cortico:\n{link}",
  },
  "cust.link_confirm_reminder": {
    en: "Hasi Aruba · {requestNumber}\nIs the job done? Please tap the link to confirm:\n{link}",
    es: "Hasi Aruba · {requestNumber}\nYa está hecho el trabajo? Toca el enlace para confirmarlo:\n{link}",
    pap: "Hasi Aruba · {requestNumber}\nE trabou ta cla? Por fabor primi e link pa confirma:\n{link}",
  },
  "cust.link_open": {
    en: "Here is your link. Tap it to open:\n{link}",
    es: "Aquí está tu enlace. Tócalo para abrirlo:\n{link}",
    pap: "Aki ta bo link. Primi e pa habri:\n{link}",
  },

  // Name when the WhatsApp profile has none (providers see it)
  "intake.customer_fallback_name": { en: "WhatsApp customer", es: "Cliente de WhatsApp", pap: "Cliente di WhatsApp" },

  // Changed: replaces fallback.unsupported. Voice is accepted during a new problem only.
  "media.unsupported": {
    en: "Sorry, we can't open stickers or files here. Please type it, or send a photo.\nWhen you report a new problem, you can also send a voice message 🎤",
    es: "Lo siento, aquí no podemos abrir stickers ni archivos. Escríbelo o manda una foto.\nCuando nos cuentes un problema nuevo, también puedes mandar un mensaje de voz 🎤",
    pap: "Sorry, nos no por habri sticker of documento aki. Skirbi nos, of manda un foto.\nOra bo ta reporta un problema nobo, bo por manda un mensahe di vos tambe 🎤",
  },
};

/** Papiamento for every key in use: existing keys plus the new ones above. */
export const MESSAGES_PAP: Record<string, string> = {
  // ── Language & menu ─────────────────────────────────────────────────────────
  "lang.ask": NEW_MESSAGES["lang.ask"].pap,
  "lang.btn_pap": "Papiamento",
  "lang.btn_en": "English",
  "lang.btn_es": "Español",
  "menu.body": "Hasi Aruba 🔧\nNos ta busca tecniconan di confiansa pa bo, y nos ta mustra bo nan prijs. Tur cos ta keda den e chat aki.\n\nKico bo kier haci?",
  "menu.btn_new": "Trabou nobo",
  "menu.btn_mine": "Mi trabounan",
  "menu.btn_help": "Papia cu un persona",

  // ── Customer intake (4 steps) ───────────────────────────────────────────────
  "intake.ask_problem": NEW_MESSAGES["intake.ask_problem"].pap,
  "intake.ask_problem_after_photo": NEW_MESSAGES["intake.ask_problem_after_photo"].pap,
  "intake.photo_ok": NEW_MESSAGES["intake.photo_ok"].pap,
  "intake.voice_failed": NEW_MESSAGES["intake.voice_failed"].pap,
  "intake.voice_too_long": NEW_MESSAGES["intake.voice_too_long"].pap,
  "intake.voice_limit": NEW_MESSAGES["intake.voice_limit"].pap,
  "intake.ask_category": "Ki tipo di trabou bo mester?",
  "intake.list_button": "Scoge",
  "intake.more": "Mas opcion",
  "intake.ask_area": "Unda den Aruba e trabou ta?",
  "intake.ask_description": "Bisa nos den poco palabra kico ta e problema. Mas detaye ta duna un mihor prijs.\nPor ehempel: _E airco den cuarto ta tira awa y no ta fria._",
  "intake.description_short": "Bo por bisa nos un poco mas? Cu un par di palabra mas, e tecnico por duna bo e prijs corecto.",
  "intake.photo_saved": NEW_MESSAGES["intake.photo_saved"].pap,
  "intake.photo_failed": NEW_MESSAGES["intake.photo_failed"].pap,
  "intake.ask_urgency": NEW_MESSAGES["intake.ask_urgency"].pap,
  "intake.btn_urgent": NEW_MESSAGES["intake.btn_urgent"].pap,
  "intake.btn_not_urgent": NEW_MESSAGES["intake.btn_not_urgent"].pap,
  "intake.timing_urgent": "Urgente (awe)",
  "intake.timing_week": "E siman aki",
  "intake.summary_simple": NEW_MESSAGES["intake.summary_simple"].pap,
  "intake.summary_photos": NEW_MESSAGES["intake.summary_photos"].pap,
  "intake.btn_send": "Manda",
  "intake.btn_change": NEW_MESSAGES["intake.btn_change"].pap,
  "intake.ask_change": NEW_MESSAGES["intake.ask_change"].pap,
  "intake.btn_change_problem": NEW_MESSAGES["intake.btn_change_problem"].pap,
  "intake.btn_change_area": NEW_MESSAGES["intake.btn_change_area"].pap,
  "intake.btn_change_type": NEW_MESSAGES["intake.btn_change_type"].pap,
  "intake.customer_fallback_name": NEW_MESSAGES["intake.customer_fallback_name"].pap,
  "cust.link_antibypass": NEW_MESSAGES["cust.link_antibypass"].pap,
  "cust.link_review": NEW_MESSAGES["cust.link_review"].pap,
  "cust.link_confirm_reminder": NEW_MESSAGES["cust.link_confirm_reminder"].pap,
  "cust.link_open": NEW_MESSAGES["cust.link_open"].pap,
  "intake.btn_cancel": "Cancela",
  "intake.sent": "✅ Nos a ricibi bo trabou {requestNumber}!\nAwor bo no mester haci nada mas. Ora un tecnico manda su prijs, e ta yega aki mes y bo ta scoge.\n\nMira con e ta bayendo: {statusUrl}",
  "intake.failed": NEW_MESSAGES["intake.failed"].pap,
  "intake.cancelled": "Ta bon, nada no a wordo manda. Skirbi *menu* ora bo ta cla.",

  // ── Providers ───────────────────────────────────────────────────────────────
  "prov.menu": "Hasi Aruba · Proveedor 🔧\nBon bini, {name}! Alerta di trabou riba WhatsApp ta {alerts}.\nKico bo kier haci?",
  "prov.alerts_on": "ACTIVA",
  "prov.alerts_off": "PARA",
  "prov.btn_alerts_on": "Activa alerta",
  "prov.btn_alerts_off": "Para alerta",
  "prov.btn_invites": "Trabou habri",
  "prov.btn_help": "Papia cu un persona",
  "prov.alerts_now_on": "✅ Alerta ta activa. Trabou nobo pa bo servicio y bo area ta yega aki mesora cu nan habri. Skirbi *pausa* ora bo kier para nan.",
  "prov.alerts_now_off": "Alerta ta para. Bo ta sigui mira trabou nobo den e portal di proveedor.",
  "prov.no_invites": "Awor no tin trabou habri pa bo. Nos ta skirbi bo aki ora un yega.",
  "prov.invites_list": "Bo trabounan habri. Scoge un pa mira detaye y manda un prijs.",
  "prov.job_alert": "Hasi Aruba · Trabou nobo 🔧\n*{category} · {area}*{urgent}\n\n{title}\n{description}\n\n📷 Foto: {photos} · Trabou {requestNumber}\nDetaye: {link}",
  "prov.urgent": " · URGENTE",
  "prov.btn_quote": "Manda un prijs",
  "prov.btn_inspect": "Bishita prome",
  "prov.btn_decline": "No ta pa mi",
  "prov.on_call_link": "Esaki ta un trabou di guardia. Por fabor, contesta den e portal di proveedor: {link}",
  "prov.invite_closed": "E trabou aki no ta habri mas pa prijs. Trabou nobo ta sigui yega aki.",
  "prov.ask_labour": "Prijs di mano di obra na AWG? Solamente cifra, por ehempel *150*.",
  "prov.ask_materials": "Material na AWG? Skirbi e suma, of primi *Sin material*.",
  "prov.btn_no_materials": "Sin material",
  "prov.bad_amount": "Por fabor, manda solamente e suma na AWG, por ehempel *150* of *99.50*.",
  "prov.ask_when": "Ki dia bo por cuminsa?",
  "prov.when_today": "Awe",
  "prov.when_tomorrow": "Mañan",
  "prov.when_week": "E siman aki",
  "prov.ask_note": "Tin algo cu e cliente mester sa? Kico ta inclui, garantia, cuanto tempo e ta tuma. Of primi *Sin nota*.",
  "prov.btn_skip": "Sin nota",
  "prov.quote_summary": "Mira bo prijs pa {requestNumber}:\nMano di obra: AWG {labour}\nMaterial: AWG {materials}\n*Total: AWG {total}*\nCuminsa: {when}\n{note}",
  "prov.btn_send_quote": "Manda prijs",
  "prov.btn_change": "Cambia",
  "prov.quote_sent": "✅ Prijs manda pa {requestNumber}. Nos ta bisa bo aki si e cliente scoge bo.",
  "prov.quote_failed": "Sorry, e prijs no a bai ({reason}). Bo por contesta tambe den e portal di proveedor: {link}",
  "prov.ask_insp_type": "Ki tipo di bishita di inspeccion?\n_Paga, ta resta_ = e costo ta sali for di bo prijs si e cliente sigui cu e trabou.",
  "prov.insp_free": "Gratis",
  "prov.insp_paid": "Paga",
  "prov.insp_deducted": "Paga, ta resta",
  "prov.ask_insp_fee": "Costo di e inspeccion na AWG? Solamente cifra, por ehempel *50*.",
  "prov.ask_insp_note": "Kico bo mester bai mira na e sitio? Un of dos linea pa e cliente.",
  "prov.insp_summary": "Mira bo oferta di inspeccion pa {requestNumber}:\nBishita: {fee}\nBo ta bai mira: “{note}”",
  "prov.btn_send_inspection": "Manda oferta",
  "prov.insp_sent": "✅ Oferta di inspeccion manda pa {requestNumber}. Nos ta bisa bo aki si e cliente acepta.",
  "prov.ask_decline": "Pakico bo no ta tuma e trabou aki? E ta yuda nos manda bo trabou mas apto.",
  "prov.decline_busy": "No tin tempo",
  "prov.decline_scope": "No ta mi oficio",
  "prov.decline_area": "Demasiado leu",
  "prov.declined": "Danki, nos a anota. Nos no ta manda bo e trabou aki atrobe.",
  "prov.update": "Hasi Aruba · {title}\n{body}{link}",
  "prov.section_jobs": "Bo trabounan",
  "prov.section_quote": "Pa duna prijs",

  // ── Short words that used to be inline in the code (da83cdb) ────────────────
  "word.provider": "proveedor",
  "word.deducted": " (ta resta)",
  "quotes.badge_id": "ID verifica",
  "quotes.badge_business": "negoshi registra",
  "quotes.jobs_done": "{count} trabou haci",

  // ── Quotes for the customer ─────────────────────────────────────────────────
  "quotes.ready": "Hasi Aruba · {requestNumber}\nBon noticia: bo tin opcion ({count}). Bo ta mira e nomber di e tecnico ora bo scoge. Primi pa compara.",
  "quotes.button": "Mira opcionnan",
  "quotes.none": "Ainda no tin opcion pa {requestNumber}. Nos ta skirbi bo aki mesora cu un yega.",
  "quotes.row_quote": "AWG {price}",
  "quotes.row_inspection": "Inspeccion {fee}",
  "quotes.free": "gratis",
  "quotes.row_desc": "Cuminsa: {when} · {rating} · {jobs} trabou",
  "quotes.no_rating": "nobo na Hasi",
  "quotes.detail_quote": "{provider} · {badges}\n*Total: AWG {price}*\n{lines}\nCuminsa: {when}{duration}\n{included}{notes}{rating}",
  "quotes.detail_inspection": "{provider} · {badges}\nKier mira e trabou prome: inspeccion {fee}.\n{notes}{rating}\nDespues di e bishita bo ta haya un prijs final, y anto bo ta scoge.",
  "quotes.btn_choose": "Scoge esaki",
  "quotes.btn_accept_inspection": "Acepta bishita",
  "quotes.btn_others": "Otro opcion",
  "quotes.confirm": "Bo ta scoge {provider} pa {what}? Nos ta bisa e otro proveedornan.",
  "quotes.btn_yes": "Si, scoge",
  "quotes.btn_back": "Bek",
  "quotes.chosen": "✅ Cla! Bo a scoge {provider} pa {requestNumber}.\nE ta propone un ora pa bishita. Pa manda e un mensahe, skirbi aki mes: e ta pasa via Hasi.",
  "quotes.inspection_booked": "✅ Bishita di inspeccion cu {provider} pa {requestNumber} ta reserva. E ta propone un ora aki.",
  "quotes.already_chosen": "Bo a scoge un proveedor caba pa {requestNumber}.",
  "quotes.failed": "Sorry, e no a bai ({reason}). Bo por scoge tambe riba e pagina di Hasi: {link}",
  "update.generic": "Hasi Aruba · {requestNumber}\n*{title}*\n{body}\n{link}",

  // ── Chat through Hasi ───────────────────────────────────────────────────────
  "chat.relay": "Hasi Aruba\n*{sender} · {ref}:*\n{body}",
  "chat.sender_hasi": "Ekipo di Hasi",
  "chat.sender_customer": "Cliente",
  "chat.sender_provider": "Bo proveedor",
  "chat.attachment": "📎 a manda un documento",
  "chat.reply_hint": "Contesta aki mes. Bo mensahe ta pasa via Hasi.",
  "chat.which_job": "Pa ki trabou e mensahe aki ta?",
  "chat.not_for_job": "No ta pa un trabou",
  "chat.not_sent": "Ta bon, nos no a manda e mensahe na ningun hende. Skirbi *menu* pa mira opcion.",
  "chat.sent": "✓ Manda pa {who} ({ref}).",
  "chat.btn_newjob": "Problema nobo",
  "chat.who_hasi": "e ekipo di Hasi",
  "chat.who_provider": "bo proveedor",
  "chat.who_customer": "e cliente",
  "chat.failed": "Sorry, e mensahe no a yega ({reason}). Purba atrobe, of usa e chat riba e pagina di Hasi: {link}",
  "chat.closed": "E chat di e trabou aki ta cera. Skirbi *menu* pa mira opcion.",

  // ── Booking and completion ──────────────────────────────────────────────────
  "job.selected_provider": "Hasi Aruba · Bon noticia! E cliente a scoge bo pa {ref} ({category}, {area}).\nPropone un ora pa bishita, of skirbi e cliente aki.",
  "job.card_provider": "Hasi Aruba · {ref}\n{category} · {area}\nEstado: {status}{appt}",
  "job.appt_line": "\nBishita: {when}",
  "job.btn_propose": "Propone un ora",
  "job.btn_done": "Trabou ta cla",
  "job.ask_day": "Ki dia bo por bai?",
  "job.ask_time": "Ki ora {day}? Ora di Aruba, por ehempel *14:30*.",
  "job.btn_today": "Awe",
  "job.btn_tomorrow": "Mañan",
  "job.btn_other_day": "Otro dia",
  "job.proposed": "✅ Bo a propone {when} pa {ref}. Nos ta bisa bo ora e cliente confirma.",
  "job.ask_final_price": "Prijs final pa {ref}, na AWG? E total cu e cliente ta paga.",
  "job.ask_completion_note": "Algo pa anota? Kico bo a haci, garantia. Of primi *Sin nota*.",
  "job.marked_done": "✅ Marca como cla: AWG {price}. Nos a pidi e cliente pa confirma. E tarifa di Hasi ta bai riba bo estado di cuenta mensual.",
  "job.invoice_hint": "Bo mester duna e cliente un factura? Bo por traha e den e portal di proveedor: {link}",
  "job.failed": "Sorry, e no a bai ({reason}). Bo por haci esaki tambe den e portal di proveedor: {link}",
  "job.not_yours": "E trabou ey no ta disponibel aki mas.",
  "appt.proposed": "Hasi Aruba · {ref}\n{provider} por bin *{when}*. Esey ta bon pa bo?",
  "appt.btn_ok": "Confirma bishita",
  "appt.btn_change": "Otro ora",
  "appt.confirmed": "✅ Bishita confirma pa {when}. Nos ta manda bo un recordatorio prome.",
  "appt.ask_change": "Ki dia of ora ta mas bon pa bo? Skirbi nos y nos ta pasa e mensahe.",
  "appt.change_sent": "✅ Manda. {provider} ta propone un otro ora aki.",
  "done.ask": "Hasi Aruba · {ref}\n{provider} a marca e trabou como cla pa AWG {price}. Esaki ta loke bo a paga?",
  "done.btn_ok": "A paga AWG {price}",
  "done.btn_amount": "Otro suma",
  "done.btn_issue": "Tin un problema",
  "done.ask_amount": "Cuanto bo a paga tur hunto, na AWG?",
  "done.ask_issue": "Sorry pa esey. Kico a bai robes? Skirbi nos aki y e ekipo di Hasi ta bai mira esaki.",
  "done.thanks": "✅ Danki! Trabou {ref} ta cla.",
  "done.issue_sent": "Danki pa bisa nos. E ekipo di Hasi tin e detayenan y lo contacta bo aki.",
  "done.already": "Trabou {ref} ta confirma caba. Danki!",

  // ── Monthly statement (providers) ───────────────────────────────────────────
  "st.ready": "Hasi Aruba · Estado di cuenta {number}\nPeriodo {period}\n*Total pa paga: AWG {total}*\nPaga aki: {payUrl}\nPrimi *Mi a paga* ora bo a paga, y nos ta confirma.",
  "st.btn_paid": "Mi a paga",
  "st.paid_thanks": "✅ Danki! Hasi ta revisa e pago y ta confirma aki.",
  "st.already_paid": "Estado di cuenta {number} ta paga caba. Danki!",

  // ── Linking a website request ───────────────────────────────────────────────
  "link.done": "✅ Cla! Noticia di trabou {requestNumber} ta yega aki awor: prijs, mensahe di bo proveedor y ora di bishita.\n\nHasi Aruba ta e servicio di drecha cas di Sync Technologies. Skirbi *menu* ora cu bo kier.",
  "link.bad": "Sorry, e codigo no ta cuadra cu ningun trabou. Riba e pagina di bo trabou, primi atrobe e *boton di WhatsApp* y manda e mensahe sin cambia nada.",

  // ── My requests / help / fallbacks ──────────────────────────────────────────
  "mine.none": "Ainda bo no tin trabou habri cu e telefon aki.",
  "mine.list": "Bo trabounan:\n{lines}",
  "help.body": "Bisa nos kico mester drecha, y nos ta pasa e pa tecniconan di Aruba. Pa otro pregunta, skirbi na support@hasiaruba.com.",
  "help.ask_message": "Skirbi bo pregunta y manda e. E ta yega na e ekipo di Hasi, y nan contesta ta yega aki.",
  "fallback.thanks": "Di nada! 🙂",
  "fallback.not_understood": "Sorry, mi no a comprende. Primi un di e botonnan, of skirbi *menu* pa cuminsa di nobo.",
  "fallback.unsupported": NEW_MESSAGES["media.unsupported"].pap,
  "media.unsupported": NEW_MESSAGES["media.unsupported"].pap,
};

/** Shown when a notification title has no Papiamento yet (as "Novedad de Hasi" for Spanish). */
export const TITLE_FALLBACK_PAP = "Noticia di Hasi";

/** Same keys as TITLES_ES. Template-safe: no new line, no full stop at the end. */
export const TITLES_PAP: Record<string, string> = {
  "You've been selected! 🎉": "E cliente a scoge bo! 🎉",
  "Inspection completed": "Inspeccion cla",
  "Inspection scheduled! 📅": "Inspeccion tin fecha! 📅",
  "Visit reminder": "Recordatorio di bishita",
  "Appointment tomorrow": "Bishita mañan",
  "Appointment confirmed": "Bishita confirma",
  "Different time requested": "E cliente ta pidi otro ora",
  "Please confirm work completion": "Confirma cu e trabou ta cla",
  "Completion submitted": "Trabou marca como cla",
  "Completion approved": "Trabou confirma",
  "Completion rejected": "Trabou no a wordo aproba",
  "Completion changes requested": "Nan ta pidi cambio pa cera e trabou",
  "On-call response received": "Contesta di guardia ricibi",
  "New provider estimate": "Prijs estimado nobo di un proveedor",
  "New option available": "Opcion nobo disponibel",
  "New opportunity": "Oportunidad nobo",
  "Job summary": "Resumen di e trabou",
  "Job details updated": "Detaye di e trabou a cambia",
  "Official quotation requested": "Nan ta pidi un oferta oficial",
  "You have been added to a conversation": "Nan a agrega bo na un chat",
  "New Hasi Direct Assignment": "Trabou nobo di Hasi Direct",
  "Assignment Cancelled": "Trabou di Hasi Direct cancela",
  "Labour Price Increase Approved": "Aumento di prijs di mano di obra aproba",
  "Labour Price Request Declined": "Peticion di prijs di mano di obra rechasa",
  "Labour Price Request — Clarification Needed": "Prijs di mano di obra: mester un aclaracion",
  "Completion Review Reopened": "Revision di e trabou cla a habri atrobe",
  "Changes Requested": "Nan ta pidi cambio",
  "Due date approaching": "E fecha limite ta cerca",
  "Fecha límite próxima": "E fecha limite ta cerca",
  "Direct job waiting for your answer": "Un trabou Direct ta warda bo contesta",
  "Direct job due: time to start": "Ta ora pa cuminsa bo trabou Direct",
  "Direct job due today": "Bo trabou Direct mester ta cla awe",
  "Direct job is overdue": "Bo trabou Direct ta atrasa",
  "Direct jobs need you": "Bo trabounan Direct ta warda bo",
  "Changes still needed": "Ainda tin cambio pa haci",
  "Property Access Shared": "Nan a comparti acceso na e propiedad",
  "📬 Direct booking request": "📬 Peticion directo",
  "A provider is available! 🔔": "Tin un proveedor disponibel! 🔔",
  "New provider response": "Contesta nobo di un proveedor",
  "New quote available": "Oferta nobo disponibel",
  "Inspection offer available": "Oferta nobo di inspeccion",
  // Customer link titles (118015c)
  "A question about your job": "Un pregunta tocante bo trabou",
  "How did it go?": "Con e trabou a bai?",
  // Unanswered public requests (lib/publicRequestFollowUp.ts); reviewed by Hasi Design (copy/autonomy-round.md)
  "We're asking more providers": "Nos ta busca mas proveedor",
  "Your request was closed": "Nos a cera bo trabou",
  "The customer says the work is not finished": "E cliente ta bisa cu e trabou no ta cla",
  "Add your invoice details": "Agrega bo datos di factura",
  "Add your email address": "Agrega bo adres di email",
  "Choose another visit time": "Propone otro ora pa bishita",
};

/** Same keys as STATUS_LABELS in bot/index.ts ("My requests" list). Lower case, like en/es. */
export const STATUS_LABELS_PAP: Record<string, string> = {
  received: "ricibi",
  under_review: "nos ta revisa",
  providers_contacted: "nos a contacta proveedor",
  responses_received: "prijs ta yega",
  options_available: "prijs ta cla",
  looking_for_more_providers: "nos ta busca mas proveedor",
  provider_selected: "bo a scoge proveedor",
  inspection_scheduled: "inspeccion tin fecha",
  inspection_completed: "inspeccion cla",
  work_in_progress: "trabou ta bayendo",
  completion_pending: "ta warda bo confirmacion",
  issue_reported: "problema reporta",
};

/**
 * Month names: API's list is confirmed. All 12 are in the 2009 PAw vocabulary exactly so,
 * lower case, "october" with c (not "oktober").
 */
export const PAP_MONTHS = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "october", "november", "december"];

/**
 * Weekday names, Sunday first (matches Date.getDay()). All 7 are in the 2009 PAw vocabulary.
 * Aruba spells "dialuna…", not Curaçao's "djaluna…"; Wednesday is "diaranson".
 * Optional, e.g. "diaranson 19 november, 10:00". Helps older people more than a bare date.
 */
export const PAP_WEEKDAYS = ["diadomingo", "dialuna", "diamars", "diaranson", "diahuebs", "diabierna", "diasabra"];

/**
 * Same ids as CATEGORY_LIST_NAMES; list row titles ≤ 24. The nine active categories first (17 Nov 2026);
 * the merged ones stay for their old requests. "Piscina y hardin" is new (Pool & Garden, from the
 * existing "Piscina" and "Hardin").
 */
export const CATEGORY_LIST_NAMES_PAP: Record<string, string> = {
  "cat-000": "Mantenemento general",
  "cat-001": "Plomeria",
  "cat-002": "Electricidad",
  "cat-003": "Airco",
  "cat-012": "Aparato di cas",
  "cat-009": "Piscina y hardin",
  "cat-010": "Limpiesa",
  "cat-016": "Control di plaga",
  "cat-015": "Dak",
  // Merged (inactive) categories.
  "cat-004": "Pintura",
  "cat-005": "Tegel y vloer",
  "cat-006": "Carpinteria",
  "cat-007": "Construccion",
  "cat-008": "Hardin",
  "cat-014": "Sistema di seguridad",
  "cat-011": "Mudansa y transporte",
  "cat-013": "Electronica di cas",
  "cat-099": "Otro trabou di cas",
};
