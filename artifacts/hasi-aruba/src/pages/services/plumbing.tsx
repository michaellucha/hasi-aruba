import { Link, useLocation } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { useI18n } from '@/contexts/i18n-context';
import {
  PublicPage, PageBand, SectionHead, Steps, Faq, CloseBand,
  WRAP, SECTION, H2, H3, LEAD, ICON_TILE,
} from '@/components/island/page';
import { CARD } from '@/components/customer/coast';
import { NavyCallout, AreaPills, RULE, SPLIT } from '@/pages/seo/_layout';
import {
  ArrowRight, Users, Droplets, BadgeDollarSign, KeyRound, Wrench, AlertTriangle, Clock,
  HelpCircle, Bath, CircleGauge, Flame, Pipette, Building2, House, Waves, Camera,
} from 'lucide-react';

import heroImage from '@assets/hasi-plumbing-aruba-drain-cleaning-hero_1787575251198.jpg';
import rootImage from '@assets/hasi-plumbing-aruba-tree-root-blockage-1_1787575251203.webp';

const FAQS = [
  {
    q: 'How do I find a plumber in Aruba?',
    a: 'Submit a plumbing request through Hasi with the issue, area, and any helpful photos or videos. Available local professionals can respond, and you decide who to work with.',
  },
  {
    q: 'Can I request drain cleaning through Hasi?',
    a: 'Yes. You can request help for slow, clogged, or recurring drain problems and share details that help a professional understand the job.',
  },
  {
    q: 'Can I upload pictures or videos?',
    a: 'Yes. The request flow lets you add photos or videos so available professionals can see the problem before responding.',
  },
  {
    q: 'Do I need a Hasi account?',
    a: 'No. You can submit a request without creating an account and keep the tracking link that Hasi provides after submission.',
  },
  {
    q: 'Is submitting a plumbing request free?',
    a: 'Yes. Submitting a request through Hasi is free. You can review available responses before choosing a professional.',
  },
  {
    q: 'Can I request urgent plumbing help?',
    a: 'Yes. Mark the request as urgent so available professionals can identify it as a priority request. Availability and response times are not guaranteed.',
  },
  {
    q: 'Can I request service for a vacation rental?',
    a: 'Yes. Hasi requests can describe work at residential homes, vacation rentals, apartments, and commercial properties.',
  },
];

const SCHEMA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Service',
      name: 'Plumbing Services in Aruba',
      description: 'Hasi Aruba helps customers request plumbing service and connect with available local professionals for drains, leaks, toilets, fixtures, and water heaters.',
      provider: { '@type': 'Organization', name: 'Hasi Aruba', url: 'https://hasiaruba.com' },
      areaServed: { '@type': 'Place', name: 'Aruba' },
      serviceType: 'Plumbing services marketplace',
      url: 'https://hasiaruba.com/services/plumbing',
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://hasiaruba.com/' },
        { '@type': 'ListItem', position: 2, name: 'Services', item: 'https://hasiaruba.com/services' },
        { '@type': 'ListItem', position: 3, name: 'Plumbing', item: 'https://hasiaruba.com/services/plumbing' },
      ],
    },
    {
      '@type': 'FAQPage',
      mainEntity: FAQS.map((faq) => ({
        '@type': 'Question',
        name: faq.q,
        acceptedAnswer: { '@type': 'Answer', text: faq.a },
      })),
    },
  ],
};

// The `issue` values go to the request form as they are; the labels are in COPY, in the same order.
const COMMON_REQUESTS = [
  { issue: 'Clogged Drain', icon: Wrench },
  { issue: 'Drain Cleaning', icon: Pipette },
  { issue: 'Toilet Problem', icon: Bath },
  { issue: 'Faucet / Sink', icon: Droplets },
  { issue: 'Water Leak', icon: AlertTriangle },
  { issue: 'Shower', icon: Bath },
  { issue: 'Faucet / Sink', icon: Wrench },
  { issue: 'Pipe Problem', icon: Pipette },
  { issue: 'Water Heater', icon: Flame },
  { issue: 'Water Pressure', icon: CircleGauge },
  { issue: 'Other', icon: HelpCircle },
];

const SERVICES = [
  { issue: 'Drain Cleaning', icon: Wrench },
  { issue: 'Water Leak', icon: Waves },
  { issue: 'Toilet Problem', icon: Bath },
  { issue: 'Faucet / Sink', icon: Droplets },
  { issue: 'Water Heater', icon: Flame },
  { issue: 'Other', icon: House },
];

const TRUST_ICONS = [Users, BadgeDollarSign, KeyRound];

const COPY = {
  en: {
    eyebrow: 'Local plumbing professionals in Aruba',
    title: 'Plumbing Services in Aruba',
    lede: 'Whether it’s a clogged drain, a leaking pipe, a broken toilet, a water heater issue, or a plumbing installation, Hasi Aruba helps you connect with available local professionals.',
    request: 'Request plumbing service',
    how: 'How it works',
    trust: ['Local professionals', 'Free to request', 'No account required'],
    heroAlt: 'Plumbing professional cleaning a drain in a shower in Aruba',
    badgeTitle: 'One local request',
    badgeText: 'Available professionals can respond',
    commonTitle: 'Common Plumbing Problems We Help With',
    commonLede: 'Choose the closest match to start a request with the plumbing issue already noted.',
    requests: [
      'Clogged Drains', 'Drain Cleaning', 'Toilet Repair', 'Faucet Repair', 'Water Leaks', 'Shower Repair',
      'Sink Repair', 'Pipe Repair', 'Water Heater', 'Water Pressure', 'Other Plumbing Issue',
    ],
    rootAlt: 'Tree root blockage pulled from an Aruba plumbing drain',
    rootNote: 'Photos can help local professionals understand whether a drain problem may need an inspection before they quote.',
    clogsTitle: 'From Simple Clogs to Complex Blockages',
    clogsText: 'A slow sink can be a simple clean-out; repeated blockages or drainage outside the home can need a closer look. Share what you’re seeing and attach a photo or video when it helps.',
    propertyTitle: 'For homes, vacation rentals, apartments, and commercial properties.',
    propertyText: 'Requests are reviewed by independent local professionals; Hasi does not perform the plumbing work.',
    howTitle: 'How Hasi Helps You Find a Plumber',
    steps: [
      { title: 'Describe the issue', text: 'Tell us what’s wrong, where it is, and add photos or video if they make the issue clearer.' },
      { title: 'Providers respond', text: 'Available independent professionals can review your request and respond with next steps.' },
      { title: 'You choose', text: 'Review the responses and decide who you want to contact. You stay in control.' },
    ],
    servicesEyebrow: 'Plumbing help, clearly explained',
    servicesTitle: 'Request the right kind of plumbing support',
    services: [
      {
        title: 'Drain Cleaning and Blocked Drains',
        body: 'Slow drains, standing water, recurring clogs, and blocked toilets can have different causes. Share where the blockage is and how often it happens so a professional can decide whether a clean-out or an inspection may be needed.',
      },
      {
        title: 'Water Leak Repair',
        body: 'A visible drip, a damp wall, water around a fitting, or an unexpected change in pressure can all be useful details. If water is actively causing damage, turn off the appropriate water supply when it is safe to do so.',
      },
      {
        title: 'Toilet Repair and Replacement',
        body: 'From a toilet that keeps running to a weak flush, leak, or replacement request, describe the symptoms and the property type. Photos can make it easier for a professional to understand the setup.',
      },
      {
        title: 'Faucet, Sink, and Shower Repair',
        body: 'Request help for leaking taps, loose fittings, blocked sinks, shower valves, or fixture upgrades. Tell us which room is affected and whether the issue is repair, replacement, or installation.',
      },
      {
        title: 'Water Heater Services',
        body: 'When a water heater is not heating, leaking, or needs installation, include the unit type, location, and what changed. Some jobs may need an on-site assessment before a quote is possible.',
      },
      {
        title: 'Residential and Commercial Plumbing',
        body: 'Hasi can help you describe plumbing work at homes, vacation rentals, apartments, shops, and commercial properties. Include access notes and the best on-site contact when they are relevant.',
      },
    ],
    serviceCta: 'Request help for this issue',
    urgentTitle: 'Need Urgent Plumbing Help?',
    urgentText: 'Mark your request as urgent so available professionals can identify it as a priority. Availability and response times are not guaranteed.',
    urgentCta: 'Request urgent help',
    areasTitle: 'Areas served in Aruba',
    areasMore: 'And all across the island',
    faqTitle: 'Frequently asked questions',
    faqs: FAQS,
    closeTitle: 'Ready to get your plumbing fixed?',
    closeNote: 'Don\'t let a small leak turn into a big problem. Submit your request today and connect with local professionals in Aruba.',
  },
  es: {
    eyebrow: 'Profesionales locales de plomería en Aruba',
    title: 'Servicios de plomería en Aruba',
    lede: 'Ya sea un desagüe tapado, una tubería con fuga, un inodoro dañado, un problema con el calentador de agua o una instalación de plomería, Hasi Aruba te ayuda a conectar con profesionales locales disponibles.',
    request: 'Solicitar servicio de plomería',
    how: 'Cómo funciona',
    trust: ['Profesionales locales', 'Solicitar es gratis', 'No necesitas cuenta'],
    heroAlt: 'Profesional de plomería limpiando el desagüe de una ducha en Aruba',
    badgeTitle: 'Una sola solicitud local',
    badgeText: 'Los profesionales disponibles pueden responder',
    commonTitle: 'Problemas de plomería comunes con los que ayudamos',
    commonLede: 'Elige la opción más parecida para empezar una solicitud con el problema de plomería ya indicado.',
    requests: [
      'Desagües tapados', 'Limpieza de desagües', 'Reparación de inodoros', 'Reparación de grifos', 'Fugas de agua', 'Reparación de duchas',
      'Reparación de fregaderos y lavamanos', 'Reparación de tuberías', 'Calentador de agua', 'Presión de agua', 'Otro problema de plomería',
    ],
    rootAlt: 'Obstrucción de raíces de árbol sacada de un desagüe en Aruba',
    rootNote: 'Las fotos pueden ayudar a los profesionales locales a entender si un problema de desagüe puede necesitar una inspección antes de cotizar.',
    clogsTitle: 'De atascos simples a obstrucciones complejas',
    clogsText: 'Un fregadero que desagua lento puede resolverse con una limpieza simple; las obstrucciones que se repiten o los problemas de desagüe fuera de la casa pueden necesitar una revisión más a fondo. Cuéntanos lo que ves y adjunta una foto o un video cuando ayude.',
    propertyTitle: 'Para casas, alquileres vacacionales, apartamentos y propiedades comerciales.',
    propertyText: 'Las solicitudes las revisan profesionales locales independientes; Hasi no realiza el trabajo de plomería.',
    howTitle: 'Cómo te ayuda Hasi a encontrar un plomero',
    steps: [
      { title: 'Describe el problema', text: 'Cuéntanos qué pasa, dónde está y agrega fotos o video si ayudan a entender mejor el problema.' },
      { title: 'Los proveedores responden', text: 'Los profesionales independientes disponibles pueden revisar tu solicitud y responder con los siguientes pasos.' },
      { title: 'Tú eliges', text: 'Revisa las respuestas y decide a quién quieres contactar. Tú mantienes el control.' },
    ],
    servicesEyebrow: 'Ayuda de plomería, explicada con claridad',
    servicesTitle: 'Solicita el tipo de ayuda de plomería adecuado',
    services: [
      {
        title: 'Limpieza de desagües y desagües tapados',
        body: 'Los desagües lentos, el agua estancada, los atascos que se repiten y los inodoros tapados pueden tener causas distintas. Indica dónde está la obstrucción y con qué frecuencia ocurre, para que un profesional decida si puede hacer falta una limpieza o una inspección.',
      },
      {
        title: 'Reparación de fugas de agua',
        body: 'Un goteo visible, una pared húmeda, agua alrededor de una conexión o un cambio inesperado en la presión pueden ser detalles útiles. Si el agua está causando daños, cierra el suministro de agua que corresponda cuando sea seguro hacerlo.',
      },
      {
        title: 'Reparación y cambio de inodoros',
        body: 'Desde un inodoro que no deja de correr hasta una descarga débil, una fuga o una solicitud de cambio: describe los síntomas y el tipo de propiedad. Las fotos pueden facilitar que un profesional entienda la instalación.',
      },
      {
        title: 'Reparación de grifos, fregaderos y duchas',
        body: 'Pide ayuda para grifos que gotean, conexiones flojas, fregaderos tapados, válvulas de ducha o cambios de accesorios. Cuéntanos qué cuarto está afectado y si se trata de una reparación, un cambio o una instalación.',
      },
      {
        title: 'Servicios para calentadores de agua',
        body: 'Cuando un calentador de agua no calienta, tiene una fuga o necesita instalación, incluye el tipo de unidad, la ubicación y qué cambió. Algunos trabajos pueden necesitar una evaluación en el lugar antes de que sea posible una cotización.',
      },
      {
        title: 'Plomería residencial y comercial',
        body: 'Hasi puede ayudarte a describir trabajos de plomería en casas, alquileres vacacionales, apartamentos, tiendas y propiedades comerciales. Incluye notas de acceso y el mejor contacto en el lugar cuando sean relevantes.',
      },
    ],
    serviceCta: 'Pedir ayuda con este problema',
    urgentTitle: '¿Necesitas ayuda urgente de plomería?',
    urgentText: 'Marca tu solicitud como urgente para que los profesionales disponibles la identifiquen como prioritaria. La disponibilidad y los tiempos de respuesta no están garantizados.',
    urgentCta: 'Pedir ayuda urgente',
    areasTitle: 'Zonas atendidas en Aruba',
    areasMore: 'Y en toda la isla',
    faqTitle: 'Preguntas frecuentes',
    faqs: [
      {
        q: '¿Cómo encuentro un plomero en Aruba?',
        a: 'Envía una solicitud de plomería a través de Hasi con el problema, la zona y las fotos o videos que ayuden. Los profesionales locales disponibles pueden responder, y tú decides con quién trabajar.',
      },
      {
        q: '¿Puedo pedir una limpieza de desagües a través de Hasi?',
        a: 'Sí. Puedes pedir ayuda para desagües lentos, tapados o con problemas que se repiten, y compartir detalles que ayuden a un profesional a entender el trabajo.',
      },
      {
        q: '¿Puedo subir fotos o videos?',
        a: 'Sí. Al hacer la solicitud puedes agregar fotos o videos para que los profesionales disponibles vean el problema antes de responder.',
      },
      {
        q: '¿Necesito una cuenta de Hasi?',
        a: 'No. Puedes enviar una solicitud sin crear una cuenta y guardar el enlace de seguimiento que Hasi te da después de enviarla.',
      },
      {
        q: '¿Enviar una solicitud de plomería es gratis?',
        a: 'Sí. Enviar una solicitud a través de Hasi es gratis. Puedes revisar las respuestas disponibles antes de elegir a un profesional.',
      },
      {
        q: '¿Puedo pedir ayuda urgente de plomería?',
        a: 'Sí. Marca la solicitud como urgente para que los profesionales disponibles la identifiquen como una solicitud prioritaria. La disponibilidad y los tiempos de respuesta no están garantizados.',
      },
      {
        q: '¿Puedo pedir servicio para un alquiler vacacional?',
        a: 'Sí. Las solicitudes de Hasi pueden describir trabajos en casas, alquileres vacacionales, apartamentos y propiedades comerciales.',
      },
    ],
    closeTitle: '¿Todo listo para arreglar tu plomería?',
    closeNote: 'No dejes que una fuga pequeña se convierta en un problema grande. Envía tu solicitud hoy y conecta con profesionales locales en Aruba.',
  },
};

function requestHref(issue?: string, urgent = false) {
  const params = new URLSearchParams({ category: 'plumbing' });
  if (issue) params.set('issue', issue);
  if (urgent) params.set('priority', 'urgent');
  return `/request?${params.toString()}`;
}

/** The ids come from the English question in both languages, so they never move. */
const faqSlug = (i: number) => FAQS[i].q.replace(/\s+/g, '-').toLowerCase().slice(0, 20);
const issueSlug = (issue: string) => issue.toLowerCase().replace(/\W+/g, '-');

export default function PlumbingArubaPage() {
  const [location] = useLocation();
  const isLegacyPath = location === '/plumbing-aruba';
  const { lang } = useI18n();
  const c = COPY[lang];

  return (
    <PublicPage>
      <PageHead
        title="Plumbing Services in Aruba | Hasi Aruba"
        description="Request plumbing help in Aruba for drains, leaks, toilets, fixtures, water heaters, and more. Hasi connects you with available local professionals."
        canonical="https://hasiaruba.com/services/plumbing"
        noIndex={isLegacyPath}
        ogImage={`https://hasiaruba.com${heroImage}`}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(SCHEMA) }}
      />

      <PageBand
        eyebrow={<span data-testid="text-plumbing-local-pros">{c.eyebrow}</span>}
        title={c.title}
        lede={c.lede}
      >
        <div className="actions">
          <Link className="btn btn-yellow" href={requestHref()} data-testid="link-request-plumbing-hero">
            {c.request}
            <ArrowRight aria-hidden="true" className="h-5 w-5" />
          </Link>
          <Link className="btn btn-ghost" href="/how-it-works">{c.how}</Link>
        </div>
        <ul
          className="m-0 mt-6 flex list-none flex-wrap gap-x-6 gap-y-2.5 p-0 text-[15px] font-medium text-[#d6e8f4]"
          data-testid="list-plumbing-trust-points"
        >
          {c.trust.map((point, i) => {
            const Icon = TRUST_ICONS[i];
            return (
              <li key={point} className="flex items-center gap-2">
                <Icon aria-hidden="true" className="h-[18px] w-[18px] flex-none text-[#78eee0]" />
                {point}
              </li>
            );
          })}
        </ul>
      </PageBand>

      {/* Common requests: each row opens the request form with the issue already chosen */}
      <section className={SECTION}>
        <div className={WRAP}>
          <SectionHead title={c.commonTitle} lede={c.commonLede} />
          <div className="grid items-start gap-x-16 gap-y-9 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <figure className={`${CARD} m-0 overflow-hidden`}>
              <img
                src={heroImage}
                alt={c.heroAlt}
                width={1024}
                height={576}
                className="aspect-[16/10] w-full object-cover"
                data-testid="img-plumbing-hero"
              />
              <figcaption className="flex items-center gap-4 p-4 sm:p-5" data-testid="text-plumbing-marketplace-badge">
                <span aria-hidden="true" className={ICON_TILE}><Building2 className="h-6 w-6" /></span>
                <span className="min-w-0">
                  <span className="block font-display text-[17px] font-semibold leading-[1.25] text-hasi-navy">{c.badgeTitle}</span>
                  <span className="mt-0.5 block text-[15px] leading-[1.45] text-[#3E546A]">{c.badgeText}</span>
                </span>
              </figcaption>
            </figure>
            <ul className="m-0 grid list-none gap-x-11 p-0 sm:grid-cols-2">
              {COMMON_REQUESTS.map((request, i) => {
                const Icon = request.icon;
                return (
                  <li key={i} className={`border-b ${RULE} first:border-t sm:[&:nth-child(2)]:border-t`}>
                    <Link
                      href={requestHref(request.issue)}
                      className="flex min-h-[72px] items-center gap-4 py-3 font-display text-[18px] font-semibold leading-[1.2] tracking-[-0.015em] text-hasi-navy transition-[color] duration-150 hover:text-hasi-aqua-ink"
                      data-testid={`link-plumbing-request-${i}`}
                    >
                      <span aria-hidden="true" className={ICON_TILE}><Icon className="h-6 w-6" /></span>
                      <span className="min-w-0">{c.requests[i]}</span>
                      <ArrowRight aria-hidden="true" className="ml-auto h-5 w-5 flex-none text-hasi-aqua-ink" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </section>

      {/* From simple clogs to complex blockages */}
      <section className={`${SECTION} bg-hasi-off-white`}>
        <div className={`${WRAP} grid items-center gap-x-16 gap-y-9 lg:grid-cols-2`}>
          <figure className="m-0">
            <img
              src={rootImage}
              alt={c.rootAlt}
              width={1024}
              height={576}
              loading="lazy"
              className="aspect-[16/10] w-full rounded-[22px_22px_22px_6px] object-cover"
              data-testid="img-root-blockage"
            />
            <figcaption className="mt-4 flex items-start gap-3 text-[15px] leading-[1.5] text-[#3E546A]">
              <Camera aria-hidden="true" className="mt-0.5 h-5 w-5 flex-none text-hasi-aqua-ink" />
              <span className="min-w-0 max-w-[58ch]">{c.rootNote}</span>
            </figcaption>
          </figure>
          <div className="min-w-0">
            <h2 className={H2}>{c.clogsTitle}</h2>
            <p className={`${LEAD} mt-4 max-w-[56ch]`}>{c.clogsText}</p>
            <div className="mt-7 border-l-[3px] border-hasi-turquoise pl-5" data-testid="text-plumbing-property-types">
              <p className="font-display text-[18px] font-semibold leading-[1.3] text-hasi-navy">{c.propertyTitle}</p>
              <p className="mt-1.5 max-w-[56ch] text-[16px] leading-[1.55] text-[#3E546A]">{c.propertyText}</p>
            </div>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className={SECTION}>
        <div className={WRAP}>
          <SectionHead title={c.howTitle} />
          <Steps items={c.steps} />
        </div>
      </section>

      {/* What each kind of plumbing request covers */}
      <section className={`${SECTION} bg-hasi-off-white`}>
        <div className={WRAP}>
          <SectionHead eyebrow={c.servicesEyebrow} title={c.servicesTitle} />
          <div className="grid gap-x-16 md:grid-cols-2">
            {SERVICES.map((service, i) => {
              const Icon = service.icon;
              return (
                <article
                  key={service.issue}
                  className={`flex items-start gap-4 border-b ${RULE} py-7 first:border-t md:[&:nth-child(2)]:border-t`}
                  data-testid={`card-plumbing-service-${issueSlug(service.issue)}`}
                >
                  <span aria-hidden="true" className={ICON_TILE}><Icon className="h-6 w-6" /></span>
                  <div className="min-w-0">
                    <h3 className={H3}>{c.services[i].title}</h3>
                    <p className="mt-2 max-w-[58ch] text-[16px] leading-[1.55] text-[#3E546A]">{c.services[i].body}</p>
                    <Link
                      href={requestHref(service.issue)}
                      className="text-link mt-2"
                      data-testid={`link-plumbing-service-${issueSlug(service.issue)}`}
                    >
                      {c.serviceCta}
                      <ArrowRight aria-hidden="true" className="h-5 w-5 flex-none" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* Urgent requests */}
      <section className={SECTION}>
        <div className={WRAP}>
          <NavyCallout
            icon={AlertTriangle}
            title={c.urgentTitle}
            text={c.urgentText}
            href={requestHref(undefined, true)}
            cta={c.urgentCta}
            ctaIcon={Clock}
            testId="link-request-urgent-plumbing"
          />
        </div>
      </section>

      {/* Areas served */}
      <section className={`${SECTION} bg-hasi-off-white`}>
        <div className={`${WRAP} ${SPLIT}`}>
          <SectionHead title={c.areasTitle} className="lg:mb-0 lg:self-start" />
          <AreaPills more={c.areasMore} />
        </div>
      </section>

      {/* Questions */}
      <section className={SECTION}>
        <div className={`${WRAP} ${SPLIT}`}>
          <SectionHead title={c.faqTitle} className="lg:mb-0 lg:self-start" />
          <Faq items={c.faqs.map((item, i) => ({ ...item, id: faqSlug(i) }))} />
        </div>
      </section>

      <CloseBand title={c.closeTitle} note={c.closeNote} cta={c.request} href={requestHref()} testId="link-request-plumbing-cta" />
    </PublicPage>
  );
}
