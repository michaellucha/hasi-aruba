import { SeoPageLayout } from './_layout';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Handyman Services in Aruba',
  description: 'Find a handyman in Aruba. Hasi Aruba connects you with local professionals for repairs, furniture assembly, odd jobs, and more.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: {
    '@type': 'Place',
    name: 'Aruba',
  },
  serviceType: 'Handyman Services',
};

export default function HandymanArubaPage() {
  return (
    <SeoPageLayout
      title="Find a Handyman in Aruba | Hasi Aruba"
      description="Looking for a handyman in Aruba? Submit a request and receive responses from local professionals for odd jobs, furniture assembly, repairs, and more."
      canonical="https://hasiaruba.com/handyman-aruba"
      schema={SCHEMA}
      h1="Find a Handyman in Aruba"
      intro="Need a handyman in Aruba for a repair, small installation, or odd job around the house? Hasi Aruba connects you with local professionals who can help. Submit a request, describe what needs to be done, and receive responses from available handymen — without sharing your personal details upfront."
      commonTitle="Common handyman jobs"
      commonItems={[
        'Furniture assembly and installation',
        'Minor interior repairs (drywall, plaster, caulking)',
        'Door and window adjustments or repairs',
        'Fixture installation (shelves, curtain rods, TV mounts)',
        'Caulking and weathersealing',
        'Basic plumbing — replacing tap washers, toilet seats',
        'Gutter clearing and basic roof checks',
        'Painting touch-ups',
        'Lock and door handle replacement',
        'Odd jobs and small fix-it tasks',
      ]}
      faqs={[
        {
          q: 'What kinds of jobs can a handyman on Hasi Aruba handle?',
          a: 'Handymen on Hasi Aruba cover a wide range of small jobs: furniture assembly, minor repairs, fixture installation, basic plumbing or carpentry tasks, and general odd jobs. For larger or specialized work, you may receive responses from contractors or tradespeople with the right license.',
        },
        {
          q: 'How do I know if a handyman is qualified?',
          a: 'Providers on Hasi Aruba go through a verification process before they can receive requests. You can also review their profile, ratings, and work photos before making a decision.',
        },
        {
          q: 'How much does a handyman cost in Aruba?',
          a: 'Rates vary depending on the job, materials, and the provider. When you submit a request you can specify your budget range. Providers respond based on that range, so you see options that fit your expectations.',
        },
        {
          q: 'Can I request a handyman for the same day?',
          a: 'Some providers may be available on short notice, but availability depends on the provider and their current workload. You can mention your preferred timeframe in your request.',
        },
      ]}
      relatedLinks={[
        { href: '/maintenance-aruba', label: 'All Maintenance Services' },
        { href: '/services/plumbing', label: 'Plumbing in Aruba' },
        { href: '/electrical-services-aruba', label: 'Electrical Services' },
        { href: '/property-maintenance-aruba', label: 'Property Maintenance' },
      ]}
      es={{
        h1: 'Encuentra un técnico de reparaciones en Aruba',
        intro: '¿Necesitas a alguien en Aruba para una reparación, una instalación pequeña o un trabajo suelto en casa? Hasi Aruba te conecta con profesionales locales que pueden ayudarte. Envía una solicitud, describe lo que hay que hacer y recibe respuestas de técnicos disponibles, sin compartir tus datos personales por adelantado.',
        commonTitle: 'Trabajos comunes de reparaciones generales',
        commonItems: [
          'Armado e instalación de muebles',
          'Reparaciones interiores menores (drywall, yeso, sellado)',
          'Ajuste o reparación de puertas y ventanas',
          'Instalación de accesorios (repisas, barras de cortina, soportes de TV)',
          'Sellado de juntas y protección contra la intemperie',
          'Plomería básica: cambio de empaques de grifo y asientos de inodoro',
          'Limpieza de canaletas y revisión básica del techo',
          'Retoques de pintura',
          'Cambio de cerraduras y manijas de puertas',
          'Trabajos varios y arreglos pequeños',
        ],
        faqs: [
          {
            q: '¿Qué tipo de trabajos puede hacer un técnico de reparaciones en Hasi Aruba?',
            a: 'Los técnicos de reparaciones generales en Hasi Aruba cubren una gran variedad de trabajos pequeños: armado de muebles, reparaciones menores, instalación de accesorios, tareas básicas de plomería o carpintería y trabajos varios. Para trabajos más grandes o especializados, puedes recibir respuestas de contratistas o técnicos con la licencia adecuada.',
          },
          {
            q: '¿Cómo sé si un técnico está calificado?',
            a: 'Los proveedores de Hasi Aruba pasan por un proceso de verificación antes de poder recibir solicitudes. También puedes revisar su perfil, sus calificaciones y las fotos de sus trabajos antes de decidir.',
          },
          {
            q: '¿Cuánto cuesta un técnico de reparaciones en Aruba?',
            a: 'Las tarifas varían según el trabajo, los materiales y el proveedor. Al enviar una solicitud puedes indicar tu rango de presupuesto. Los proveedores responden según ese rango, así que ves opciones que se ajustan a lo que esperas.',
          },
          {
            q: '¿Puedo pedir un técnico para el mismo día?',
            a: 'Algunos proveedores pueden estar disponibles con poco aviso, pero la disponibilidad depende del proveedor y de su carga de trabajo. Puedes indicar cuándo lo necesitas en tu solicitud.',
          },
        ],
        relatedLinks: [
          { href: '/maintenance-aruba', label: 'Todos los servicios de mantenimiento' },
          { href: '/services/plumbing', label: 'Plomería en Aruba' },
          { href: '/electrical-services-aruba', label: 'Servicios eléctricos' },
          { href: '/property-maintenance-aruba', label: 'Mantenimiento de propiedades' },
        ],
      }}
    />
  );
}
