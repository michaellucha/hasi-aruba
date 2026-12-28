import { Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { useI18n } from '@/contexts/i18n-context';
import {
  PublicPage, PageBand, Mark, SectionHead, Steps, Faq, CloseBand,
  WRAP, SECTION, H2, H3, LEAD, ICON_TILE, LINK_PILL,
} from '@/components/island/page';
import { ArrowRight, ArrowUpRight, Building2, ClipboardList, FileText, Users } from 'lucide-react';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Hasi Direct — Organized Property Maintenance in Aruba',
  description: 'Hasi Direct is an organized maintenance solution for property management companies in Aruba. Track assignments, invoices, and providers in one platform.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: { '@type': 'Place', name: 'Aruba' },
};

// The icons of "What Hasi Direct provides", in the order of COPY.benefits.
const BENEFIT_ICONS = [ClipboardList, FileText, Users, Building2];

// Related pages, in the order of COPY.related.
const RELATED_LINKS = [
  '/property-maintenance-aruba',
  '/vacation-rental-maintenance-aruba',
  '/maintenance-aruba',
];

const COPY = {
  en: {
    eyebrow: 'For property companies',
    // The band title: the product name is marked in yellow.
    titleMark: 'Hasi Direct',
    titleRest: ' Organized Maintenance for Property Companies',
    intro:
      'Hasi Direct is a platform within Hasi Aruba built for property management companies and rental operators who need an organized way to handle maintenance across multiple properties.',
    cta: 'Get in touch',
    overview: 'Property maintenance overview',
    whatTitle: 'What is Hasi Direct?',
    whatText:
      'Standard maintenance requests on Hasi Aruba work well for individual jobs. Hasi Direct extends this with an organized structure for companies that manage maintenance regularly: create assignments per property, assign and track providers, log invoices, and keep a complete history of work carried out across your portfolio.',
    benefitsTitle: 'What Hasi Direct provides',
    benefits: [
      { title: 'Organized assignments', text: 'Create maintenance assignments per property or unit. Track status, provider, and timeline for each job in one place.' },
      { title: 'Invoice tracking', text: 'Invoices are logged per assignment. Review, approve, and record payments without chasing paperwork.' },
      { title: 'Provider coordination', text: 'Access the Hasi Aruba provider network. Assign jobs to providers you trust and build a consistent team.' },
      { title: 'Multi-property support', text: 'Manage maintenance across multiple properties or units without losing track of which job is where.' },
    ],
    startTitle: 'How to get started',
    // Each step is one sentence of the original page, split into a short title and the rest.
    start: [
      { title: 'Contact Hasi Aruba', text: 'Reach us via WhatsApp or the contact page to discuss your property management needs.' },
      { title: 'We set up your company account', text: 'Your account in Hasi Direct is configured for your properties and team.' },
      { title: 'Create assignments', text: 'Coordinate providers and track work across your portfolio.' },
      { title: 'Review invoices', text: 'Mark payments as work is completed.' },
    ],
    faqTitle: 'Frequently asked questions',
    faqs: [
      {
        q: 'What is Hasi Direct?',
        a: 'Hasi Direct is a feature of Hasi Aruba designed for property management companies and rental operators. It provides an organized platform to create maintenance assignments, coordinate providers, and track invoices across multiple properties — all in one place.',
      },
      {
        q: 'Who is Hasi Direct for?',
        a: 'Hasi Direct is designed for property management companies, vacation rental operators, HOAs, and any organization that handles maintenance for multiple properties on an ongoing basis.',
      },
      {
        q: 'How is Hasi Direct different from a standard Hasi Aruba request?',
        a: 'Standard requests are for individual jobs where a customer submits and providers respond with quotes. Hasi Direct gives companies an organized structure to create and track assignments, manage providers, and handle invoices across a portfolio of properties.',
      },
      {
        q: 'How do I get started with Hasi Direct?',
        a: 'Contact Hasi Aruba via the contact page or WhatsApp to discuss your needs and set up a company account. There is no self-serve sign-up for Hasi Direct at this time.',
      },
      {
        q: 'What types of maintenance does Hasi Direct cover?',
        a: 'Hasi Direct works with the full range of services available on Hasi Aruba — handyman, AC, plumbing, electrical, cleaning, pool maintenance, and more.',
      },
    ],
    relatedTitle: 'Related pages',
    related: ['Property Maintenance', 'Vacation Rental Maintenance', 'All Maintenance Services'],
    closeTitle: 'Interested in Hasi Direct?',
    closeText: 'Contact us to discuss your company\'s maintenance needs and how Hasi Direct can help.',
    closeCta: 'Contact Hasi Aruba',
  },
  es: {
    eyebrow: 'Para empresas de propiedades',
    titleMark: 'Hasi Direct',
    titleRest: ' Mantenimiento organizado para empresas de propiedades',
    intro:
      'Hasi Direct es una plataforma dentro de Hasi Aruba, hecha para empresas de administración de propiedades y operadores de alquileres que necesitan una forma organizada de manejar el mantenimiento de varias propiedades.',
    cta: 'Contáctanos',
    overview: 'Ver mantenimiento de propiedades',
    whatTitle: '¿Qué es Hasi Direct?',
    whatText:
      'Las solicitudes normales de mantenimiento en Hasi Aruba funcionan bien para trabajos individuales. Hasi Direct le suma una estructura organizada para empresas que manejan mantenimiento con frecuencia: crea asignaciones por propiedad, asigna proveedores y dales seguimiento, registra facturas y guarda un historial completo del trabajo hecho en todo tu portafolio.',
    benefitsTitle: 'Qué ofrece Hasi Direct',
    benefits: [
      { title: 'Asignaciones organizadas', text: 'Crea asignaciones de mantenimiento por propiedad o unidad. Sigue el estado, el proveedor y los tiempos de cada trabajo en un solo lugar.' },
      { title: 'Seguimiento de facturas', text: 'Las facturas se registran por asignación. Revisa, aprueba y registra pagos sin perseguir papeles.' },
      { title: 'Coordinación de proveedores', text: 'Accede a la red de proveedores de Hasi Aruba. Asigna trabajos a proveedores de tu confianza y forma un equipo constante.' },
      { title: 'Varias propiedades', text: 'Maneja el mantenimiento de varias propiedades o unidades sin perder de vista dónde está cada trabajo.' },
    ],
    startTitle: 'Cómo empezar',
    start: [
      { title: 'Contacta a Hasi Aruba', text: 'Escríbenos por WhatsApp o desde la página de contacto para hablar de lo que necesita tu administración de propiedades.' },
      { title: 'Creamos la cuenta de tu empresa', text: 'Tu cuenta en Hasi Direct queda configurada para tus propiedades y tu equipo.' },
      { title: 'Crea asignaciones', text: 'Coordina proveedores y sigue el trabajo en todo tu portafolio.' },
      { title: 'Revisa las facturas', text: 'Marca los pagos a medida que se completa el trabajo.' },
    ],
    faqTitle: 'Preguntas frecuentes',
    faqs: [
      {
        q: '¿Qué es Hasi Direct?',
        a: 'Hasi Direct es una función de Hasi Aruba pensada para empresas de administración de propiedades y operadores de alquileres. Ofrece una plataforma organizada para crear asignaciones de mantenimiento, coordinar proveedores y dar seguimiento a las facturas de varias propiedades, todo en un solo lugar.',
      },
      {
        q: '¿Para quién es Hasi Direct?',
        a: 'Hasi Direct está pensado para empresas de administración de propiedades, operadores de alquileres vacacionales, asociaciones de propietarios y cualquier organización que maneja el mantenimiento de varias propiedades de forma continua.',
      },
      {
        q: '¿En qué se diferencia Hasi Direct de una solicitud normal en Hasi Aruba?',
        a: 'Las solicitudes normales son para trabajos individuales: un cliente envía la solicitud y los proveedores responden con cotizaciones. Hasi Direct les da a las empresas una estructura organizada para crear y seguir asignaciones, gestionar proveedores y manejar las facturas de un portafolio de propiedades.',
      },
      {
        q: '¿Cómo empiezo con Hasi Direct?',
        a: 'Contacta a Hasi Aruba desde la página de contacto o por WhatsApp para hablar de lo que necesitas y crear una cuenta de empresa. Por ahora no hay registro por cuenta propia para Hasi Direct.',
      },
      {
        q: '¿Qué tipos de mantenimiento cubre Hasi Direct?',
        a: 'Hasi Direct trabaja con toda la gama de servicios disponibles en Hasi Aruba: handyman, aire acondicionado, plomería, electricidad, limpieza, mantenimiento de piscinas y más.',
      },
    ],
    relatedTitle: 'Páginas relacionadas',
    related: ['Mantenimiento de propiedades', 'Mantenimiento de alquileres vacacionales', 'Todos los servicios de mantenimiento'],
    closeTitle: '¿Te interesa Hasi Direct?',
    closeText: 'Contáctanos para hablar del mantenimiento que necesita tu empresa y de cómo puede ayudar Hasi Direct.',
    closeCta: 'Contactar a Hasi Aruba',
  },
};

/** A pill link on a light background (the band has its own, `chips`). */

export default function HasiDirectPublicPage() {
  const { lang } = useI18n();
  const c = COPY[lang === 'es' ? 'es' : 'en'];

  return (
    <PublicPage>
      <PageHead
        title="Hasi Direct | Organized Property Maintenance in Aruba"
        description="Hasi Direct is an organized maintenance solution for property management companies in Aruba. Track assignments, manage invoices, and coordinate providers."
        canonical="https://hasiaruba.com/hasi-direct"
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(SCHEMA) }}
      />
      <PageBand
        eyebrow={c.eyebrow}
        title={<><span className="whitespace-nowrap"><Mark>{c.titleMark}</Mark>{' —'}</span>{c.titleRest}</>}
        lede={c.intro}
      >
        <div className="actions">
          <Link className="btn btn-yellow" href="/contact">
            {c.cta}
            <ArrowRight aria-hidden="true" className="h-5 w-5" />
          </Link>
          <Link className="btn btn-ghost text-center" href="/property-maintenance-aruba">{c.overview}</Link>
        </div>
      </PageBand>

      {/* What is Hasi Direct */}
      <section className={SECTION}>
        <div className={`${WRAP} grid gap-x-14 gap-y-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]`}>
          <h2 className={H2}>{c.whatTitle}</h2>
          <p className={LEAD}>{c.whatText}</p>
        </div>
      </section>

      {/* Benefits */}
      <section className={`${SECTION} bg-hasi-off-white`}>
        <div className={WRAP}>
          <SectionHead title={c.benefitsTitle} />
          <ul className="m-0 grid list-none gap-x-10 gap-y-8 p-0 sm:grid-cols-2 lg:grid-cols-4">
            {c.benefits.map((item, i) => {
              const Icon = BENEFIT_ICONS[i];
              return (
                <li key={item.title}>
                  <span className={ICON_TILE}><Icon aria-hidden="true" className="h-6 w-6" /></span>
                  <h3 className={`${H3} mt-4`}>{item.title}</h3>
                  <p className="mt-1.5 text-[16px] leading-[1.55] text-[#3E546A]">{item.text}</p>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {/* How to get started */}
      <section className={SECTION}>
        <div className={WRAP}>
          <SectionHead title={c.startTitle} />
          <Steps items={c.start} />
        </div>
      </section>

      {/* FAQ */}
      <section className={`${SECTION} bg-hasi-off-white`}>
        <div className={`${WRAP} grid gap-x-14 gap-y-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]`}>
          <h2 className={H2}>{c.faqTitle}</h2>
          <Faq items={c.faqs} />
        </div>
      </section>

      {/* Related */}
      <section className="py-10 md:py-14">
        <div className={WRAP}>
          <h2 className={H3}>{c.relatedTitle}</h2>
          <ul className="m-0 mt-4 flex list-none flex-wrap gap-2 p-0">
            {RELATED_LINKS.map((href, i) => (
              <li key={href}>
                <Link className={LINK_PILL} href={href}>
                  {c.related[i]}
                  <ArrowUpRight aria-hidden="true" className="h-4 w-4 flex-none text-hasi-aqua-ink" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <CloseBand title={c.closeTitle} note={c.closeText} cta={c.closeCta} href="/contact" />
    </PublicPage>
  );
}
