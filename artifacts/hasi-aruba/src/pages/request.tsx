import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useI18n } from '@/contexts/i18n-context';
import { useListCategories, useListAreas, useSubmitRequest, useGetRequestStatus, getGetRequestStatusQueryKey } from '@workspace/api-client-react';
import { PageHead } from '@/components/PageHead';
import { Form, FormControl, FormField, FormItem, FormLabel, FormDescription, useFormField } from '@/components/ui/form';
import { PhoneInput } from '@/components/ui/phone-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  ArrowRight, ArrowLeft, BadgeCheck, Check, CircleAlert, ClipboardList, Clock, DoorOpen, FileText, ImagePlus,
  Loader2, Lock, MessageCircle, Pencil, Siren, Snowflake, UserRound, UserRoundCheck, X, Zap, type LucideIcon,
} from 'lucide-react';
import { InstallBanner } from '@/components/install-banner';
import { useHistoryState } from 'wouter/use-browser-location';
import { Link, useLocation, useSearch } from 'wouter';
import { categoryDescription, currentCategoryFor } from '@/lib/service-categories';
import { saveRequest } from '@/hooks/useRequestHistory';
import { BTN_PRIMARY, BTN_QUIET, CARD, EDGE, FIELD, LABEL, PHONE, SUBFORM } from '@/components/customer/coast';
import { H3, MID, OVERLAP, PANEL, PageBand, PublicPage, Stepper, Steps } from '@/components/island/page';
import { tileIcon, tiles } from '@/components/island/service-tiles';
import { homeCopy } from '@/components/island/home-copy';

// ── Schema ─────────────────────────────────────────────────────────────────
const requestSchema = z.object({
  preferredLanguage: z.string().default('en'),
  // title is auto-generated before submit — not shown to the user
  fullName: z.string().min(1, 'First name is required'),
  whatsapp: z.string().min(8, 'WhatsApp number is required'),
  email: z.string().email('Please enter a valid email address'),
  categoryId: z.string().min(1, 'Please select a service'),
  subcategoryId: z.string().optional(),
  areaId: z.string().min(1, 'Please select an area'),
  plumbingIssue: z.string().optional(),
  plumbingLocation: z.string().optional(),
  description: z.string().min(10, 'Please describe what you need (at least 10 characters)'),
  preferredDate: z.string().optional(),
  budgetAwg: z.string().optional(),
  uploadTokenIds: z.array(z.string()).optional(),
  agreeToTerms: z.boolean().refine((val) => val === true, 'You must agree to the terms'),
  // On-call optional fields
  contactPerson: z.string().optional(),
  contactNumberOncall: z.string().optional(),
  accessInstructionsOncall: z.string().optional(),
  mapLinkOncall: z.string().optional(),
  preferredHourlyRateAwg: z.string().optional(),
  maxAuthorizedAmountAwg: z.string().optional(),
  // AC-specific fields (shown when categoryId === 'cat-003')
  numAcUnits: z.string().optional(),
  acDetails: z.string().optional(),
  // Inspection preference — customer must explicitly choose; no default so providers see a real answer
  inspectionAccepted: z.boolean({ required_error: 'Please choose an inspection preference' }),
}).superRefine((data, ctx) => {
  if (data.categoryId === 'cat-003') {
    const n = Number(data.numAcUnits ?? '');
    if (!data.numAcUnits || !Number.isInteger(n) || n < 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Number of AC units is required and must be a whole number of at least 1',
        path: ['numAcUnits'],
      });
    }
  }
  if (data.categoryId === 'cat-001') {
    if (!data.plumbingIssue) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Please select the plumbing issue',
        path: ['plumbingIssue'],
      });
    }
    if (!data.plumbingLocation) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Please select where the problem is',
        path: ['plumbingLocation'],
      });
    }
  }
});

type RequestFormData = z.infer<typeof requestSchema>;

// ── PhotoUpload ─────────────────────────────────────────────────────────────
interface UploadedPhoto {
  id: string;
  previewUrl: string;
  objectPath: string;
  uploadTokenId: string;
  uploading: boolean;
  error?: string;
  mimeType?: string; // used to detect video blob URLs for preview
}

const PLUMBING_ISSUES = [
  'Clogged Drain',
  'Drain Cleaning',
  'Toilet Problem',
  'Faucet / Sink',
  'Water Leak',
  'Shower',
  'Pipe Problem',
  'Water Heater',
  'Water Pressure',
  'Other',
];

const PLUMBING_LOCATIONS = [
  'Kitchen',
  'Bathroom',
  'Shower',
  'Laundry area',
  'Outdoor area',
  'Water heater area',
  'Other',
];

function normalizeServiceValue(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

// ── Words this page adds (the rest come from the shared dictionary) ─────────
const COPY = {
  en: {
    lede: 'Tell us about the job. Local professionals reply with prices, and you choose.',
    progress: 'Your progress',
    steps: ['The job', 'Your details', 'Sent'],
    good: 'Good to know',
    reassure: [
      ['Free to send', 'Asking for prices costs nothing.'],
      ['About 2 minutes', 'Two short steps. Photos are optional.'],
      ['No account needed', 'You follow your request from a link in your email.'],
      ['Your details stay private', 'Your request is not shown publicly. Only matched professionals see it.'],
    ],
    track: 'Track an existing request',
    optional: 'optional',
    servicesError: 'We could not load the services.',
    servicesEmpty: 'No services are available right now.',
    areasLoading: 'Loading areas…',
    areasError: 'We could not load the areas.',
    plumbing: 'Plumbing request details',
    plumbingNote: 'This context is included with your request so local professionals can understand the job faster.',
    issue: 'What plumbing problem do you have?',
    issuePick: 'Select the closest issue',
    where: 'Where is the problem?',
    wherePick: 'Select the location',
    urgent: 'Mark this as an urgent plumbing request',
    urgentNote: 'Available professionals can identify it as a priority. Response times are not guaranteed.',
    ac: 'Air conditioning details',
    acBrand: 'e.g. LG, Midea, Carrier',
    timing: 'Service type',
    standard: 'Standard',
    standardNote: 'Receive quotes and choose a provider',
    onCall: 'On-Call (urgent)',
    onCallNote: 'A provider comes now or ASAP',
    onCallTitle: 'On-call details',
    contactPerson: 'On-site contact person',
    contactPersonEg: 'e.g. John Smith',
    contactPhone: 'Contact phone',
    access: 'Access instructions',
    accessEg: 'Gate code, key under...',
    mapLink: 'Map link',
    hourly: 'Preferred hourly rate (AWG)',
    maxAmount: 'Max authorized amount (AWG)',
    photo: 'Photo',
    video: 'Video',
    removePhoto: 'Remove',
    uploading: 'Uploading…',
    uploadFailed: 'Upload failed',
    need: 'Still needed:',
    needService: 'a service',
    needPlumbing: 'the plumbing details',
    needAc: 'the number of AC units',
    needArea: 'your area',
    needDescription: 'a short description (10 characters or more)',
    needInspection: 'your inspection choice',
    review: 'Check your request',
    edit: 'Edit',
    job: 'The job',
    units: 'AC units',
    urgentTag: 'Urgent',
    files: 'Photos and videos',
    none: 'None added',
    photosBusy: 'Your photos are still uploading. One moment.',
    sending: 'Sending your request…',
    sent: 'What you sent',
    nextUp: 'What happens next',
    required: 'This field is required',
  },
  es: {
    lede: 'Cuéntanos el trabajo. Profesionales locales te envían sus precios y tú eliges.',
    progress: 'Tu progreso',
    steps: ['El trabajo', 'Tus datos', 'Enviada'],
    good: 'Bueno saber',
    reassure: [
      ['Gratis', 'Pedir precios no cuesta nada.'],
      ['Unos 2 minutos', 'Dos pasos cortos. Las fotos son opcionales.'],
      ['Sin crear una cuenta', 'Sigues tu solicitud desde un enlace en tu correo.'],
      ['Tus datos son privados', 'Tu solicitud no se publica. Solo la ven los profesionales seleccionados para ella.'],
    ],
    track: 'Seguir una solicitud existente',
    optional: 'opcional',
    servicesError: 'No pudimos cargar los servicios.',
    servicesEmpty: 'No hay servicios disponibles en este momento.',
    areasLoading: 'Cargando áreas…',
    areasError: 'No pudimos cargar las áreas.',
    plumbing: 'Detalles de plomería',
    plumbingNote: 'Esta información se incluye en tu solicitud para que los profesionales entiendan el trabajo más rápido.',
    issue: '¿Qué problema de plomería tienes?',
    issuePick: 'Elige el más parecido',
    where: '¿Dónde está el problema?',
    wherePick: 'Elige el lugar',
    urgent: 'Marcar como solicitud urgente de plomería',
    urgentNote: 'Los profesionales disponibles la verán como prioridad. No se garantizan tiempos de respuesta.',
    ac: 'Detalles del aire acondicionado',
    acBrand: 'Ej. LG, Midea, Carrier',
    timing: 'Tipo de servicio',
    standard: 'Estándar',
    standardNote: 'Recibe cotizaciones y elige un proveedor',
    onCall: 'On-Call (urgente)',
    onCallNote: 'Un proveedor llega ahora o lo antes posible',
    onCallTitle: 'Detalles de on-call',
    contactPerson: 'Persona de contacto en sitio',
    contactPersonEg: 'Ej. Juan Pérez',
    contactPhone: 'Teléfono de contacto',
    access: 'Instrucciones de acceso',
    accessEg: 'Código de portón, llave debajo de...',
    mapLink: 'Enlace de mapa',
    hourly: 'Tarifa/hora preferida (AWG)',
    maxAmount: 'Monto máx. autorizado (AWG)',
    photo: 'Foto',
    video: 'Video',
    removePhoto: 'Quitar',
    uploading: 'Subiendo…',
    uploadFailed: 'No se pudo subir',
    need: 'Falta:',
    needService: 'un servicio',
    needPlumbing: 'los detalles de plomería',
    needAc: 'el número de unidades de aire',
    needArea: 'tu área',
    needDescription: 'una descripción corta (10 caracteres o más)',
    needInspection: 'tu respuesta sobre la visita de inspección',
    review: 'Revisa tu solicitud',
    edit: 'Editar',
    job: 'El trabajo',
    units: 'Unidades de aire',
    urgentTag: 'Urgente',
    files: 'Fotos y videos',
    none: 'Ninguna',
    photosBusy: 'Tus fotos se están subiendo. Un momento.',
    sending: 'Enviando tu solicitud…',
    sent: 'Lo que enviaste',
    nextUp: 'Qué sigue',
    required: 'Este campo es obligatorio',
  },
} as const;

/** Spanish names for the plumbing choices. The value sent with the request stays the English one. */
const PLUMBING_ES: Record<string, string> = {
  'Clogged Drain': 'Desagüe tapado',
  'Drain Cleaning': 'Limpieza de desagüe',
  'Toilet Problem': 'Problema con el inodoro',
  'Faucet / Sink': 'Grifo / lavamanos',
  'Water Leak': 'Fuga de agua',
  'Shower': 'Ducha',
  'Pipe Problem': 'Problema de tubería',
  'Water Heater': 'Calentador de agua',
  'Water Pressure': 'Presión de agua',
  'Other': 'Otro',
  'Kitchen': 'Cocina',
  'Bathroom': 'Baño',
  'Laundry area': 'Área de lavandería',
  'Outdoor area': 'Área exterior',
  'Water heater area': 'Área del calentador de agua',
};

/** The form's own messages (written in the schema above), in Spanish. */
const ERRORS_ES: Record<string, string> = {
  'First name is required': 'Escribe tu nombre',
  'WhatsApp number is required': 'Escribe tu número de WhatsApp',
  'Please enter a valid email address': 'Escribe un correo electrónico válido',
  'Please select a service': 'Elige un servicio',
  'Please select an area': 'Elige un área',
  'Please describe what you need (at least 10 characters)': 'Describe lo que necesitas (al menos 10 caracteres)',
  'You must agree to the terms': 'Debes aceptar los términos',
  'Number of AC units is required and must be a whole number of at least 1': 'Indica cuántas unidades de aire son (un número entero, mínimo 1)',
  'Please select the plumbing issue': 'Elige el problema de plomería',
  'Please select where the problem is': 'Elige dónde está el problema',
  'Please choose an inspection preference': 'Elige una opción para la visita de inspección',
};

function useErrorText() {
  const { lang } = useI18n();
  return (message: unknown) => {
    const text = String(message ?? '');
    if (text === 'Required') return COPY[lang].required;
    return lang === 'es' ? ERRORS_ES[text] ?? text : text;
  };
}

// ── Form pieces in the Coastline style ──────────────────────────────────────
const AREA = FIELD.replace('h-12', 'min-h-[120px] resize-none py-3 leading-[1.5]');
const SELECT = `h-12 rounded-[12px] ${EDGE} bg-white px-3.5 text-base text-hasi-navy shadow-none transition-[border-color] duration-150 hover:border-hasi-navy focus:ring-0 data-[placeholder]:text-[#62758A] data-[state=open]:border-hasi-aqua-ink aria-[invalid=true]:border-[#B42318] aria-[invalid=true]:bg-[#FFF7F6] disabled:border-[#B5C0CA] disabled:bg-hasi-sand disabled:opacity-100 [&>svg]:h-5 [&>svg]:w-5 [&>svg]:text-hasi-navy [&>svg]:opacity-100`;
const SELECT_LIST = 'rounded-[14px] border-[#6F8296] bg-white p-1 text-hasi-navy shadow-[0_12px_32px_rgba(6,43,79,0.16)]';
const SELECT_ITEM = 'min-h-11 rounded-[10px] pl-3 text-base focus:bg-hasi-light-aqua focus:text-hasi-navy';
const PHONE_WRONG = 'border-[#B42318] hover:border-[#B42318]';
const HINT = 'text-[14px] leading-[1.45] text-[#3E546A]';
const ERROR = 'text-[14px] font-semibold leading-[1.4] text-[#B42318]';
const LEGEND = 'block font-display text-[18px] font-[650] leading-[1.25] tracking-[-0.015em] text-hasi-navy';
/** One question of the form: a rule above and room around it, so each reads as its own block. */
const ASK = 'border-t border-hasi-line pt-7';
const SMALL_TILE = 'grid h-10 w-10 flex-none place-items-center rounded-[13px_13px_13px_4px] bg-hasi-light-aqua text-hasi-aqua-ink transition-[background-color,color] duration-150 group-has-[:checked]:bg-hasi-aqua-ink group-has-[:checked]:text-white';
// Picked = a thicker aqua edge, an aqua fill, a solid icon and a tick or a filled dot: never colour alone.
const CHOICE = `group relative flex min-h-[60px] cursor-pointer items-center gap-3 rounded-[14px_14px_14px_5px] ${EDGE} bg-white p-2.5 pr-3 text-left transition-[border-color,background-color,box-shadow] duration-150 hover:border-hasi-navy hover:bg-hasi-off-white has-[:checked]:border-hasi-aqua-ink has-[:checked]:bg-[#DDF5F1] has-[:checked]:shadow-[inset_0_0_0_1.5px_var(--hasi-aqua-ink)] has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-hasi-aqua-ink`;
/** A tile in a two-column grid on a phone: the icon sits above the name, so long names get the full width. */
const CHOICE_STACK = 'min-[360px]:max-sm:flex-col min-[360px]:max-sm:items-start min-[360px]:max-sm:gap-2 min-[360px]:max-sm:p-3';
const TICK = 'pointer-events-none absolute -right-2 -top-2 grid h-6 w-6 scale-0 place-items-center rounded-full bg-hasi-aqua-ink text-white shadow-[0_0_0_2px_white] transition-transform duration-150 group-has-[:checked]:scale-100';

/** A card you pick: a real radio button under the whole card, so keyboard and screen readers get the native control. */
function Choice({ icon: Icon, title, text, dot, stack, ...input }: {
  icon: LucideIcon; title: ReactNode; text?: ReactNode; dot?: boolean; stack?: boolean;
} & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={stack ? `${CHOICE} ${CHOICE_STACK}` : CHOICE}>
      <input type="radio" {...input} className="absolute inset-0 z-[1] h-full w-full cursor-pointer appearance-none rounded-[inherit] opacity-0" />
      <span aria-hidden="true" className={SMALL_TILE}><Icon className="h-5 w-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[15px] font-semibold leading-[1.25] text-hasi-navy">{title}</span>
        {text && <span className="mt-0.5 block text-[14px] leading-[1.4] text-[#3E546A]">{text}</span>}
      </span>
      {dot ? (
        <span aria-hidden="true" className="grid h-[22px] w-[22px] flex-none place-items-center rounded-full border-2 border-[#6F8296] bg-white group-has-[:checked]:border-hasi-aqua-ink">
          <i className="h-3 w-3 scale-0 rounded-full bg-hasi-aqua-ink transition-transform duration-150 group-has-[:checked]:scale-100" />
        </span>
      ) : (
        <span aria-hidden="true" className={TICK}><Check strokeWidth={3.5} className="h-3.5 w-3.5" /></span>
      )}
    </label>
  );
}

/** The message under a field, in the visitor's language. */
function FieldError() {
  const { error, formMessageId } = useFormField();
  const say = useErrorText();
  if (!error?.message) return null;
  return <p id={formMessageId} className={ERROR}>{say(error.message)}</p>;
}

/** A label, a control and its message for the fields kept outside the shared form helper. */
function Extra({ label, optional, error, children }: {
  label: ReactNode; optional?: string; error?: ReactNode; children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-2">
      <label htmlFor={id} className={LABEL}>
        {label}{optional && <span className="font-normal text-[#3E546A]"> ({optional})</span>}
      </label>
      {children(id)}
      {error && <p className={ERROR}>{error}</p>}
    </div>
  );
}

function PhotoUpload({
  photos,
  onChange,
}: {
  photos: UploadedPhoto[];
  onChange: (photos: UploadedPhoto[]) => void;
}) {
  const { t, lang } = useI18n();
  const c = COPY[lang];
  const inputRef = useRef<HTMLInputElement>(null);

  const uploadFile = async (file: File): Promise<{ objectPath: string; uploadTokenId: string }> => {
    const metaRes = await fetch('/api/storage/uploads/request-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type }),
    });
    if (!metaRes.ok) throw new Error('Failed to get upload URL');
    const { uploadURL, objectPath, uploadTokenId } = await metaRes.json() as {
      uploadURL: string; objectPath: string; uploadTokenId: string;
    };
    const uploadRes = await fetch(uploadURL, {
      method: 'PUT',
      headers: { 'Content-Type': file.type },
      body: file,
    });
    if (!uploadRes.ok) throw new Error('Upload failed');
    return { objectPath, uploadTokenId };
  };

  const handleFiles = async (files: FileList) => {
    const remaining = 10 - photos.length;
    const toProcess = Array.from(files).slice(0, remaining);
    if (toProcess.length === 0) return;

    const newPhotos: UploadedPhoto[] = toProcess.map((file) => ({
      id: Math.random().toString(36).slice(2),
      previewUrl: URL.createObjectURL(file),
      objectPath: '',
      uploadTokenId: '',
      uploading: true,
      mimeType: file.type,
    }));

    const updated = [...photos, ...newPhotos];
    onChange(updated);

    for (let i = 0; i < toProcess.length; i++) {
      const file = toProcess[i];
      const photo = newPhotos[i];
      try {
        const { objectPath, uploadTokenId } = await uploadFile(file);
        const next = updated.map((p) =>
          p.id === photo.id ? { ...p, uploading: false, objectPath, uploadTokenId } : p
        );
        onChange(next);
        updated.splice(0, updated.length, ...next);
      } catch {
        const next = updated.map((p) =>
          p.id === photo.id ? { ...p, uploading: false, error: 'Upload failed' } : p
        );
        onChange(next);
        updated.splice(0, updated.length, ...next);
      }
    }
  };

  const remove = (id: string) => {
    onChange(photos.filter((p) => p.id !== id));
  };

  return (
    <div className="space-y-3">
      <ul className="m-0 grid list-none grid-cols-3 gap-2.5 p-0 sm:grid-cols-5">
        {photos.map((photo, i) => {
          const name = `${photo.mimeType?.startsWith('video/') ? c.video : c.photo} ${i + 1}`;
          return (
            <li key={photo.id} className="relative aspect-square overflow-hidden rounded-[14px_14px_14px_5px] border-[1.5px] border-[#6F8296] bg-hasi-sand">
              {photo.mimeType?.startsWith('video/') ? (
                <video src={photo.previewUrl} className="h-full w-full object-cover" muted playsInline aria-label={name} />
              ) : (
                <img src={photo.previewUrl} alt={name} className="h-full w-full object-cover" />
              )}
              {photo.uploading && (
                <div role="status" className="absolute inset-0 grid place-items-center bg-hasi-navy/60">
                  <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin text-white motion-reduce:animate-none" />
                  <span className="sr-only">{c.uploading}</span>
                </div>
              )}
              {photo.error && (
                <div role="alert" className="absolute inset-0 flex flex-col items-center justify-end gap-1 bg-[#8F1D14]/90 px-1 pb-2 text-center text-[12px] font-semibold leading-tight text-white">
                  <CircleAlert aria-hidden="true" className="h-5 w-5" />
                  {c.uploadFailed}
                </div>
              )}
              {!photo.uploading && (
                <button
                  type="button"
                  onClick={() => remove(photo.id)}
                  aria-label={`${c.removePhoto} ${name}`}
                  className="group/x absolute right-0 top-0 grid h-11 w-11 place-items-center"
                >
                  <span className="grid h-7 w-7 place-items-center rounded-full bg-hasi-navy/85 text-white transition-[background-color] duration-150 group-hover/x:bg-hasi-navy">
                    <X aria-hidden="true" className="h-4 w-4" />
                  </span>
                </button>
              )}
            </li>
          );
        })}

        {photos.length < 10 && (
          <li>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex aspect-square w-full touch-manipulation flex-col items-center justify-center gap-1.5 rounded-[14px_14px_14px_5px] border-2 border-dashed border-[#6F8296] bg-hasi-off-white text-hasi-aqua-ink transition-[border-color,background-color] duration-150 hover:border-hasi-aqua-ink hover:bg-hasi-light-aqua focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-hasi-aqua-ink"
            >
              <ImagePlus aria-hidden="true" className="h-6 w-6" />
              <span className="text-[14px] font-semibold">{t('request.photos.add')}</span>
            </button>
          </li>
        )}
      </ul>

      {/* accept="image/*" without capture lets mobile users choose camera or gallery; video types added for video uploads */}
      <input
        ref={inputRef}
        type="file"
        accept="image/*,video/mp4,video/quicktime,video/webm,video/x-m4v"
        multiple
        className="hidden"
        onChange={(e) => e.target.files && handleFiles(e.target.files)}
      />

      <p className={`${HINT} pt-2.5`}>{t('request.photos.hint')}</p>
    </div>
  );
}

// ── Main page ───────────────────────────────────────────────────────────────
export default function RequestPage() {
  const { t, lang } = useI18n();
  const search = useSearch();
  // Keep job details out of the URL and analytics query strings.
  const entry = useHistoryState<{ homeDescription?: unknown } | null>();
  useEffect(() => { window.scrollTo(0, 0); }, []);
  const [, navigate] = useLocation();
  const searchParams = new URLSearchParams(search);
  const preferredProviderId = searchParams.get('provider') ?? undefined;
  const preferredProviderName = searchParams.get('providerName') ?? undefined;
  const requestedCategory = searchParams.get('category') ?? undefined;
  const requestedIssue = searchParams.get('issue') ?? undefined;
  const [isUrgent, setIsUrgent] = useState(searchParams.get('priority') === 'urgent');

  const [step, setStep] = useState(1);
  const [timingType, setTimingType] = useState<'standard' | 'on_call'>('standard');
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [submittedRequest, setSubmittedRequest] = useState<{
    requestNumber: string;
    statusToken: string;
  } | null>(null);

  const { data: categories, isLoading: categoriesLoading, isError: categoriesError, refetch: reloadCategories } = useListCategories();
  const { data: areas, isLoading: areasLoading, isError: areasError, refetch: reloadAreas } = useListAreas();
  const submitRequest = useSubmitRequest();

  const form = useForm<RequestFormData>({
    resolver: zodResolver(requestSchema),
    defaultValues: {
      preferredLanguage: lang,
      categoryId: categories?.find((item) => item.id === requestedCategory)?.id ?? '',
      subcategoryId: '',
      areaId: '',
      description: typeof entry?.homeDescription === 'string' ? entry.homeDescription.slice(0, 250) : '',
      plumbingIssue: '',
      plumbingLocation: '',
      agreeToTerms: false,
      // inspectionAccepted intentionally has no default — customer must choose explicitly
    },
  });

  const selectedCategoryId = form.watch('categoryId');
  const selectedAreaId = form.watch('areaId');
  const description = form.watch('description');
  const inspectionAccepted = form.watch('inspectionAccepted');
  const plumbingIssue = form.watch('plumbingIssue');
  const plumbingLocation = form.watch('plumbingLocation');
  const numAcUnits = form.watch('numAcUnits');
  const selectedCategory = categories?.find((c) => c.id === selectedCategoryId);

  // Step 1 fields that must be valid before advancing
  const AC_CATEGORY_ID = 'cat-003';
  const PLUMBING_CATEGORY_ID = 'cat-001';
  const isAcCategory = selectedCategoryId === AC_CATEGORY_ID;
  const isPlumbingCategory = selectedCategoryId === PLUMBING_CATEGORY_ID || selectedCategory?.slug === 'plumbing';
  const canContinue = Boolean(
    selectedCategoryId &&
    selectedAreaId &&
    description?.trim().length >= 10 &&
    typeof inspectionAccepted === 'boolean' &&
    (!isAcCategory || (Number.isInteger(Number(numAcUnits)) && Number(numAcUnits) >= 1)) &&
    (!isPlumbingCategory || (plumbingIssue && plumbingLocation))
  );

  useEffect(() => {
    if (!categories || !requestedCategory) return;

    const category = categories.find((item) =>
      item.id === requestedCategory || item.slug === requestedCategory || normalizeServiceValue(item.name) === normalizeServiceValue(requestedCategory)
    );

    if (!category) {
      // An old category link (merged on 17 Nov 2026) or a plain word: go to the category that has it now.
      const current = currentCategoryFor(requestedCategory);
      if (current && current !== requestedCategory && categories.some((item) => item.id === current)) {
        const params = new URLSearchParams(search);
        params.set('category', current);
        navigate(`/request?${params.toString()}`, { replace: true });
      }
      return;
    }

    form.setValue('categoryId', category.id, { shouldValidate: true });

    if (requestedIssue && PLUMBING_ISSUES.includes(requestedIssue)) {
      form.setValue('plumbingIssue', requestedIssue, { shouldValidate: true });
      const matchingSubcategory = category.subcategories?.find((item) =>
        normalizeServiceValue(item.name) === normalizeServiceValue(requestedIssue)
      );
      form.setValue('subcategoryId', matchingSubcategory?.id);
    }
  }, [categories, form, requestedCategory, requestedIssue, search, navigate]);

  const step1Fields: Array<keyof RequestFormData> = [
    'categoryId', 'areaId', 'description', 'inspectionAccepted',
    ...(isAcCategory ? ['numAcUnits' as const] : []),
    ...(isPlumbingCategory ? ['plumbingIssue' as const, 'plumbingLocation' as const] : []),
  ];

  const handleNext = async () => {
    const valid = await form.trigger(step1Fields);
    if (valid) setStep(2);
  };

  const onSubmit = async (data: RequestFormData) => {
    // Auto-generate a title the backend requires (min 5 chars)
    const categoryLabel =
      (lang === 'es' ? selectedCategory?.nameEs : selectedCategory?.name) ?? 'Service';
    const contextLines = isPlumbingCategory
      ? [
        `Plumbing issue: ${data.plumbingIssue}`,
        `Problem location: ${data.plumbingLocation}`,
      ]
      : [];
    const descriptionWithContext = contextLines.length > 0
      ? `${contextLines.join('\n')}\n\n${data.description}`
      : data.description;
    const autoTitle = `${categoryLabel}${data.plumbingIssue ? ` – ${data.plumbingIssue}` : ''} – ${data.description.slice(0, 50)}`.slice(0, 120);

    const uploadTokenIds = photos
      .filter((p) => !p.uploading && !p.error && p.uploadTokenId)
      .map((p) => p.uploadTokenId);

    submitRequest.mutate(
      {
        data: {
          ...data,
          description: descriptionWithContext,
          title: autoTitle,
          subcategoryId: data.subcategoryId || undefined,
          address: undefined,
          isFlexibleDate: false,
          isUrgent: isUrgent || timingType === 'on_call',
          hasAccess: false,
          inspectionAccepted: data.inspectionAccepted,
          budgetAwg: data.budgetAwg ? Number(data.budgetAwg) : undefined,
          uploadTokenIds,
          // Pass through preferred provider if customer arrived via a provider's share link
          ...(preferredProviderId ? { preferredProviderId } : {}),
          // AC-specific fields
          ...(isAcCategory ? {
            numAcUnits: data.numAcUnits ? Number(data.numAcUnits) : undefined,
            acDetails: data.acDetails || undefined,
          } : {}),
          // On-call fields
          timingType,
          ...(timingType === 'on_call' ? {
            contactPerson: data.contactPerson || undefined,
            contactNumberOncall: data.contactNumberOncall || undefined,
            accessInstructionsOncall: data.accessInstructionsOncall || undefined,
            mapLinkOncall: data.mapLinkOncall || undefined,
            preferredHourlyRateAwg: data.preferredHourlyRateAwg ? Number(data.preferredHourlyRateAwg) : undefined,
            maxAuthorizedAmountAwg: data.maxAuthorizedAmountAwg ? Number(data.maxAuthorizedAmountAwg) : undefined,
          } : {}),
        } as Parameters<typeof submitRequest.mutate>[0]['data'],
      },
      {
        onSuccess: (response) => {
          setSubmittedRequest({
            requestNumber: response.requestNumber,
            statusToken: response.statusToken,
          });
          saveRequest({
            requestNumber: response.requestNumber,
            statusToken: response.statusToken,
            submittedAt: new Date().toISOString(),
          });
        },
      }
    );
  };

  // The WhatsApp button uses the status API's link: the real Hasi number with the request's
  // link code. The API leaves it out while WhatsApp is not connected, and then no button shows.
  const submittedToken = submittedRequest?.statusToken ?? '';
  const { data: submittedStatus } = useGetRequestStatus(submittedToken, {
    query: { queryKey: getGetRequestStatusQueryKey(submittedToken), enabled: !!submittedToken },
  });
  const whatsappLink = submittedStatus?.whatsappLink || null;

  // ── What the page shows ────────────────────────────────────────────────
  const c = COPY[lang];
  const say = useErrorText();
  const nameOf = (item?: { name: string; nameEs: string }) => (item ? (lang === 'es' ? item.nameEs : item.name) : '');
  const plumbingName = (value: string) => (lang === 'es' ? PLUMBING_ES[value] ?? value : value);
  const selectedArea = areas?.find((area) => area.id === selectedAreaId);
  const photosUploading = photos.some((p) => p.uploading);
  const missing = [
    !selectedCategoryId && c.needService,
    isPlumbingCategory && !(plumbingIssue && plumbingLocation) && c.needPlumbing,
    isAcCategory && !(Number.isInteger(Number(numAcUnits)) && Number(numAcUnits) >= 1) && c.needAc,
    !selectedAreaId && c.needArea,
    !(description?.trim().length >= 10) && c.needDescription,
    typeof inspectionAccepted !== 'boolean' && c.needInspection,
  ].filter(Boolean);

  // Each step starts at the top of the page, with the keyboard on its heading.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shown = submittedRequest ? 'sent' : `step-${step}`;
  const lastShown = useRef(shown);
  useEffect(() => {
    if (lastShown.current === shown) return;
    lastShown.current = shown;
    window.scrollTo(0, 0);
    headingRef.current?.focus({ preventScroll: true });
  }, [shown]);

  /** The request in the customer's own words: before sending (with Edit) and after. */
  const summary = (title: string, editable: boolean) => {
    const ServiceIcon = tileIcon(selectedCategoryId);
    const keptPhotos = photos.filter((p) => !p.error);
    const details = [
      isPlumbingCategory && plumbingIssue ? plumbingName(plumbingIssue) : '',
      isPlumbingCategory && plumbingLocation ? plumbingName(plumbingLocation) : '',
      isAcCategory && numAcUnits ? `${c.units}: ${numAcUnits}` : '',
      isAcCategory ? form.getValues('acDetails') ?? '' : '',
    ].filter(Boolean);
    const facts: [string, ReactNode][] = [
      [t('request.area'), nameOf(selectedArea)],
      [t('request.inspection'), inspectionAccepted ? t('request.inspection.yes') : t('request.inspection.no')],
      [c.timing, timingType === 'on_call' ? c.onCall : c.standard],
    ];
    return (
      <section className={editable ? SUBFORM : `${CARD} min-w-0 p-5 sm:p-8`} aria-label={title}>
        <div className="flex items-center justify-between gap-3">
          <h3 className={H3}>{title}</h3>
          {editable && (
            <button type="button" onClick={() => setStep(1)} className={`${BTN_QUIET} bg-white`}>
              <Pencil aria-hidden="true" className="h-4 w-4" />
              {c.edit}
            </button>
          )}
        </div>
        <div className="mt-4 flex items-start gap-3">
          <span aria-hidden="true" className="grid h-11 w-11 flex-none place-items-center rounded-[14px_14px_14px_5px] bg-hasi-light-aqua text-hasi-aqua-ink">
            <ServiceIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-[17px] font-semibold leading-[1.3] text-hasi-navy">
              {nameOf(selectedCategory)}
              {isUrgent && (
                <span className="ml-2 inline-flex items-center rounded-full bg-[#FDECEA] px-2.5 py-0.5 align-middle text-[13px] font-semibold text-[#8F1D14]">{c.urgentTag}</span>
              )}
            </p>
            {details.length > 0 && <p className={`${HINT} mt-0.5`}>{details.join(' · ')}</p>}
          </div>
        </div>
        <p className="mt-4 whitespace-pre-line break-words text-[16px] leading-[1.55] text-[#3E546A]">{description}</p>
        <dl className="mt-4 grid gap-x-6 gap-y-3 border-t border-hasi-line pt-4 sm:grid-cols-2">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[14px] text-[#3E546A]">{label}</dt>
              <dd className="m-0 text-[15px] font-semibold leading-[1.4] text-hasi-navy">{value}</dd>
            </div>
          ))}
          <div className="min-w-0 sm:col-span-2">
            <dt className="text-[14px] text-[#3E546A]">{c.files}</dt>
            <dd className="m-0 text-[15px] font-semibold leading-[1.4] text-hasi-navy">
              {keptPhotos.length === 0 ? c.none : (
                <span className="mt-1.5 flex flex-wrap gap-2">
                  {keptPhotos.map((photo, i) => (
                    photo.mimeType?.startsWith('video/') ? (
                      <video key={photo.id} src={photo.previewUrl} muted playsInline aria-label={`${c.video} ${i + 1}`} className="h-14 w-14 rounded-[10px_10px_10px_4px] object-cover" />
                    ) : (
                      <img key={photo.id} src={photo.previewUrl} alt={`${c.photo} ${i + 1}`} className="h-14 w-14 rounded-[10px_10px_10px_4px] object-cover" />
                    )
                  ))}
                </span>
              )}
            </dd>
          </div>
        </dl>
      </section>
    );
  };

  // ── Success screen ─────────────────────────────────────────────────────
  if (submittedRequest) {
    return (
      <PublicPage>
        <PageHead noIndex title="Request Submitted | Hasi Aruba" />
        <PageBand slim lift title={t('request.success.title')} lede={t('request.success.text')}>
          <Stepper steps={[...c.steps]} at={c.steps.length} label={c.progress} />
        </PageBand>
        <div className={`${MID} ${OVERLAP} pb-14 md:pb-20`}>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)] lg:items-start lg:gap-6">
            <div className="grid min-w-0 gap-5 lg:gap-6">
              <div className={`${CARD} p-5 sm:p-8`}>
                <p role="status" className="sr-only">{t('request.success.title')}</p>
                <div className="flex items-center gap-4">
                  <span aria-hidden="true" className="grid h-14 w-14 flex-none place-items-center rounded-full bg-hasi-warm-yellow text-hasi-navy">
                    <Check strokeWidth={3} className="h-7 w-7" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[15px] text-[#3E546A]">{t('request.success.number')}</p>
                    <p ref={headingRef} tabIndex={-1} className="break-all font-display text-[30px] font-bold leading-[1.1] tracking-[-0.02em] text-hasi-navy sm:text-[36px]">
                      {submittedRequest.requestNumber}
                    </p>
                  </div>
                </div>
                <div className="mt-6 grid gap-3 sm:grid-cols-2">
                  <Link href={`/status/${submittedRequest.statusToken}`} className={BTN_PRIMARY}>
                    {t('request.success.trackStatus')}
                    <ArrowRight aria-hidden="true" className="h-5 w-5" />
                  </Link>
                  {whatsappLink && (
                    <a href={whatsappLink} target="_blank" rel="noopener noreferrer" className={`${BTN_QUIET} min-h-[52px]`}>
                      <MessageCircle aria-hidden="true" className="h-5 w-5" />
                      {t('request.success.whatsapp')}
                    </a>
                  )}
                </div>
                <p className="mt-3">
                  <Link href="/find-request" className="text-link">{t('lostLink')}</Link>
                </p>
              </div>

              <div className={`${CARD} p-5 sm:p-8`}>
                <h2 className={`${H3} mb-5 text-[22px]`}>{c.nextUp}</h2>
                <Steps layout="column" items={homeCopy[lang].steps.slice(1).map(([title, text]) => ({ title, text }))} />
              </div>

              {/* PWA install prompt — shown after a successful submission */}
              <InstallBanner variant="customer" />
            </div>

            {summary(c.sent, false)}
          </div>
        </div>
      </PublicPage>
    );
  }

  // ── Form ───────────────────────────────────────────────────────────────
  const reassureIcons: LucideIcon[] = [BadgeCheck, Clock, UserRoundCheck, Lock];

  return (
    <PublicPage>
      <PageHead
        noIndex
        title="Submit a Maintenance Request | Hasi Aruba"
        description="Describe your maintenance job and receive responses from local professionals in Aruba."
      />
      <PageBand slim lift title={t('request.title')} lede={c.lede}>
        <Stepper steps={[...c.steps]} at={step - 1} label={c.progress} />
      </PageBand>

      <div className={`${MID} ${OVERLAP} pb-14 md:pb-20`}>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-6">

          {/* Reassurance: beside the form on wide screens, above it on a phone */}
          <aside aria-label={c.good} className="min-w-0 lg:sticky lg:top-24 lg:order-2">
            <div className={`${CARD} p-4 sm:p-5 lg:p-6`}>
              <h2 className={`${H3} hidden lg:block`}>{c.good}</h2>
              <ul className="m-0 grid list-none grid-cols-2 gap-x-3 gap-y-3.5 p-0 sm:grid-cols-4 lg:mt-5 lg:grid-cols-1 lg:gap-y-5">
                {c.reassure.map(([title, text], i) => {
                  const Icon = reassureIcons[i];
                  return (
                    <li key={title} className="flex items-center gap-2.5 lg:items-start lg:gap-3">
                      <span aria-hidden="true" className="grid h-9 w-9 flex-none place-items-center rounded-[12px_12px_12px_4px] bg-hasi-light-aqua text-hasi-aqua-ink lg:h-10 lg:w-10">
                        <Icon className="h-[18px] w-[18px] lg:h-5 lg:w-5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[14px] font-semibold leading-[1.25] text-hasi-navy lg:text-[16px]">{title}</span>
                        <span className="mt-0.5 hidden text-[14px] leading-[1.45] text-[#3E546A] lg:block">{text}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-4 border-t border-hasi-line pt-1 lg:mt-5 lg:pt-3">
                <Link href="/my-requests" className="text-link">
                  {c.track}
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              </p>
            </div>
          </aside>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className={`${CARD} min-w-0 p-5 sm:p-8`}>

              {/* Preferred provider banner — shown when arriving from a provider's share link */}
              {preferredProviderId && preferredProviderName && (
                <div className="mb-6 flex items-center gap-3 rounded-[14px_14px_14px_5px] bg-hasi-light-aqua p-3 pr-4">
                  <span aria-hidden="true" className="grid h-10 w-10 flex-none place-items-center rounded-full bg-white text-hasi-aqua-ink">
                    <UserRound className="h-5 w-5" />
                  </span>
                  <p className="min-w-0 break-words text-[15px] font-semibold text-hasi-navy">
                    {t('request.preferredProvider.banner').replace('{name}', preferredProviderName)}
                  </p>
                </div>
              )}

              <header className="mb-7">
                <h2 ref={headingRef} tabIndex={-1} className="font-display text-[26px] font-bold leading-[1.12] tracking-[-0.028em] text-hasi-navy sm:text-[30px]">
                  {step === 1 ? t('request.step1') : t('request.step2')}
                </h2>
                <p className="mt-1.5 text-[16px] leading-[1.5] text-[#3E546A]">
                  {step === 1 ? t('request.step1.desc') : t('request.step2.desc')}
                </p>
              </header>

              {/* ── STEP 1: Service details ── */}
              {step === 1 && (
                <div className="flex flex-col gap-7">

                  {/* Category */}
                  <FormField
                    control={form.control}
                    name="categoryId"
                    render={({ field }) => (
                      <FormItem className="space-y-3">
                        <p id="request-service-label" className={LEGEND}>{t('request.category')}</p>
                        {categoriesLoading ? (
                          <div role="status" className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:grid-cols-3">
                            <span className="sr-only">{homeCopy[lang].loading}</span>
                            {Array.from({ length: 9 }).map((_, i) => (
                              <span key={i} aria-hidden="true" className="h-[60px] animate-pulse rounded-[14px_14px_14px_5px] bg-hasi-sand motion-reduce:animate-none min-[360px]:max-sm:h-[96px]" />
                            ))}
                          </div>
                        ) : categoriesError || !categories?.length ? (
                          <div role="alert" className={`${PANEL} flex flex-wrap items-center justify-between gap-3 border border-hasi-line`}>
                            <p className="flex items-center gap-2.5 text-[15px] font-semibold text-hasi-navy">
                              <CircleAlert aria-hidden="true" className="h-5 w-5 flex-none text-[#B42318]" />
                              {categoriesError ? c.servicesError : c.servicesEmpty}
                            </p>
                            <button type="button" onClick={() => reloadCategories()} className={`${BTN_QUIET} bg-white`}>
                              {homeCopy[lang].retry}
                            </button>
                          </div>
                        ) : (
                          <FormControl>
                            <div role="radiogroup" aria-labelledby="request-service-label" className="grid auto-rows-fr grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:grid-cols-3">
                              {categories.map((cat) => (
                                <Choice
                                  key={cat.id}
                                  name="categoryId"
                                  value={cat.id}
                                  checked={field.value === cat.id}
                                  onChange={() => field.onChange(cat.id)}
                                  onBlur={field.onBlur}
                                  icon={tileIcon(cat.id)}
                                  title={tiles[cat.id]?.[lang] ?? nameOf(cat)}
                                  stack
                                />
                              ))}
                            </div>
                          </FormControl>
                        )}
                        <FormDescription className={HINT}>
                          {selectedCategory && <strong className="font-semibold text-hasi-navy">{nameOf(selectedCategory)}. </strong>}
                          <span data-testid="text-category-help">{categoryDescription(field.value, lang) ?? t('request.category.hint')}</span>
                        </FormDescription>
                        <FieldError />
                      </FormItem>
                    )}
                  />

                  {/* Plumbing-specific context */}
                  {isPlumbingCategory && (
                    <div className={`${SUBFORM} -mt-2 space-y-5`} data-testid="section-plumbing-request-details">
                      <div>
                        <p className={LEGEND}>{c.plumbing}</p>
                        <p className={`${HINT} mt-1`}>{c.plumbingNote}</p>
                      </div>
                      <FormField
                        control={form.control}
                        name="plumbingIssue"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className={LABEL}>{c.issue}</FormLabel>
                            <Select
                              onValueChange={(value) => {
                                field.onChange(value);
                                const matchingSubcategory = selectedCategory?.subcategories?.find((item) =>
                                  normalizeServiceValue(item.name) === normalizeServiceValue(value)
                                );
                                form.setValue('subcategoryId', matchingSubcategory?.id);
                              }}
                              value={field.value}
                            >
                              <FormControl>
                                <SelectTrigger className={SELECT} data-testid="select-plumbing-issue">
                                  <SelectValue placeholder={c.issuePick} />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent className={SELECT_LIST}>
                                {PLUMBING_ISSUES.map((issue) => (
                                  <SelectItem key={issue} value={issue} className={SELECT_ITEM}>{plumbingName(issue)}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <FieldError />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name="plumbingLocation"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className={LABEL}>{c.where}</FormLabel>
                            <Select onValueChange={field.onChange} value={field.value}>
                              <FormControl>
                                <SelectTrigger className={SELECT} data-testid="select-plumbing-location">
                                  <SelectValue placeholder={c.wherePick} />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent className={SELECT_LIST}>
                                {PLUMBING_LOCATIONS.map((location) => (
                                  <SelectItem key={location} value={location} className={SELECT_ITEM}>{plumbingName(location)}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <FieldError />
                          </FormItem>
                        )}
                      />
                      <button
                        type="button"
                        aria-pressed={isUrgent}
                        onClick={() => setIsUrgent((current) => !current)}
                        className={`flex min-h-[60px] w-full items-start gap-3 rounded-[14px_14px_14px_5px] border-[1.5px] p-3 text-left transition-[border-color,background-color,box-shadow] duration-150 ${
                          isUrgent ? 'border-[#B42318] bg-[#FDECEA] shadow-[inset_0_0_0_1.5px_#B42318]' : 'border-[#6F8296] bg-white hover:border-hasi-navy'
                        }`}
                        data-testid="button-toggle-urgent-request"
                      >
                        <span aria-hidden="true" className={`grid h-10 w-10 flex-none place-items-center rounded-[13px_13px_13px_4px] ${isUrgent ? 'bg-[#B42318] text-white' : 'bg-hasi-light-aqua text-hasi-aqua-ink'}`}>
                          <Siren className="h-5 w-5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] font-semibold leading-[1.25] text-hasi-navy">{c.urgent}</span>
                          <span className="mt-0.5 block text-[14px] leading-[1.4] text-[#3E546A]">{c.urgentNote}</span>
                        </span>
                        <span aria-hidden="true" className={`mt-0.5 grid h-[22px] w-[22px] flex-none place-items-center rounded-[6px] border-2 ${isUrgent ? 'border-[#B42318] bg-[#B42318] text-white' : 'border-[#6F8296] bg-white'}`}>
                          {isUrgent && <Check strokeWidth={3.5} className="h-3 w-3" />}
                        </span>
                      </button>
                    </div>
                  )}

                  {/* AC-specific fields */}
                  {isAcCategory && (
                    <div className={`${SUBFORM} -mt-2 space-y-5`}>
                      <p className={`${LEGEND} flex items-center gap-2.5`}>
                        <Snowflake aria-hidden="true" className="h-5 w-5 flex-none text-hasi-aqua-ink" />
                        {c.ac}
                      </p>
                      <Extra
                        label={<>{t('request.ac.numUnits')} <span aria-hidden="true" className="text-[#B42318]">*</span></>}
                        error={form.formState.errors.numAcUnits && say(form.formState.errors.numAcUnits.message)}
                      >
                        {(id) => (
                          <input
                            id={id}
                            type="number"
                            min="1"
                            inputMode="numeric"
                            required
                            value={form.watch('numAcUnits') ?? ''}
                            onChange={e => form.setValue('numAcUnits', e.target.value, { shouldValidate: true })}
                            placeholder="1"
                            className={`${FIELD} max-w-[140px]`}
                          />
                        )}
                      </Extra>
                      <Extra label={t('request.ac.brand')} optional={c.optional}>
                        {(id) => (
                          <input
                            id={id}
                            type="text"
                            value={form.watch('acDetails') ?? ''}
                            onChange={e => form.setValue('acDetails', e.target.value)}
                            placeholder={c.acBrand}
                            className={FIELD}
                          />
                        )}
                      </Extra>
                    </div>
                  )}

                  {/* Area */}
                  <FormField
                    control={form.control}
                    name="areaId"
                    render={({ field }) => (
                      <FormItem className={ASK}>
                        <FormLabel className={LEGEND}>{t('request.area')}</FormLabel>
                        <Select onValueChange={field.onChange} value={field.value} disabled={areasLoading}>
                          <FormControl>
                            <SelectTrigger className={SELECT}>
                              <SelectValue placeholder={areasLoading ? c.areasLoading : t('request.area.placeholder')} />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent className={SELECT_LIST}>
                            {areas?.map((area) => (
                              <SelectItem key={area.id} value={area.id} className={SELECT_ITEM}>
                                {lang === 'es' ? area.nameEs : area.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {areasError && (
                          <p role="alert" className={`${ERROR} flex flex-wrap items-center gap-x-3 gap-y-1`}>
                            {c.areasError}
                            <button type="button" onClick={() => reloadAreas()} className={`${BTN_QUIET}`}>{homeCopy[lang].retry}</button>
                          </p>
                        )}
                        <FieldError />
                      </FormItem>
                    )}
                  />

                  {/* Description */}
                  <FormField
                    control={form.control}
                    name="description"
                    render={({ field }) => (
                      <FormItem className={ASK}>
                        <FormLabel className={LEGEND}>{t('request.description')}</FormLabel>
                        <FormControl>
                          <textarea
                            {...field}
                            rows={4}
                            placeholder={t('request.description.placeholder')}
                            className={AREA}
                          />
                        </FormControl>
                        <FormDescription className={HINT}>
                          {t('request.description.helper')}
                        </FormDescription>
                        <FieldError />
                      </FormItem>
                    )}
                  />

                  {/* ── Inspection preference ── */}
                  <fieldset className={`min-w-0 ${ASK}`}>
                    <legend className={`${LEGEND} float-left w-full p-0`}>{t('request.inspection')}</legend>
                    <p className={`${HINT} clear-both pt-1`}>{t('request.inspection.hint')}</p>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      {([true, false] as const).map((val) => (
                        <Choice
                          key={String(val)}
                          dot
                          name="inspectionAccepted"
                          checked={inspectionAccepted === val}
                          onChange={() => form.setValue('inspectionAccepted', val, { shouldValidate: true })}
                          icon={val ? DoorOpen : FileText}
                          title={val ? t('request.inspection.yes') : t('request.inspection.no')}
                        />
                      ))}
                    </div>
                    {form.formState.errors.inspectionAccepted && (
                      <p className={`${ERROR} mt-2`}>{say(form.formState.errors.inspectionAccepted.message)}</p>
                    )}
                  </fieldset>

                  {/* ── Timing type ── */}
                  <fieldset className={`min-w-0 ${ASK}`}>
                    <legend className={`${LEGEND} float-left w-full p-0`}>{c.timing}</legend>
                    <div className="clear-both grid gap-3 pt-3 sm:grid-cols-2">
                      {(['standard', 'on_call'] as const).map((type) => (
                        <Choice
                          key={type}
                          dot
                          name="timingType"
                          checked={timingType === type}
                          onChange={() => setTimingType(type)}
                          icon={type === 'standard' ? ClipboardList : Zap}
                          title={type === 'standard' ? c.standard : c.onCall}
                          text={type === 'standard' ? c.standardNote : c.onCallNote}
                        />
                      ))}
                    </div>
                  </fieldset>

                  {/* ── On-call fields ── */}
                  {timingType === 'on_call' && (
                    <div className={`${SUBFORM} -mt-2 space-y-5`}>
                      <p className={`${LEGEND} flex items-center gap-2.5`}>
                        <Zap aria-hidden="true" className="h-5 w-5 flex-none text-hasi-aqua-ink" />
                        {c.onCallTitle}
                      </p>
                      <Extra label={c.contactPerson} optional={c.optional}>
                        {(id) => (
                          <input
                            id={id}
                            type="text"
                            value={form.watch('contactPerson') ?? ''}
                            onChange={(e) => form.setValue('contactPerson', e.target.value)}
                            placeholder={c.contactPersonEg}
                            className={FIELD}
                          />
                        )}
                      </Extra>
                      <div className="space-y-2">
                        <p className={LABEL}>
                          {c.contactPhone}<span className="font-normal text-[#3E546A]"> ({c.optional})</span>
                        </p>
                        <PhoneInput
                          value={form.watch('contactNumberOncall') ?? ''}
                          onChange={(v) => form.setValue('contactNumberOncall', v)}
                          className={`field-group ${PHONE}`}
                        />
                      </div>
                      <Extra label={c.access} optional={c.optional}>
                        {(id) => (
                          <textarea
                            id={id}
                            value={form.watch('accessInstructionsOncall') ?? ''}
                            onChange={(e) => form.setValue('accessInstructionsOncall', e.target.value)}
                            rows={2}
                            placeholder={c.accessEg}
                            className={AREA.replace('min-h-[120px]', 'min-h-[84px]')}
                          />
                        )}
                      </Extra>
                      <Extra label={c.mapLink} optional={c.optional}>
                        {(id) => (
                          <input
                            id={id}
                            type="url"
                            value={form.watch('mapLinkOncall') ?? ''}
                            onChange={(e) => form.setValue('mapLinkOncall', e.target.value)}
                            placeholder="https://maps.google.com/..."
                            className={FIELD}
                          />
                        )}
                      </Extra>
                      <div className="grid gap-5 sm:grid-cols-2">
                        <Extra label={c.hourly} optional={c.optional}>
                          {(id) => (
                            <input
                              id={id}
                              type="number"
                              min="0"
                              inputMode="numeric"
                              value={form.watch('preferredHourlyRateAwg') ?? ''}
                              onChange={(e) => form.setValue('preferredHourlyRateAwg', e.target.value)}
                              placeholder="75"
                              className={FIELD}
                            />
                          )}
                        </Extra>
                        <Extra label={c.maxAmount} optional={c.optional}>
                          {(id) => (
                            <input
                              id={id}
                              type="number"
                              min="0"
                              inputMode="numeric"
                              value={form.watch('maxAuthorizedAmountAwg') ?? ''}
                              onChange={(e) => form.setValue('maxAuthorizedAmountAwg', e.target.value)}
                              placeholder="500"
                              className={FIELD}
                            />
                          )}
                        </Extra>
                      </div>
                    </div>
                  )}

                  {/* Photos (optional) */}
                  <div className={`space-y-3 ${ASK}`}>
                    <p className={LEGEND}>{t('request.photos')}</p>
                    <PhotoUpload photos={photos} onChange={setPhotos} />
                  </div>
                </div>
              )}

              {/* ── STEP 2: Contact info ── */}
              {step === 2 && (
                <div className="space-y-6">

                  {/* First name */}
                  <FormField
                    control={form.control}
                    name="fullName"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className={LABEL}>{t('request.firstName')}</FormLabel>
                        <FormControl>
                          <input
                            {...field}
                            value={field.value ?? ''}
                            placeholder="Juan"
                            autoComplete="given-name"
                            className={FIELD}
                          />
                        </FormControl>
                        <FieldError />
                      </FormItem>
                    )}
                  />

                  {/* WhatsApp */}
                  <FormField
                    control={form.control}
                    name="whatsapp"
                    render={({ field, fieldState }) => (
                      <FormItem>
                        <FormLabel className={LABEL}>{t('request.whatsapp')}</FormLabel>
                        <FormControl>
                          <PhoneInput
                            value={field.value}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            className={`field-group ${PHONE} ${fieldState.error ? PHONE_WRONG : ''}`}
                          />
                        </FormControl>
                        <FormDescription className={HINT}>
                          {t('request.whatsapp.helper')}
                        </FormDescription>
                        <FieldError />
                      </FormItem>
                    )}
                  />

                  {/* Email */}
                  <FormField
                    control={form.control}
                    name="email"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className={LABEL}>{t('request.email')}</FormLabel>
                        <FormControl>
                          <input
                            {...field}
                            value={field.value ?? ''}
                            type="email"
                            placeholder="email@example.com"
                            autoComplete="email"
                            inputMode="email"
                            className={FIELD}
                          />
                        </FormControl>
                        <FormDescription className={HINT}>
                          {t('request.email.hint')}
                        </FormDescription>
                        <FieldError />
                      </FormItem>
                    )}
                  />

                  <div className="grid gap-6 sm:grid-cols-2">
                    {/* Preferred date (optional) */}
                    <FormField
                      control={form.control}
                      name="preferredDate"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className={LABEL}>{t('request.preferredDate')}</FormLabel>
                          <FormControl>
                            <input {...field} value={field.value ?? ''} type="date" className={FIELD} />
                          </FormControl>
                          <FieldError />
                        </FormItem>
                      )}
                    />

                    {/* Budget (optional) */}
                    <FormField
                      control={form.control}
                      name="budgetAwg"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className={LABEL}>{t('request.budget')}</FormLabel>
                          <FormControl>
                            <input
                              {...field}
                              value={field.value ?? ''}
                              type="number"
                              min="0"
                              placeholder="500"
                              inputMode="numeric"
                              className={FIELD}
                            />
                          </FormControl>
                          <FormDescription className={HINT}>
                            {t('request.budget.hint')}
                          </FormDescription>
                          <FieldError />
                        </FormItem>
                      )}
                    />
                  </div>

                  {summary(c.review, true)}

                  {/* Terms */}
                  <FormField
                    control={form.control}
                    name="agreeToTerms"
                    render={({ field }) => (
                      <FormItem>
                        <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[14px_14px_14px_5px] border-[1.5px] border-[#6F8296] bg-white p-4 transition-[border-color,background-color] duration-150 hover:border-hasi-navy has-[:checked]:border-hasi-aqua-ink has-[:checked]:bg-[#DDF5F1] has-[[aria-invalid=true]]:border-[#B42318]">
                          <FormControl>
                            <input
                              type="checkbox"
                              ref={field.ref}
                              name={field.name}
                              checked={field.value}
                              onChange={(e) => field.onChange(e.target.checked)}
                              onBlur={field.onBlur}
                              className="mt-px h-6 w-6 flex-none cursor-pointer accent-hasi-navy"
                            />
                          </FormControl>
                          <span className="text-[15px] leading-[1.55] text-[#3E546A]">
                            {t('request.agreeTerms')}{' '}
                            <Link href="/terms" className="font-semibold text-hasi-aqua-ink underline underline-offset-4">
                              {t('request.terms.link')}
                            </Link>{' '}
                            {t('request.agreeTerms.and')}{' '}
                            <Link href="/privacy" className="font-semibold text-hasi-aqua-ink underline underline-offset-4">
                              {t('request.privacy.link')}
                            </Link>
                          </span>
                        </label>
                        <FieldError />
                      </FormItem>
                    )}
                  />

                  {submitRequest.isError && (
                    <div role="alert" className="flex items-start gap-3 rounded-[14px_14px_14px_5px] bg-[#FDECEA] p-4 text-[15px] font-semibold leading-[1.45] text-[#8F1D14]">
                      <CircleAlert aria-hidden="true" className="mt-px h-5 w-5 flex-none" />
                      {t('request.error.generic')}
                    </div>
                  )}
                </div>
              )}

              {/* Navigation */}
              <div className="mt-8 border-t border-hasi-line pt-6">
                {step === 1 && !canContinue && (
                  <p id="request-still-needed" className={`${HINT} mb-4`}>
                    <strong className="font-semibold text-hasi-navy">{c.need}</strong> {missing.join(', ')}.
                  </p>
                )}
                {step === 2 && photosUploading && (
                  <p role="status" className={`${HINT} mb-4`}>{c.photosBusy}</p>
                )}
                <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
                  {step === 2 ? (
                    <button type="button" onClick={() => setStep(1)} className={`${BTN_QUIET} min-h-[52px] px-5`}>
                      <ArrowLeft aria-hidden="true" className="h-5 w-5" />
                      {t('common.back')}
                    </button>
                  ) : <span aria-hidden="true" className="hidden sm:block" />}

                  {step === 1 ? (
                    <button
                      key="next"
                      type="button"
                      onClick={handleNext}
                      disabled={!canContinue}
                      aria-describedby={canContinue ? undefined : 'request-still-needed'}
                      className={`${BTN_PRIMARY} disabled:cursor-not-allowed sm:w-auto sm:min-w-[200px]`}
                      data-testid="button-request-next"
                    >
                      {t('common.next')}
                      <ArrowRight aria-hidden="true" className="h-5 w-5" />
                    </button>
                  ) : (
                    <button
                      key="send"
                      type="submit"
                      className={`${BTN_PRIMARY} disabled:cursor-not-allowed sm:w-auto sm:min-w-[220px]`}
                      disabled={submitRequest.isPending || photos.some((p) => p.uploading)}
                    >
                      {submitRequest.isPending ? (
                        <>
                          <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin motion-reduce:animate-none" />
                          {c.sending}
                        </>
                      ) : (
                        <>
                          {t('request.submit')}
                          <ArrowRight aria-hidden="true" className="h-5 w-5" />
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </form>
          </Form>
        </div>
      </div>
    </PublicPage>
  );
}
