import { Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/i18n-context';
import { LanguageChoice } from '@/components/language-choice';
import { ArrowRight, Check, Home, MapPin, Wrench } from 'lucide-react';

type Lang = 'en' | 'es';

const COPY = {
  en: {
    eyebrow: 'Find jobs through Hasi Aruba',
    title: 'Get paid for every job you finish.',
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
    title: 'Cobra por cada trabajo que terminas.',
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

export default function ApplyPage() {
  const { lang } = useI18n();
  const c = COPY[lang === 'es' ? 'es' : 'en'];

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead
        title="Join as a Provider | Hasi Aruba"
        description="Apply to join the Hasi Aruba professional network and connect with customers looking for maintenance services in Aruba."
        canonical="https://hasiaruba.com/apply"
      />
      <Header />
      <main className="flex-1">
        {/* Pitch + what is needed */}
        <section className="bg-primary text-primary-foreground">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl py-12 sm:py-16 lg:py-20 grid gap-10 lg:grid-cols-[1.15fr_1fr] lg:items-center">
            <div>
              <LanguageChoice tone="dark" className="mb-6" />
              <p className="text-sm font-semibold uppercase tracking-wider text-secondary mb-4">{c.eyebrow}</p>
              <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-bold leading-[1.05] text-balance mb-5">
                {c.title}
              </h1>
              <p className="text-base sm:text-lg text-primary-foreground/80 max-w-xl mb-8">{c.intro}</p>
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5">
                <Link href="/provider/register">
                  <Button size="lg" variant="secondary" className="h-12 px-7 text-base gap-2 w-full sm:w-auto">
                    {c.cta}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </Link>
                <p className="text-sm text-primary-foreground/70">{c.ctaNote}</p>
              </div>
              <p className="text-sm text-primary-foreground/70 mt-5">
                {c.signIn}{' '}
                <Link
                  href="/provider/login"
                  className="inline-flex items-center min-h-11 font-medium text-primary-foreground underline underline-offset-4 hover:text-secondary"
                >
                  {c.signInLink}
                </Link>
              </p>
            </div>

            <div className="rounded-2xl bg-background text-foreground p-6 sm:p-7 shadow-xl">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-4">
                {c.neededTitle}
              </h2>
              <div className="flex items-start gap-4 rounded-xl border-2 border-secondary/40 bg-secondary/5 p-4 mb-5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                  <Wrench className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="font-display text-lg font-bold leading-snug">{c.topTitle}</p>
                  <p className="text-sm text-muted-foreground mt-1">{c.topText}</p>
                </div>
              </div>
              <p className="text-sm font-semibold mb-3">{c.alsoTitle}</p>
              <ul className="flex flex-wrap gap-2">
                {c.trades.map(trade => (
                  <li key={trade} className="rounded-full border border-border px-3 py-1.5 text-sm">
                    {trade}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground mt-4">{c.tradesNote}</p>
            </div>
          </div>
        </section>

        {/* The story: the two places jobs come from */}
        <section className="py-12 sm:py-16">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl">
            <div className="max-w-2xl mb-8">
              <h2 className="font-display text-2xl sm:text-3xl font-bold mb-2">{c.storyTitle}</h2>
              <p className="text-muted-foreground">{c.storyIntro}</p>
            </div>
            <div className="grid gap-5 lg:grid-cols-2">
              <article className="rounded-2xl border border-border bg-card p-6 sm:p-8">
                <div className="flex items-center gap-3 mb-5">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-secondary/10 text-secondary">
                    <Home className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold uppercase tracking-wide">
                    {c.homes.tag}
                  </span>
                </div>
                <h3 className="font-display text-xl sm:text-2xl font-bold leading-snug mb-3">{c.homes.title}</h3>
                <p className="text-muted-foreground leading-relaxed">{c.homes.text}</p>
              </article>

              <article className="rounded-2xl bg-primary text-primary-foreground p-6 sm:p-8">
                <div className="flex items-center gap-3 mb-5">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                    <MapPin className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide">
                    {c.dispatch.tag}
                  </span>
                </div>
                <h3 className="font-display text-xl sm:text-2xl font-bold leading-snug mb-3">{c.dispatch.title}</h3>
                <p className="text-primary-foreground/80 leading-relaxed">{c.dispatch.text}</p>
              </article>
            </div>
            <p className="font-display text-lg sm:text-xl font-bold mt-8">{c.storyOutro}</p>
            <p className="text-sm text-muted-foreground mt-2 max-w-2xl">{c.independent}</p>
          </div>
        </section>

        {/* Getting started */}
        <section className="border-t border-border/60 py-12 sm:py-16">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold mb-8">{c.stepsTitle}</h2>
            <ol className="grid gap-x-8 gap-y-8 sm:grid-cols-3">
              {c.steps.map((step, i) => (
                <li key={step.title} className="border-t-2 border-primary pt-4">
                  <span className="font-display text-3xl font-bold text-secondary tabular-nums">{i + 1}</span>
                  <h3 className="font-display text-lg font-bold mt-2 mb-1.5">{step.title}</h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">{step.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Who we are looking for */}
        <section className="bg-muted/40 border-y border-border/60 py-12 sm:py-16">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl grid gap-8 lg:grid-cols-[1fr_1.6fr] lg:gap-14">
            <div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold mb-3">{c.lookTitle}</h2>
              <p className="text-muted-foreground">{c.lookIntro}</p>
            </div>
            <ul className="grid gap-5 sm:grid-cols-2">
              {c.look.map(item => (
                <li key={item.title} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="font-semibold">{item.title}</p>
                    <p className="text-sm text-muted-foreground mt-0.5">{item.text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Closing call to action */}
        <section className="py-12 sm:py-16">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-xl">
              <h2 className="font-display text-2xl sm:text-3xl font-bold mb-2">{c.finalTitle}</h2>
              <p className="text-muted-foreground">{c.finalText}</p>
              <p className="text-sm text-muted-foreground mt-3">{c.feeNote}</p>
            </div>
            <Link href="/provider/register">
              <Button size="lg" className="h-12 px-7 text-base gap-2 w-full sm:w-auto">
                {c.cta}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
