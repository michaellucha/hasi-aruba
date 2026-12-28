import { Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { useI18n } from '@/contexts/i18n-context';
import {
  PublicPage, PageBand, Mark, SectionHead, Steps, Faq, Pills, CloseBand,
  WRAP, SECTION, H2, H3, ICON_TILE,
} from '@/components/island/page';
import { ArrowRight, ClipboardList, FileText, Star, Users } from 'lucide-react';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'Hasi Aruba',
  url: 'https://hasiaruba.com',
  description: 'Hasi Aruba connects maintenance professionals with customers and property companies in Aruba.',
  areaServed: { '@type': 'Place', name: 'Aruba' },
};

// The icons of "Why join", in the order of COPY.why.
const WHY_ICONS = [Users, ClipboardList, FileText, Star];

const COPY = {
  en: {
    eyebrow: 'For maintenance professionals',
    // The band title: the middle words are marked in yellow.
    titleStart: 'Work with ',
    titleMark: 'Hasi Aruba',
    titleEnd: ' as a Maintenance Professional',
    intro:
      'Hasi Aruba connects maintenance professionals with customers and property companies across Aruba. Receive job requests in your service area, respond with quotes, and build a steady client base through the platform.',
    cta: 'Apply to join',
    whyTitle: 'Why join Hasi Aruba?',
    why: [
      { title: 'Access to customers and property companies', text: 'Receive requests from homeowners, renters, and property management companies looking for professionals in your trade.' },
      { title: 'You choose which jobs to take', text: 'Review open requests and respond only to the ones that match your skills, location, and availability.' },
      { title: 'Organized job and invoice tracking', text: 'Track active jobs and submitted invoices through the platform. Keep a clear record without manual follow-up.' },
      { title: 'Build your reputation', text: 'Customers can leave reviews after a job. A strong rating helps you stand out when new requests come in.' },
    ],
    stepsTitle: 'How it works for providers',
    steps: [
      { title: 'Receive relevant requests', text: 'Customers and property companies submit maintenance requests. You review open requests in your service area and categories, and decide which ones to respond to.' },
      { title: 'Send a quote or inspection offer', text: 'Respond with a price quote based on the description, or propose an on-site inspection if the job needs it. The customer sees your response alongside others.' },
      { title: 'Get selected and start the job', text: 'If the customer selects you, you\'re connected and can confirm the details directly. Hasi Aruba tracks the job through completion.' },
      { title: 'Invoice and payment tracking', text: 'Submit your invoice through the platform. The customer reviews and the payment is tracked. Hasi Aruba maintains a clear record for both parties.' },
    ],
    categoriesTitle: 'Service categories',
    categoriesIntro: 'Providers on Hasi Aruba work across a wide range of trades and services, including:',
    categories: [
      'Handyman and general repairs', 'Air conditioning service and repair', 'Plumbing',
      'Electrical work', 'Carpentry and woodwork', 'Painting', 'Tiling and flooring',
      'Roofing and waterproofing', 'Masonry and construction', 'Garden and landscaping',
      'Pool maintenance', 'Cleaning services', 'Pest control', 'Appliance repair',
      'Moving and hauling', 'Security systems',
    ],
    faqTitle: 'Frequently asked questions',
    faqs: [
      {
        q: 'How do I join Hasi Aruba as a provider?',
        a: 'Start by completing the application on the Apply page. We\'ll review your information and contact you about the next steps, including the verification process.',
      },
      {
        q: 'Is there a fee to join?',
        a: 'Hasi Aruba charges a service fee on jobs completed through the platform. There is no upfront joining fee. The fee structure is explained during the onboarding process.',
      },
      {
        q: 'How do I receive requests?',
        a: 'Once you\'re active on the platform, you\'ll receive notifications for new requests in your service area and categories. You can review each request and decide whether to respond.',
      },
      {
        q: 'Can I choose which jobs to respond to?',
        a: 'Yes. You decide which requests to respond to based on the job description, location, budget, and your current availability. There is no obligation to respond to every request.',
      },
      {
        q: 'What areas of Aruba can I serve?',
        a: 'You choose your service area during setup. Providers can cover one or more areas across the island.',
      },
      {
        q: 'How does invoicing work?',
        a: 'After a job is completed, you submit your invoice through the Hasi Aruba platform. The customer is notified and the payment status is tracked. This keeps a clear record for both parties.',
      },
    ],
    closeTitle: 'Ready to join the platform?',
    closeText: 'Complete the application and our team will review your details and be in touch.',
    closeCta: 'Apply to join Hasi Aruba',
  },
  es: {
    eyebrow: 'Para profesionales de mantenimiento',
    titleStart: 'Trabaja con ',
    titleMark: 'Hasi Aruba',
    titleEnd: ' como profesional de mantenimiento',
    intro:
      'Hasi Aruba conecta a profesionales de mantenimiento con clientes y empresas de propiedades en toda Aruba. Recibe solicitudes de trabajo en tu zona de servicio, responde con cotizaciones y construye una base estable de clientes a través de la plataforma.',
    cta: 'Aplica para unirte',
    whyTitle: '¿Por qué unirte a Hasi Aruba?',
    why: [
      { title: 'Acceso a clientes y empresas de propiedades', text: 'Recibe solicitudes de propietarios, inquilinos y empresas de administración de propiedades que buscan profesionales de tu oficio.' },
      { title: 'Tú eliges qué trabajos tomar', text: 'Revisa las solicitudes abiertas y responde solo a las que encajan con tus habilidades, tu zona y tu disponibilidad.' },
      { title: 'Trabajos y facturas en orden', text: 'Sigue tus trabajos activos y las facturas que enviaste desde la plataforma. Mantén un registro claro sin seguimiento manual.' },
      { title: 'Construye tu reputación', text: 'Los clientes pueden dejar una reseña después de un trabajo. Una buena calificación te ayuda a destacar cuando llegan solicitudes nuevas.' },
    ],
    stepsTitle: 'Cómo funciona para los proveedores',
    steps: [
      { title: 'Recibe solicitudes relevantes', text: 'Los clientes y las empresas de propiedades envían solicitudes de mantenimiento. Revisas las solicitudes abiertas en tu zona de servicio y tus categorías, y decides a cuáles responder.' },
      { title: 'Envía una cotización o una oferta de inspección', text: 'Responde con un precio según la descripción, o propón una inspección en el lugar si el trabajo lo necesita. El cliente ve tu respuesta junto a las demás.' },
      { title: 'Te eligen y empiezas el trabajo', text: 'Si el cliente te elige, quedan conectados y puedes confirmar los detalles directamente. Hasi Aruba sigue el trabajo hasta que se completa.' },
      { title: 'Seguimiento de facturas y pagos', text: 'Envía tu factura desde la plataforma. El cliente la revisa y el pago queda registrado. Hasi Aruba mantiene un registro claro para las dos partes.' },
    ],
    categoriesTitle: 'Categorías de servicio',
    categoriesIntro: 'Los proveedores de Hasi Aruba trabajan en una amplia variedad de oficios y servicios, entre ellos:',
    categories: [
      'Handyman y reparaciones generales', 'Servicio y reparación de aire acondicionado', 'Plomería',
      'Trabajos eléctricos', 'Carpintería y trabajos en madera', 'Pintura', 'Azulejos y pisos',
      'Techos e impermeabilización', 'Albañilería y construcción', 'Jardinería y paisajismo',
      'Mantenimiento de piscinas', 'Servicios de limpieza', 'Control de plagas', 'Reparación de electrodomésticos',
      'Mudanzas y acarreos', 'Sistemas de seguridad',
    ],
    faqTitle: 'Preguntas frecuentes',
    faqs: [
      {
        q: '¿Cómo me uno a Hasi Aruba como proveedor?',
        a: 'Empieza por completar la solicitud en la página Aplicar como proveedor. Revisamos tu información y te contactamos para los siguientes pasos, incluido el proceso de verificación.',
      },
      {
        q: '¿Hay que pagar para unirse?',
        a: 'Hasi Aruba cobra una tarifa de servicio por los trabajos completados a través de la plataforma. No hay un pago inicial por unirte. La estructura de tarifas se explica durante el proceso de incorporación.',
      },
      {
        q: '¿Cómo recibo las solicitudes?',
        a: 'Cuando estés activo en la plataforma, recibirás avisos de las solicitudes nuevas en tu zona de servicio y tus categorías. Puedes revisar cada solicitud y decidir si respondes.',
      },
      {
        q: '¿Puedo elegir a qué trabajos responder?',
        a: 'Sí. Tú decides a qué solicitudes responder según la descripción del trabajo, la ubicación, el presupuesto y tu disponibilidad. No tienes la obligación de responder a todas las solicitudes.',
      },
      {
        q: '¿En qué zonas de Aruba puedo trabajar?',
        a: 'Eliges tu zona de servicio al configurar tu cuenta. Los proveedores pueden cubrir una o más zonas de la isla.',
      },
      {
        q: '¿Cómo funciona la facturación?',
        a: 'Cuando un trabajo se completa, envías tu factura desde la plataforma de Hasi Aruba. El cliente recibe un aviso y el estado del pago queda registrado. Así las dos partes tienen un registro claro.',
      },
    ],
    closeTitle: '¿Listo para unirte a la plataforma?',
    closeText: 'Completa la solicitud y nuestro equipo revisará tus datos y te contactará.',
    closeCta: 'Aplica para unirte a Hasi Aruba',
  },
};

export default function ForProvidersPage() {
  const { lang } = useI18n();
  const c = COPY[lang === 'es' ? 'es' : 'en'];

  return (
    <PublicPage>
      <PageHead
        title="Join Hasi Aruba as a Provider | Maintenance Professionals in Aruba"
        description="Work with Hasi Aruba as a maintenance professional in Aruba. Receive relevant job requests, submit quotes, and build your client base."
        canonical="https://hasiaruba.com/for-providers"
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(SCHEMA) }}
      />
      <PageBand
        eyebrow={c.eyebrow}
        title={<>{c.titleStart}<Mark>{c.titleMark}</Mark>{c.titleEnd}</>}
        lede={c.intro}
      >
        <div className="actions">
          <Link className="btn btn-yellow" href="/apply">
            {c.cta}
            <ArrowRight aria-hidden="true" className="h-5 w-5" />
          </Link>
        </div>
      </PageBand>

      {/* Why join */}
      <section className={SECTION}>
        <div className={WRAP}>
          <SectionHead title={c.whyTitle} />
          <ul className="m-0 grid list-none gap-x-12 gap-y-9 p-0 md:grid-cols-2">
            {c.why.map((item, i) => {
              const Icon = WHY_ICONS[i];
              return (
                <li key={item.title} className="flex items-start gap-4">
                  <span className={ICON_TILE}><Icon aria-hidden="true" className="h-6 w-6" /></span>
                  <div className="min-w-0">
                    <h3 className={H3}>{item.title}</h3>
                    <p className="mt-1.5 max-w-[52ch] text-[16px] leading-[1.55] text-[#3E546A]">{item.text}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {/* How it works for providers */}
      <section className={`${SECTION} bg-hasi-off-white`}>
        <div className={WRAP}>
          <SectionHead title={c.stepsTitle} />
          <Steps items={c.steps} />
        </div>
      </section>

      {/* Categories */}
      <section className={SECTION}>
        <div className={WRAP}>
          <SectionHead title={c.categoriesTitle} lede={c.categoriesIntro} />
          <Pills items={c.categories} />
        </div>
      </section>

      {/* FAQ */}
      <section className={`${SECTION} bg-hasi-off-white`}>
        <div className={`${WRAP} grid gap-x-14 gap-y-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]`}>
          <h2 className={H2}>{c.faqTitle}</h2>
          <Faq items={c.faqs} />
        </div>
      </section>

      <CloseBand title={c.closeTitle} note={c.closeText} cta={c.closeCta} href="/apply" />
    </PublicPage>
  );
}
