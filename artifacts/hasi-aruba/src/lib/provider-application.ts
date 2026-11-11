/**
 * Screening questions asked on the provider application ("How you work" step).
 *
 * One list drives both the application form and the admin review, so a question
 * added here shows up in both. Answers are stored as short option codes.
 */

export type Lang = 'en' | 'es';
type Text = Record<Lang, string>;

export interface ApplicationOption {
  code: string;
  label: Text;
}

export interface ApplicationQuestion {
  id: string;
  type: 'single' | 'multi';
  required: boolean;
  /** Only asked when the applicant picked an air-conditioning service. */
  acOnly?: boolean;
  /** Short label used in the admin review. */
  adminLabel: string;
  label: Text;
  hint?: Text;
  options: ApplicationOption[];
}

export type ApplicationAnswers = Record<string, string | string[]>;

export const APPLICATION_NOTES_MAX = 600;

export const APPLICATION_QUESTIONS: ApplicationQuestion[] = [
  {
    id: 'registration',
    type: 'single',
    required: true,
    adminLabel: 'Registration',
    label: { en: 'How are you registered?', es: '¿Cómo estás registrado?' },
    hint: {
      en: 'You need a persoonsnummer to be paid. Your personal one is fine, you do not need a company.',
      es: 'Necesitas un persoonsnummer para cobrar. El personal es suficiente, no necesitas una empresa.',
    },
    options: [
      { code: 'personal', label: { en: 'I have a persoonsnummer', es: 'Tengo persoonsnummer' } },
      { code: 'business', label: { en: 'I have a registered business', es: 'Tengo un negocio registrado' } },
      { code: 'none', label: { en: 'Not yet', es: 'Todavía no' } },
    ],
  },
  {
    id: 'days',
    type: 'multi',
    required: true,
    adminLabel: 'Days available',
    label: { en: 'Which days can you usually work?', es: '¿Qué días puedes trabajar normalmente?' },
    hint: { en: 'Pick every day that works for you.', es: 'Marca todos los días que te funcionan.' },
    options: [
      { code: 'mon', label: { en: 'Mon', es: 'Lun' } },
      { code: 'tue', label: { en: 'Tue', es: 'Mar' } },
      { code: 'wed', label: { en: 'Wed', es: 'Mié' } },
      { code: 'thu', label: { en: 'Thu', es: 'Jue' } },
      { code: 'fri', label: { en: 'Fri', es: 'Vie' } },
      { code: 'sat', label: { en: 'Sat', es: 'Sáb' } },
      { code: 'sun', label: { en: 'Sun', es: 'Dom' } },
    ],
  },
  {
    id: 'times',
    type: 'multi',
    required: true,
    adminLabel: 'Times available',
    label: { en: 'What times of day?', es: '¿En qué horario?' },
    hint: { en: 'Most jobs come in during the day.', es: 'La mayoría de los trabajos llegan durante el día.' },
    options: [
      { code: 'morning', label: { en: 'Morning (8–12)', es: 'Mañana (8–12)' } },
      { code: 'afternoon', label: { en: 'Afternoon (12–5)', es: 'Tarde (12–5)' } },
      { code: 'evening', label: { en: 'Evening (after 5)', es: 'Noche (después de las 5)' } },
      { code: 'emergency', label: { en: 'Urgent calls, any hour', es: 'Urgencias, a cualquier hora' } },
    ],
  },
  {
    id: 'responseSpeed',
    type: 'single',
    required: true,
    adminLabel: 'Can start a job',
    label: { en: 'When a job comes in, how soon can you usually be there?', es: 'Cuando llega un trabajo, ¿qué tan pronto puedes estar ahí?' },
    options: [
      { code: '2h', label: { en: 'Within 2 hours', es: 'En menos de 2 horas' } },
      { code: 'sameDay', label: { en: 'The same day', es: 'El mismo día' } },
      { code: 'nextDay', label: { en: 'The next day', es: 'Al día siguiente' } },
      { code: 'fewDays', label: { en: 'I need a few days’ notice', es: 'Necesito unos días de aviso' } },
    ],
  },
  {
    id: 'transport',
    type: 'single',
    required: true,
    adminLabel: 'Transport',
    label: { en: 'Do you have your own transport?', es: '¿Tienes transporte propio?' },
    options: [
      { code: 'car', label: { en: 'Car, van or pickup', es: 'Carro, van o pickup' } },
      { code: 'scooter', label: { en: 'Scooter or motorbike', es: 'Scooter o moto' } },
      { code: 'none', label: { en: 'No', es: 'No' } },
    ],
  },
  {
    id: 'tools',
    type: 'single',
    required: true,
    adminLabel: 'Tools',
    label: { en: 'Do you have your own tools?', es: '¿Tienes tus propias herramientas?' },
    options: [
      { code: 'all', label: { en: 'Everything I need', es: 'Todo lo que necesito' } },
      { code: 'basic', label: { en: 'The basics', es: 'Lo básico' } },
      { code: 'none', label: { en: 'No', es: 'No' } },
    ],
  },
  {
    id: 'experience',
    type: 'single',
    required: true,
    adminLabel: 'Experience',
    label: { en: 'How long have you done this work?', es: '¿Cuánto tiempo llevas haciendo este trabajo?' },
    options: [
      { code: 'lt1', label: { en: 'Under 1 year', es: 'Menos de 1 año' } },
      { code: '1-3', label: { en: '1–3 years', es: '1–3 años' } },
      { code: '3-5', label: { en: '3–5 years', es: '3–5 años' } },
      { code: '5-10', label: { en: '5–10 years', es: '5–10 años' } },
      { code: '10+', label: { en: 'Over 10 years', es: 'Más de 10 años' } },
    ],
  },
  {
    id: 'acWork',
    type: 'multi',
    required: true,
    acOnly: true,
    adminLabel: 'AC work',
    label: { en: 'Which air-conditioning work can you do?', es: '¿Qué trabajos de aire acondicionado puedes hacer?' },
    hint: { en: 'You picked air conditioning. Tell us what you are comfortable with.', es: 'Elegiste aire acondicionado. Dinos qué manejas bien.' },
    options: [
      { code: 'cleaning', label: { en: 'Cleaning and servicing', es: 'Limpieza y mantenimiento' } },
      { code: 'repair', label: { en: 'Fault-finding and repair', es: 'Diagnóstico y reparación' } },
      { code: 'gas', label: { en: 'Gas refill and leak repair', es: 'Recarga de gas y fugas' } },
      { code: 'install', label: { en: 'Installing new units', es: 'Instalación de equipos nuevos' } },
    ],
  },
  {
    id: 'photos',
    type: 'single',
    required: true,
    adminLabel: 'Sends before/after photos',
    label: { en: 'Can you send before and after photos of every job from your phone?', es: '¿Puedes enviar fotos de antes y después de cada trabajo desde tu teléfono?' },
    hint: { en: 'Photos are how a finished job gets approved for payment.', es: 'Con las fotos se aprueba el pago del trabajo terminado.' },
    options: [
      { code: 'yes', label: { en: 'Yes', es: 'Sí' } },
      { code: 'no', label: { en: 'No', es: 'No' } },
    ],
  },
];

/** True when one of the chosen service categories is air conditioning. */
export function hasAcCategory(categories: { id: string; slug?: string; name: string }[], chosenIds: string[]): boolean {
  return categories.some(
    c => chosenIds.includes(c.id) && (/(^|-)(ac|air)(-|$)/.test(c.slug ?? '') || /air condition/i.test(c.name)),
  );
}

/** The questions that apply to this applicant. */
export function questionsFor(includeAc: boolean): ApplicationQuestion[] {
  return APPLICATION_QUESTIONS.filter(q => !q.acOnly || includeAc);
}

/** Safely read stored answers (a JSON string) back into an object. */
export function parseApplicationAnswers(raw: string | null | undefined): ApplicationAnswers | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as ApplicationAnswers) : null;
  } catch {
    return null;
  }
}

/** Answers as readable English rows for the admin review. */
export function describeApplicationAnswers(answers: ApplicationAnswers): { id: string; label: string; value: string }[] {
  const rows: { id: string; label: string; value: string }[] = [];
  for (const q of APPLICATION_QUESTIONS) {
    const raw = answers[q.id];
    if (raw === undefined) continue;
    const codes = Array.isArray(raw) ? raw : [raw];
    const value = codes.map(code => q.options.find(o => o.code === code)?.label.en ?? code).join(', ');
    if (value) rows.push({ id: q.id, label: q.adminLabel, value });
  }
  return rows;
}
