import { SeoPageLayout } from './_layout';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Electrical Services in Aruba',
  description: 'Hasi Aruba connects customers with local electricians in Aruba for wiring, outlets, breaker issues, lighting, and safety checks.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: { '@type': 'Place', name: 'Aruba' },
  serviceType: 'Electrical Services',
};

export default function ElectricalServicesArubaPage() {
  return (
    <SeoPageLayout
      title="Electrical Services in Aruba | Hasi Aruba"
      description="Need an electrician in Aruba? Submit a request and receive responses from local electrical professionals for wiring, outlets, breaker issues, lighting, and more."
      canonical="https://hasiaruba.com/electrical-services-aruba"
      schema={SCHEMA}
      h1="Electrical Services in Aruba"
      intro="Electrical problems should be handled by qualified professionals. Hasi Aruba connects you with local electricians in Aruba who can diagnose issues, carry out safe repairs, and install new electrical fixtures or wiring. Describe the job or problem, set a budget range, and receive responses from available providers."
      commonTitle="Common electrical jobs and services"
      commonItems={[
        'Outlet and light switch installation or replacement',
        'Circuit breaker and electrical panel issues',
        'Wiring repairs and rewiring',
        'Lighting installation — indoor and outdoor',
        'Ceiling fan installation and repair',
        'Electrical safety inspections',
        'Surge protection and grounding',
        'Generator connection and transfer switch',
        'Solar panel system electrical work',
        'New circuit installation',
        'Smoke and carbon monoxide detector installation',
        'Extension and additional wiring for renovations',
      ]}
      faqs={[
        {
          q: 'How do I find an electrician in Aruba through Hasi Aruba?',
          a: 'Submit a request describing the electrical job or issue — what\'s happening, where in the property, and your preferred timeframe. Electricians on Hasi Aruba will review your request and respond with a quote or a proposal to assess the work in person.',
        },
        {
          q: 'Do I need a licensed electrician for electrical work in Aruba?',
          a: 'Yes, electrical work in Aruba should be carried out by a licensed professional. Providers on Hasi Aruba go through a verification process and you can review their credentials and ratings before selecting one.',
        },
        {
          q: 'Can an electrician provide a quote without visiting the property?',
          a: 'Simple jobs like installing an outlet or replacing a light switch may be quoted based on your description. Larger jobs — panel upgrades, rewiring, or diagnosing a fault — typically require a site visit first.',
        },
        {
          q: 'What should I do if I have no power or a tripping breaker?',
          a: 'Check whether the breaker in your panel has tripped (the switch will be in an intermediate position). If resetting it does not help, or if it keeps tripping, contact a professional. Continuing to reset a tripping breaker without knowing the cause can be unsafe.',
        },
        {
          q: 'Can electricians on Hasi Aruba help with renovation electrical work?',
          a: 'Yes. If you\'re renovating or extending a space, you can submit a request for new circuits, outlet placement, or lighting design. Describe the scope of work so providers can assess whether they have the right capacity.',
        },
      ]}
      relatedLinks={[
        { href: '/maintenance-aruba', label: 'All Maintenance Services' },
        { href: '/handyman-aruba', label: 'Handyman in Aruba' },
        { href: '/services/plumbing', label: 'Plumbing in Aruba' },
        { href: '/property-maintenance-aruba', label: 'Property Maintenance' },
      ]}
      es={{
        h1: 'Servicios eléctricos en Aruba',
        intro: 'Los problemas eléctricos deben quedar en manos de profesionales calificados. Hasi Aruba te conecta con electricistas locales en Aruba que pueden diagnosticar fallas, hacer reparaciones seguras e instalar accesorios eléctricos o cableado nuevo. Describe el trabajo o el problema, indica un rango de presupuesto y recibe respuestas de proveedores disponibles.',
        commonTitle: 'Trabajos y servicios eléctricos comunes',
        commonItems: [
          'Instalación o cambio de enchufes e interruptores de luz',
          'Problemas con breakers y tableros eléctricos',
          'Reparación de cableado y recableado',
          'Instalación de iluminación interior y exterior',
          'Instalación y reparación de ventiladores de techo',
          'Inspecciones de seguridad eléctrica',
          'Protección contra sobretensiones y puesta a tierra',
          'Conexión de generadores e interruptor de transferencia',
          'Trabajo eléctrico para sistemas de paneles solares',
          'Instalación de circuitos nuevos',
          'Instalación de detectores de humo y de monóxido de carbono',
          'Extensiones y cableado adicional para remodelaciones',
        ],
        faqs: [
          {
            q: '¿Cómo encuentro un electricista en Aruba con Hasi Aruba?',
            a: 'Envía una solicitud que describa el trabajo o el problema eléctrico: qué pasa, en qué parte de la propiedad y cuándo lo necesitas. Los electricistas de Hasi Aruba revisarán tu solicitud y responderán con una cotización o una propuesta para evaluar el trabajo en persona.',
          },
          {
            q: '¿Necesito un electricista con licencia para trabajos eléctricos en Aruba?',
            a: 'Sí, los trabajos eléctricos en Aruba deben hacerlos profesionales con licencia. Los proveedores de Hasi Aruba pasan por un proceso de verificación, y puedes revisar sus credenciales y calificaciones antes de elegir.',
          },
          {
            q: '¿Un electricista puede cotizar sin visitar la propiedad?',
            a: 'Los trabajos sencillos, como instalar un enchufe o cambiar un interruptor de luz, se pueden cotizar con tu descripción. Los trabajos más grandes, como ampliar el tablero, recablear o diagnosticar una falla, normalmente requieren una visita primero.',
          },
          {
            q: '¿Qué hago si no tengo corriente o un breaker se dispara?',
            a: 'Revisa si el breaker de tu tablero se disparó (el interruptor queda en una posición intermedia). Si restablecerlo no ayuda, o si se sigue disparando, contacta a un profesional. Seguir restableciendo un breaker que se dispara sin conocer la causa puede ser peligroso.',
          },
          {
            q: '¿Los electricistas de Hasi Aruba pueden ayudar con la parte eléctrica de una remodelación?',
            a: 'Sí. Si estás remodelando o ampliando un espacio, puedes enviar una solicitud para circuitos nuevos, ubicación de enchufes o diseño de iluminación. Describe el alcance del trabajo para que los proveedores vean si tienen la capacidad adecuada.',
          },
        ],
        relatedLinks: [
          { href: '/maintenance-aruba', label: 'Todos los servicios de mantenimiento' },
          { href: '/handyman-aruba', label: 'Reparaciones generales en Aruba' },
          { href: '/services/plumbing', label: 'Plomería en Aruba' },
          { href: '/property-maintenance-aruba', label: 'Mantenimiento de propiedades' },
        ],
      }}
    />
  );
}
