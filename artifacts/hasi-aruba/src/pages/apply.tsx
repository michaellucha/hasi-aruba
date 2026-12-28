import { Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { useI18n } from '@/contexts/i18n-context';
import { LanguageChoice } from '@/components/language-choice';
import { CARD } from '@/components/customer/coast';
import {
  PublicPage, PageBand, Mark, SectionHead, Steps, CheckList, Pills, CloseBand,
  WRAP, SECTION, OVERLAP, H2, H3, LEAD, EYEBROW, ICON_TILE,
} from '@/components/island/page';
import { ArrowRight, Home, MapPin, Wrench } from 'lucide-react';

type Lang = 'en' | 'es';

const COPY = {
  en: {
    eyebrow: 'Find jobs through Hasi Aruba',
    // The band title: the first words are marked in yellow.
    titleMark: 'Get paid',
    titleRest: ' for every job you finish.',
    intro:
      'Hasi is where Aruba gets its repairs and maintenance done. There are more jobs on Hasi than people to do them, so there is room for you.',
    cta: 'Apply now',
    ctaNote: 'Takes about 5 minutes. No CV needed. Persoonsnummer required.',
    signIn: 'Already applied?',
    signInLink: 'Sign in',
    neededTitle: 'Most needed right now',
    topTitle: 'Handymen',
    topText: 'Small repairs, fixing, mounting and general maintenance. There is handyman work every day.',
    alsoTitle: 'Also needed',
    trades: ['Air conditioning', 'Plumbing', 'Electrical', 'Appliance repair', 'Pool care', 'Painting', 'Cleaning', 'Garden'],
    tradesNote: 'Good at something else? Apply anyway and tick what fits.',
    storyTitle: 'Where the work comes from',
    storyIntro: 'Hasi shows you the jobs that are available. They come from two places, and one account covers both.',
    homes: {
      tag: 'You send a quote',
      title: 'People at home ask for help',
      text: 'Someone in Aruba has a leak, a broken AC or a door that will not close, and asks for help on this site. You see the request and send a quote. The customer compares quotes and picks one. If they pick yours, the job is yours.',
    },
    dispatch: {
      tag: 'Fixed price, paid every month',
      title: 'Rental homes that need a fix',
      text: 'A lot of rental homes post their repairs through Hasi, and something needs fixing in them almost every day. You see each job with its fixed price, and you get the address when you take it. Finished jobs are paid out at the end of the month.',
    },
    storyOutro: 'You only take the jobs you want. The more you take, the more you earn.',
    independent: 'You work for yourself, not for Hasi. Hasi is the platform that shows you the available jobs and handles the coordination.',
    stepsTitle: 'Getting started',
    steps: [
      { title: 'Apply', text: 'Your name, your WhatsApp, what you are good at and when you are free.' },
      { title: 'We message you', text: 'We look at your application and write to you on WhatsApp, usually within 2–3 business days.' },
      { title: 'Start taking jobs', text: 'Available jobs show up on your phone. Take one, do the work, send before and after photos.' },
    ],
    lookTitle: 'Who this is for',
    lookIntro: 'Independent people who do good work and can be counted on.',
    look: [
      { title: 'Flexible', text: 'You can take jobs during the day, often at short notice.' },
      { title: 'Ready to go', text: 'You have your own transport and the tools for your trade.' },
      { title: 'Reachable', text: 'You answer WhatsApp and can send photos from your phone.' },
      { title: 'Careful', text: 'You show up when you say you will and leave the place clean.' },
      { title: 'Registered', text: 'You have a persoonsnummer. A registered business is welcome too, but your personal number is enough.' },
    ],
    feeNote:
      'Joining is free. A Hasi fee applies only to jobs you complete, and you see the full terms before you submit.',
    finalTitle: 'Ready when you are.',
    finalText: 'Fill in the application today and we will be in touch.',
  },
  es: {
    eyebrow: 'Encuentra trabajos con Hasi Aruba',
    titleMark: 'Cobra',
    titleRest: ' por cada trabajo que terminas.',
    intro:
      'Hasi es donde Aruba resuelve sus reparaciones y mantenimiento. Hay más trabajos en Hasi que personas para hacerlos, así que hay lugar para ti.',
    cta: 'Aplicar ahora',
    ctaNote: 'Toma unos 5 minutos. No necesitas CV. Se requiere persoonsnummer.',
    signIn: '¿Ya aplicaste?',
    signInLink: 'Inicia sesión',
    neededTitle: 'Lo que más necesitamos ahora',
    topTitle: 'Handyman y mantenimiento general',
    topText: 'Arreglos pequeños, instalaciones y mantenimiento general. Hay trabajo de handyman todos los días.',
    alsoTitle: 'También se necesitan',
    trades: ['Aire acondicionado', 'Plomería', 'Electricidad', 'Electrodomésticos', 'Piscinas', 'Pintura', 'Limpieza', 'Jardinería'],
    tradesNote: '¿Eres bueno en otra cosa? Aplica igual y marca lo que encaje.',
    storyTitle: 'De dónde viene el trabajo',
    storyIntro: 'Hasi te muestra los trabajos disponibles. Vienen de dos lugares, y una sola cuenta sirve para los dos.',
    homes: {
      tag: 'Envías una cotización',
      title: 'Personas en su casa piden ayuda',
      text: 'Alguien en Aruba tiene una fuga, un aire dañado o una puerta que no cierra, y pide ayuda en este sitio. Ves la solicitud y envías una cotización. El cliente compara cotizaciones y elige una. Si elige la tuya, el trabajo es tuyo.',
    },
    dispatch: {
      tag: 'Precio fijo, pago cada mes',
      title: 'Casas de alquiler que necesitan un arreglo',
      text: 'Muchas casas de alquiler publican sus reparaciones en Hasi, y casi todos los días hay algo que arreglar en ellas. Ves cada trabajo con su precio fijo, y recibes la dirección cuando lo tomas. Los trabajos terminados se pagan a fin de mes.',
    },
    storyOutro: 'Solo tomas los trabajos que quieres. Mientras más tomas, más ganas.',
    independent: 'Trabajas por tu cuenta, no para Hasi. Hasi es la plataforma que te muestra los trabajos disponibles y se encarga de la coordinación.',
    stepsTitle: 'Para empezar',
    steps: [
      { title: 'Aplica', text: 'Tu nombre, tu WhatsApp, en qué eres bueno y cuándo estás libre.' },
      { title: 'Te escribimos', text: 'Revisamos tu solicitud y te escribimos por WhatsApp, normalmente en 2–3 días hábiles.' },
      { title: 'Empieza a tomar trabajos', text: 'Los trabajos disponibles aparecen en tu teléfono. Toma uno, haz el trabajo y envía fotos de antes y después.' },
    ],
    lookTitle: 'Para quién es',
    lookIntro: 'Personas independientes que trabajan bien y con las que se puede contar.',
    look: [
      { title: 'Flexible', text: 'Puedes tomar trabajos durante el día, muchas veces con poco aviso.' },
      { title: 'Listo para salir', text: 'Tienes transporte propio y las herramientas de tu oficio.' },
      { title: 'Localizable', text: 'Respondes por WhatsApp y puedes enviar fotos desde tu teléfono.' },
      { title: 'Cuidadoso', text: 'Llegas cuando dices y dejas el lugar limpio.' },
      { title: 'Registrado', text: 'Tienes persoonsnummer. Un negocio registrado también es bienvenido, pero tu número personal es suficiente.' },
    ],
    feeNote:
      'Unirse es gratis. La tarifa de Hasi solo aplica a los trabajos que completas, y ves todos los términos antes de enviar.',
    finalTitle: 'Cuando tú quieras.',
    finalText: 'Llena la solicitud hoy y nos pondremos en contacto.',
  },
} satisfies Record<Lang, unknown>;

// Small pieces only this page uses.
const STORY_TITLE = 'mt-5 font-display text-[22px] font-[650] leading-[1.2] tracking-[-0.02em]';
const STORY_TAG = 'inline-flex min-h-8 items-center rounded-[10px_10px_10px_4px] px-3 py-1 text-[14px] font-semibold';

export default function ApplyPage() {
  const { lang } = useI18n();
  const c = COPY[lang === 'es' ? 'es' : 'en'];

  return (
    <PublicPage>
      <PageHead
        title="Join as a Provider | Hasi Aruba"
        description="Apply to join the Hasi Aruba professional network and connect with customers looking for maintenance services in Aruba."
        canonical="https://hasiaruba.com/apply"
      />
      {/* Pitch */}
      <PageBand
        lift
        eyebrow={c.eyebrow}
        title={<><Mark>{c.titleMark}</Mark>{c.titleRest}</>}
        lede={c.intro}
      >
        <div className="actions">
          <Link className="btn btn-yellow" href="/provider/register">
            {c.cta}
            <ArrowRight aria-hidden="true" className="h-5 w-5" />
          </Link>
          <Link className="btn btn-ghost" href="/provider/login">
            {c.signIn} {c.signInLink}
          </Link>
        </div>
        <p className="mt-4 text-[15px] leading-[1.5] text-[#d6e8f4]">{c.ctaNote}</p>
        <LanguageChoice tone="dark" className="mb-4 mt-5" />
      </PageBand>

      <section className="pb-12 md:pb-[72px]">
        {/* What is needed: rises into the band */}
        <div className={`${WRAP} ${OVERLAP}`}>
          <div className={`${CARD} grid gap-x-12 gap-y-7 p-6 sm:p-9 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]`}>
            <div>
              <h2 className={EYEBROW}>{c.neededTitle}</h2>
              <div className="mt-5 flex items-start gap-4">
                <span className={ICON_TILE}><Wrench aria-hidden="true" className="h-6 w-6" /></span>
                <div className="min-w-0">
                  <h3 className={H2}>{c.topTitle}</h3>
                  <p className={`${LEAD} mt-2.5`}>{c.topText}</p>
                </div>
              </div>
            </div>
            <div className="border-t border-hasi-line pt-6 lg:border-l lg:border-t-0 lg:pl-12 lg:pt-0">
              <h3 className={H3}>{c.alsoTitle}</h3>
              <Pills items={c.trades} className="mt-4" />
              <p className="mt-4 text-[15px] leading-[1.5] text-[#3E546A]">{c.tradesNote}</p>
            </div>
          </div>
        </div>

        {/* The story: the two places jobs come from */}
        <div className={`${WRAP} pt-12 md:pt-[72px]`}>
          <SectionHead title={c.storyTitle} lede={c.storyIntro} />
          <div className="grid gap-5 lg:grid-cols-2">
            <article className={`${CARD} p-6 sm:p-9`}>
              <div className="flex flex-wrap items-center gap-3">
                <span className={ICON_TILE}><Home aria-hidden="true" className="h-6 w-6" /></span>
                <span className={`${STORY_TAG} bg-hasi-sand text-hasi-navy`}>{c.homes.tag}</span>
              </div>
              <h3 className={`${STORY_TITLE} text-hasi-navy`}>{c.homes.title}</h3>
              <p className="mt-2.5 text-[16px] leading-[1.6] text-[#3E546A]">{c.homes.text}</p>
            </article>

            <article className="on-navy rounded-[22px_22px_22px_6px] bg-hasi-navy p-6 text-white sm:p-9">
              <div className="flex flex-wrap items-center gap-3">
                <span className="grid h-12 w-12 flex-none place-items-center rounded-[16px_16px_16px_5px] bg-hasi-warm-yellow text-hasi-navy">
                  <MapPin aria-hidden="true" className="h-6 w-6" />
                </span>
                <span className={`${STORY_TAG} bg-white/12 text-white`}>{c.dispatch.tag}</span>
              </div>
              <h3 className={`${STORY_TITLE} text-white`}>{c.dispatch.title}</h3>
              <p className="mt-2.5 text-[16px] leading-[1.6] text-[#d6e8f4]">{c.dispatch.text}</p>
            </article>
          </div>
          <p className="mt-8 font-display text-[22px] font-[650] leading-[1.25] tracking-[-0.02em] text-hasi-navy text-balance">{c.storyOutro}</p>
          <p className="mt-2 max-w-[46rem] text-[16px] leading-[1.55] text-[#3E546A]">{c.independent}</p>
        </div>
      </section>

      {/* Getting started */}
      <section className={`${SECTION} bg-hasi-off-white`}>
        <div className={WRAP}>
          <SectionHead title={c.stepsTitle} />
          <Steps items={c.steps} />
        </div>
      </section>

      {/* Who we are looking for */}
      <section className={SECTION}>
        <div className={`${WRAP} grid gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]`}>
          <div>
            <h2 className={H2}>{c.lookTitle}</h2>
            <p className={`${LEAD} mt-3`}>{c.lookIntro}</p>
          </div>
          <CheckList
            className="gap-x-10 gap-y-6 sm:grid-cols-2"
            items={c.look.map((item) => (
              <>
                <strong className="block font-display text-[18px] font-[650] leading-[1.25] tracking-[-0.015em] text-hasi-navy">{item.title}</strong>
                <span className="mt-1 block">{item.text}</span>
              </>
            ))}
          />
        </div>
      </section>

      {/* Closing call to action */}
      <CloseBand
        title={c.finalTitle}
        note={
          <>
            {c.finalText}
            <span className="mt-2 block text-[15px]">{c.feeNote}</span>
          </>
        }
        cta={c.cta}
        href="/provider/register"
      />
    </PublicPage>
  );
}
